import type { AuditResult } from '../types/audit';
import type {
  HeadingCandidate,
  ImageCandidate,
  LanguageCollection,
  LinkCandidate,
} from '../types/ai';
import type { LanguageModelSession } from '../ai/types';
import {
  checkAvailability,
  FEATURE_LABELS,
  getLanguageDetector,
  getPromptSession,
  getTranslator,
  hasBuiltInAI,
  isAbort,
  promptJson,
  type AIFeature,
  type FeatureStatus,
} from '../ai/runtime';
import { ALT_SCHEMA, altPromptText, altResult, type AltResponse } from '../ai/alt';
import {
  HEADING_SCHEMA,
  headingPromptText,
  headingResults,
  LINK_SCHEMA,
  linkPromptText,
  linkResults,
  type ClarityResponse,
} from '../ai/clarity';
import { evaluateLanguage } from '../ai/language';
import { translateTexts } from '../ai/translate';
import { chunk } from '../ai/results';
import { permissionPattern } from '../shared/constants';

export interface AiPanelDeps {
  /** content scriptへメッセージを送ります（未検査・ページ移動時はundefined）。 */
  send: (message: object) => Promise<{ ok?: boolean; data?: unknown } | undefined>;
  card: (result: AuditResult) => HTMLElement;
  /** 翻訳結果を反映するために検査結果を描画し直します。 */
  rerender: () => void;
  englishTexts: () => string[];
  autoTranslate: () => boolean;
}

const STATUS_LABELS: Record<FeatureStatus, string> = {
  available: '利用できます',
  downloadable: '利用できます（初回はモデルのダウンロードが必要）',
  downloading: 'モデルをダウンロード中',
  unavailable: 'この端末では利用できません',
  unsupported: 'このブラウザでは利用できません',
};

type CheckKind = 'alt' | 'text' | 'lang';
const MAX_IMAGE_SIDE = 1024;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** 画像URLを取得し、Prompt APIへ渡せる形（長辺1024px以下）にします。 */
async function loadImage(src: string, signal: AbortSignal): Promise<ImageBitmapSource> {
  const response = await fetch(src, { signal, credentials: 'include' });
  if (!response.ok) throw new Error(`画像を取得できません（HTTP ${response.status}）`);
  const blob = await response.blob();
  if (blob.size > 10 * 1024 * 1024) throw new Error('画像が大きすぎます（10MB超）');
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1) return bitmap;
    const resized = await createImageBitmap(bitmap, {
      resizeWidth: Math.round(bitmap.width * scale),
      resizeHeight: Math.round(bitmap.height * scale),
      resizeQuality: 'high',
    });
    bitmap.close();
    return resized;
  } catch {
    // SVGなどcreateImageBitmapで直接読めない形式はcanvasへ描画して渡します。
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const width = img.naturalWidth || 512;
      const height = img.naturalHeight || 512;
      const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

export function setupAiPanel(deps: AiPanelDeps) {
  const results = new Map<CheckKind, AuditResult[]>();
  const translations = new Map<string, string>();
  let availability: Record<AIFeature, FeatureStatus> | null = null;
  let controller: AbortController | null = null;
  let pendingImageOrigins: string[] = [];

  const buttons = ['ai-alt', 'ai-text', 'ai-lang', 'ai-translate'];
  const status = (message: string) => ($('ai-status').textContent = message);
  const progress = (label: string) => (ratio: number) =>
    ($('ai-download-progress').textContent =
      ratio >= 1
        ? `${label}のモデルを準備しています…`
        : `${label}のモデルをダウンロード中… ${Math.round(ratio * 100)}%`);

  function render() {
    const all = [...results.values()].flat();
    $('ai-summary').textContent = results.size
      ? `AIによる指摘候補 ${all.length}件（Gemini Nanoの推測です）`
      : '';
    $('ai-results').replaceChildren(...all.map(deps.card));
  }

  function setRunning(running: boolean) {
    for (const id of buttons) $(id).toggleAttribute('disabled', running);
    $('ai-cancel').hidden = !running;
    if (!running) $('ai-download-progress').textContent = '';
    if (running) updateButtons();
  }

  function updateButtons() {
    if (!availability) return;
    const usable = (feature: AIFeature) =>
      availability![feature] !== 'unavailable' && availability![feature] !== 'unsupported';
    const running = !$('ai-cancel').hidden;
    $('ai-alt').toggleAttribute('disabled', running || !usable('promptImage'));
    $('ai-text').toggleAttribute('disabled', running || !usable('prompt'));
    $('ai-lang').toggleAttribute('disabled', running || !usable('detector'));
    $('ai-translate').toggleAttribute('disabled', running || !usable('translator'));
  }

  async function refreshAvailability() {
    availability = await checkAvailability();
    $('ai-availability').replaceChildren(
      ...(Object.keys(FEATURE_LABELS) as AIFeature[]).flatMap((feature) => {
        const dt = document.createElement('dt');
        dt.textContent = FEATURE_LABELS[feature];
        const dd = document.createElement('dd');
        dd.textContent = STATUS_LABELS[availability![feature]];
        dd.dataset.status = availability![feature];
        return [dt, dd];
      }),
    );
    updateButtons();
  }

  async function run(
    kind: CheckKind | 'translate',
    task: (signal: AbortSignal) => Promise<string>,
  ) {
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    setRunning(true);
    try {
      status(await task(signal));
    } catch (error) {
      status(isAbort(error) ? '中止しました。' : `AI確認に失敗しました: ${errorText(error)}`);
    } finally {
      setRunning(false);
      updateButtons();
      if (kind !== 'translate') render();
      void refreshAvailability();
    }
  }

  async function collect<T>(type: string): Promise<T | undefined> {
    const response = await deps.send({ type });
    if (!response?.ok) return undefined;
    return response.data as T;
  }

  /** 画像の取得に必要なサイトアクセス許可を求めます（ユーザー操作の直後に呼ぶ必要があります）。 */
  async function requestImageOrigins(origins: string[]) {
    if (!origins.length) return true;
    try {
      return await chrome.permissions.request({ origins });
    } catch {
      return false;
    }
  }

  async function missingOrigins(candidates: ImageCandidate[]) {
    const origins = [
      ...new Set(
        candidates
          .filter((c) => /^https?:/.test(c.src))
          .map((c) => permissionPattern(c.src))
          .filter((origin): origin is string => !!origin),
      ),
    ];
    const missing: string[] = [];
    for (const origin of origins)
      if (!(await chrome.permissions.contains({ origins: [origin] }))) missing.push(origin);
    return missing;
  }

  const checkAlt = () =>
    run('alt', async (signal) => {
      // 前回、許可を求める前にユーザー操作の有効期限が切れた場合は、最初に許可を求めます。
      if (pendingImageOrigins.length) {
        await requestImageOrigins(pendingImageOrigins);
        pendingImageOrigins = [];
      }
      const candidates = await collect<ImageCandidate[]>('WAI_COLLECT_IMAGES');
      if (!candidates) return '先にページを検査してください。';
      if (!candidates.length) return 'alt属性を持つ判定対象の画像はありません。';
      const missing = await missingOrigins(candidates);
      if (missing.length && !(await requestImageOrigins(missing))) {
        pendingImageOrigins = missing;
      }
      const session = await getPromptSession('image', progress('Gemini Nano'));
      const found: AuditResult[] = [];
      const skipped: string[] = [];
      let unclear = 0;
      for (const [index, candidate] of candidates.entries()) {
        signal.throwIfAborted();
        status(`画像のaltを確認中… ${index + 1}/${candidates.length}`);
        let image: ImageBitmapSource;
        try {
          image = await loadImage(candidate.src, signal);
        } catch (error) {
          if (isAbort(error)) throw error;
          skipped.push(candidate.src);
          continue;
        }
        const response = await promptJson<AltResponse>(
          session,
          [
            {
              role: 'user',
              content: [
                { type: 'text', value: altPromptText(candidate) },
                { type: 'image', value: image },
              ],
            },
          ],
          ALT_SCHEMA,
          signal,
        );
        if (response.verdict === 'unclear') unclear++;
        const result = altResult(candidate, response);
        if (result) found.push(result);
        results.set('alt', found);
        render();
      }
      results.set('alt', found);
      return [
        `${candidates.length}枚の画像を確認し、${found.length}件の指摘候補が見つかりました。`,
        unclear ? `判断できなかった画像: ${unclear}枚。` : '',
        skipped.length
          ? `取得できず確認できなかった画像: ${skipped.length}枚${pendingImageOrigins.length ? '（画像のサイトへのアクセスが許可されていません。もう一度ボタンを押すと許可を求めます）' : ''}。`
          : '',
      ].join('');
    });

  async function promptBatches<T>(
    session: LanguageModelSession,
    items: T[],
    size: number,
    label: string,
    signal: AbortSignal,
    build: (batch: T[]) => string,
    schema: object,
    toResults: (batch: T[], response: ClarityResponse) => AuditResult[],
  ) {
    const out: AuditResult[] = [];
    const batches = chunk(items, size);
    for (const [index, batch] of batches.entries()) {
      signal.throwIfAborted();
      status(`${label}を確認中… ${index + 1}/${batches.length}`);
      try {
        const response = await promptJson<ClarityResponse>(session, build(batch), schema, signal);
        out.push(...toResults(batch, response));
      } catch (error) {
        if (isAbort(error)) throw error;
        // 1回分の応答が壊れていても残りの確認は続けます。
      }
    }
    return out;
  }

  const checkText = () =>
    run('text', async (signal) => {
      const data = await collect<{ links: LinkCandidate[]; headings: HeadingCandidate[] }>(
        'WAI_COLLECT_TEXTS',
      );
      if (!data) return '先にページを検査してください。';
      const session = await getPromptSession('text', progress('Gemini Nano'));
      const links = await promptBatches(
        session,
        data.links,
        8,
        'リンク',
        signal,
        linkPromptText,
        LINK_SCHEMA,
        linkResults,
      );
      results.set('text', links);
      render();
      const headings = await promptBatches(
        session,
        data.headings,
        8,
        '見出し',
        signal,
        headingPromptText,
        HEADING_SCHEMA,
        headingResults,
      );
      results.set('text', [...links, ...headings]);
      return `リンク${data.links.length}件・見出し${data.headings.length}件を確認し、${links.length + headings.length}件の指摘候補が見つかりました。`;
    });

  const checkLanguage = () =>
    run('lang', async (signal) => {
      const data = await collect<LanguageCollection>('WAI_COLLECT_LANG');
      if (!data) return '先にページを検査してください。';
      if (!data.pageLang)
        return 'html要素にlang属性がありません（アクセシビリティタブで指摘済みです）。先にlang属性を指定してください。';
      const detector = await getLanguageDetector(progress('言語判定'));
      status(`本文の言語を判定中…（${data.blocks.length}段落）`);
      const found = await evaluateLanguage(data, (text) => detector.detect(text, { signal }));
      results.set('lang', found);
      return `lang="${data.pageLang}"と${data.blocks.length}段落の言語を比較し、${found.length}件の指摘候補が見つかりました。`;
    });

  async function translateAll(signal: AbortSignal) {
    const translator = await getTranslator(progress('翻訳'));
    const done = await translateTexts(
      deps.englishTexts(),
      (text) => translator.translate(text, { signal }),
      translations,
      {
        signal,
        onProgress: (count, total) => status(`英語のメッセージを翻訳中… ${count}/${total}`),
      },
    );
    deps.rerender();
    return done
      ? `${done}件のメッセージを日本語に翻訳しました。`
      : '翻訳が必要なメッセージはありません。';
  }

  const translate = () => run('translate', translateAll);

  $('ai-alt').addEventListener('click', () => void checkAlt());
  $('ai-text').addEventListener('click', () => void checkText());
  $('ai-lang').addEventListener('click', () => void checkLanguage());
  $('ai-translate').addEventListener('click', () => void translate());
  $('ai-cancel').addEventListener('click', () => controller?.abort());

  if (!hasBuiltInAI()) {
    // Arcなど組み込みAIのないブラウザではタブごと隠します。
    $('tab-ai').hidden = true;
  } else void refreshAvailability().catch(() => undefined);

  return {
    results: () => [...results.values()].flat(),
    translated: (text: string | undefined) => (text ? translations.get(text.trim()) : undefined),
    reset() {
      controller?.abort();
      results.clear();
      pendingImageOrigins = [];
      render();
      status('');
    },
    /** 検査やW3C検査の後、翻訳モデルが利用可能なら自動で翻訳します。 */
    autoTranslate() {
      if (!deps.autoTranslate() || availability?.translator !== 'available') return;
      if (controller && !controller.signal.aborted && !$('ai-cancel').hidden) return;
      void run('translate', translateAll);
    },
  };
}

export type AiPanel = ReturnType<typeof setupAiPanel>;
