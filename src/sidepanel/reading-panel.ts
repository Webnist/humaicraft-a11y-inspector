import type { AuditResult } from '../types/audit';
import type { ReadingItem } from '../types/ai';
import { readingOrderResults, readingTranscript } from '../reading/order';
import { getPromptSession, hasBuiltInAI, isAbort, promptJson } from '../ai/runtime';
import {
  READING_SCHEMA,
  readingPromptText,
  readingResults,
  type ReadingResponse,
} from '../ai/reading';
import { chunk } from '../ai/results';

export interface ReadingPanelDeps {
  send: (message: object) => Promise<{ ok?: boolean; data?: unknown } | undefined>;
  /** 指摘をルールごとの折りたたみグループで描画します。 */
  renderList: (container: HTMLElement, results: AuditResult[]) => void;
  showTarget: (selector: string, title: string) => Promise<void>;
  /** 指摘件数が変わったときにレポートを更新します。 */
  onChange: () => void;
  /** 除外ルールに該当する指摘を取り除きます。 */
  filter: (results: AuditResult[]) => AuditResult[];
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const AI_BATCH = 25;

export interface ReadingSnapshot {
  items: ReadingItem[];
  orderResults: AuditResult[];
  aiResults: AuditResult[];
  status: string;
}

export function setupReadingPanel(deps: ReadingPanelDeps) {
  let items: ReadingItem[] = [];
  let orderResults: AuditResult[] = [];
  let aiResults: AuditResult[] = [];
  let startIndex = 0;
  let speaking = false;
  // 停止・再生し直したときに、前回の読み上げのイベントを無視するための番号です。
  let playback = 0;
  let controller: AbortController | null = null;
  const status = (message: string) => ($('reading-status').textContent = message);
  const speech = typeof speechSynthesis === 'undefined' ? null : speechSynthesis;

  function renderResults() {
    deps.renderList($('reading-results'), deps.filter([...orderResults, ...aiResults]));
    deps.onChange();
  }

  function setCurrent(index: number | null) {
    $('reading-list')
      .querySelectorAll('li[aria-current]')
      .forEach((li) => li.removeAttribute('aria-current'));
    if (index === null) return;
    const li = $('reading-list').children[index];
    li?.setAttribute('aria-current', 'true');
    li?.scrollIntoView({ block: 'nearest' });
  }

  function renderList() {
    $('reading-list').replaceChildren(
      ...items.map((item, index) => {
        const li = document.createElement('li');
        li.dataset.kind = item.kind;
        if (item.unnamed) li.dataset.unnamed = '';
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = item.speech;
        button.addEventListener('click', () => {
          startIndex = index;
          setCurrent(index);
          void deps.showTarget(item.selector, item.speech);
        });
        li.append(button);
        return li;
      }),
    );
  }

  function updateButtons() {
    const has = items.length > 0;
    $('reading-play').toggleAttribute('disabled', !has || speaking || !speech);
    $('reading-stop').toggleAttribute('disabled', !speaking);
    $('reading-copy').toggleAttribute('disabled', !has);
    const running = !$('reading-cancel').hidden;
    $('reading-ai').toggleAttribute('disabled', !has || running);
    $('reading-collect').toggleAttribute('disabled', running);
  }

  async function collect() {
    stop();
    const response = await deps.send({ type: 'WAI_COLLECT_READING' });
    if (!response?.ok) return;
    items = (response.data as ReadingItem[]) ?? [];
    startIndex = 0;
    orderResults = readingOrderResults(items);
    aiResults = [];
    renderList();
    renderResults();
    updateButtons();
    const unnamed = items.filter((item) => item.unnamed).length;
    status(
      `${items.length}行の読み上げ内容を作成しました。` +
        (unnamed ? `名前のない要素が${unnamed}件あります（赤色の行）。` : '') +
        (orderResults.length
          ? `見た目と順序が食い違う可能性のある箇所が${orderResults.length}件あります。`
          : '') +
        (items.length >= 400 ? '長いページのため先頭の400行までを対象にしました。' : ''),
    );
  }

  function japaneseVoice() {
    return speech?.getVoices().find((voice) => voice.lang.replace('_', '-').startsWith('ja'));
  }

  function play() {
    if (!speech || !items.length) return;
    speech.cancel();
    const token = ++playback;
    speaking = true;
    updateButtons();
    const rate = Number($<HTMLSelectElement>('reading-rate').value) || 1;
    const voice = japaneseVoice();
    if (!voice) status('日本語の音声が見つからないため、既定の音声で読み上げます。');
    for (let index = startIndex; index < items.length; index++) {
      const item = items[index];
      const utterance = new SpeechSynthesisUtterance(item.speech);
      utterance.lang = 'ja-JP';
      utterance.rate = rate;
      if (voice) utterance.voice = voice;
      utterance.onstart = () => {
        if (token !== playback) return;
        startIndex = index;
        setCurrent(index);
        // ページ上でも読み上げ中の要素を示します（失敗しても再生は続けます）。
        void deps.send({ type: 'WAI_HIGHLIGHT', selector: item.selector, title: item.speech });
      };
      if (index === items.length - 1)
        utterance.onend = () => {
          if (token === playback) stop(true);
        };
      speech.speak(utterance);
    }
  }

  function stop(finished = false) {
    if (!speaking) return;
    speaking = false;
    playback++;
    speech?.cancel();
    if (finished) {
      startIndex = 0;
      setCurrent(null);
    }
    updateButtons();
  }

  async function reviewWithAI() {
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    $('reading-cancel').hidden = false;
    updateButtons();
    const found: AuditResult[] = [];
    try {
      const session = await getPromptSession('text', (ratio) =>
        status(
          ratio >= 1
            ? 'モデルを準備しています…'
            : `モデルをダウンロード中… ${Math.round(ratio * 100)}%`,
        ),
      );
      const lines = items.map((item, index) => ({ number: index + 1, speech: item.speech }));
      const batches = chunk(lines, AI_BATCH);
      for (const [index, batch] of batches.entries()) {
        signal.throwIfAborted();
        status(`Geminiで読み上げ内容を確認中… ${index + 1}/${batches.length}`);
        try {
          const response = await promptJson<ReadingResponse>(
            session,
            readingPromptText(batch),
            READING_SCHEMA,
            signal,
          );
          // 番号を取り違えた応答に備え、この回で渡した範囲の番号だけを採用します。
          const numbers = new Set(batch.map((line) => line.number));
          found.push(
            ...readingResults(items, {
              items: (response.items ?? []).filter((entry) => numbers.has(Number(entry.index))),
            }),
          );
          aiResults = [...found];
          renderResults();
        } catch (error) {
          if (isAbort(error)) throw error;
        }
      }
      status(
        `${items.length}行を確認し、${found.length}件の指摘候補が見つかりました（Gemini Nanoの推測です）。`,
      );
    } catch (error) {
      status(isAbort(error) ? '中止しました。' : `AI確認に失敗しました: ${errorText(error)}`);
    } finally {
      $('reading-cancel').hidden = true;
      updateButtons();
    }
  }

  $('reading-collect').addEventListener(
    'click',
    () => void collect().catch((e) => status(errorText(e))),
  );
  $('reading-play').addEventListener('click', play);
  $('reading-stop').addEventListener('click', () => stop());
  $('reading-copy').addEventListener('click', () => {
    void navigator.clipboard
      .writeText(readingTranscript(items))
      .then(() => status('読み上げ内容をクリップボードへコピーしました。'))
      .catch(() => status('コピーできませんでした。'));
  });
  $('reading-ai').addEventListener('click', () => void reviewWithAI());
  $('reading-cancel').addEventListener('click', () => controller?.abort());
  if (hasBuiltInAI()) $('reading-ai').hidden = false;
  if (!speech) $('reading-play').title = 'このブラウザでは音声合成を利用できません';

  return {
    results: () => [...orderResults, ...aiResults],
    /** 除外ルールの変更を表示に反映します。 */
    refresh: renderResults,
    /** AI総合検査用: 読み上げ内容を作成し、AIが使えれば確認まで行います。 */
    async collectAndReview(signal: AbortSignal) {
      await collect();
      if (!signal.aborted && hasBuiltInAI() && items.length) await reviewWithAI();
    },
    cancel() {
      controller?.abort();
      stop();
    },
    reset() {
      stop();
      controller?.abort();
      items = [];
      orderResults = [];
      aiResults = [];
      startIndex = 0;
      $('reading-list').replaceChildren();
      $('reading-results').replaceChildren();
      status('');
      updateButtons();
    },
    /** タブ切り替え用: 現在の読み上げ内容と指摘を保存します。 */
    snapshot(): ReadingSnapshot {
      return { items, orderResults, aiResults, status: $('reading-status').textContent ?? '' };
    },
    /** タブ切り替え用: 保存した内容を表示します（未保存ならリセットします）。 */
    restore(snapshot?: ReadingSnapshot) {
      stop();
      controller?.abort();
      items = snapshot?.items ?? [];
      orderResults = snapshot?.orderResults ?? [];
      aiResults = snapshot?.aiResults ?? [];
      startIndex = 0;
      renderList();
      renderResults();
      status(snapshot?.status ?? '');
      updateButtons();
    },
  };
}

export type ReadingPanel = ReturnType<typeof setupReadingPanel>;
