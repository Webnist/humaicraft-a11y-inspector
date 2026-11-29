import type { ErrorMessageCandidate, LinkCandidate, ReadingItem } from '../types/ai';
import type { AuditResult } from '../types/audit';
import type { ClarityResponse } from '../ai/clarity';
import { LINK_SCHEMA, linkPromptText, linkResults } from '../ai/clarity';
import {
  COLOR_PROMPT,
  COLOR_SCHEMA,
  colorDraft,
  ERROR_SCHEMA,
  errorDraft,
  errorPromptText,
  linkDraft,
  MANUAL_ITEMS,
  readingOrderDraft,
  type ColorResponse,
  type ManualDraft,
} from '../ai/manual';
import { aiEnabled, getPromptSession, isAbort, promptJson, withAiConsent } from '../ai/runtime';
import { loadImage } from '../ai/image';
import { chunk } from '../ai/results';
import { readingOrderResults } from '../reading/order';

export interface ManualAiDeps {
  send: (message: object) => Promise<{ ok?: boolean; data?: unknown } | undefined>;
  /** 検査対象タブの表示中の画面をdata URLで取得します。 */
  captureScreen: () => Promise<string>;
  /** axe-coreの指摘件数（例: link-in-text-block） */
  axeCount: (ruleId: string) => number;
  applyDraft: (draft: ManualDraft) => boolean;
  showTarget: (selector: string, title: string) => Promise<void>;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const STATUS_CLASS: Record<ManualDraft['status'], string> = {
  合格: 'pass',
  不合格: 'fail',
  要確認: 'review',
  対象外: 'info',
};
const noAI = (item: string, reason: string): ManualDraft => ({
  item,
  status: '要確認',
  summary: reason,
  details: [],
});

export interface ManualAiSnapshot {
  drafts: ManualDraft[];
  status: string;
}

export function setupManualAi(deps: ManualAiDeps) {
  let controller: AbortController | null = null;
  let drafts: ManualDraft[] = [];
  const status = (message: string) => ($('manual-ai-status').textContent = message);

  function render() {
    $('manual-ai-results').replaceChildren(
      ...drafts.map((draft) => {
        const article = document.createElement('article');
        article.className = 'manual-result';
        article.dataset.status = STATUS_CLASS[draft.status];
        const heading = document.createElement('h4');
        heading.textContent = `${draft.item}: 判定候補「${draft.status}」`;
        const summary = document.createElement('p');
        summary.textContent = draft.summary;
        article.append(heading, summary);
        if (draft.details.length) {
          const list = document.createElement('ul');
          list.append(
            ...draft.details.slice(0, 5).map((detail) => {
              const li = document.createElement('li');
              li.textContent = detail;
              return li;
            }),
          );
          article.append(list);
        }
        const apply = document.createElement('button');
        apply.type = 'button';
        apply.textContent =
          draft.status === '要確認' ? 'メモをチェックリストに反映' : 'チェックリストに反映';
        apply.addEventListener('click', () => {
          apply.textContent = deps.applyDraft(draft) ? '反映しました' : '反映できませんでした';
        });
        article.append(apply);
        if (draft.selector) {
          const show = document.createElement('button');
          show.type = 'button';
          show.textContent = '対象を表示';
          show.addEventListener('click', () => void deps.showTarget(draft.selector!, draft.item));
          article.append(show);
        }
        return article;
      }),
    );
  }

  async function collect<T>(type: string): Promise<T | undefined> {
    const response = await deps.send({ type });
    return response?.ok ? (response.data as T) : undefined;
  }

  const progress = (ratio: number) =>
    status(
      ratio >= 1
        ? 'モデルを準備しています…'
        : `モデルをダウンロード中… ${Math.round(ratio * 100)}%`,
    );

  async function batches<T>(
    items: T[],
    build: (batch: T[]) => string,
    schema: object,
    signal: AbortSignal,
  ) {
    const session = await getPromptSession('text', progress);
    const out: { batch: T[]; response: ClarityResponse }[] = [];
    for (const batch of chunk(items, 8)) {
      signal.throwIfAborted();
      try {
        out.push({
          batch,
          response: await promptJson<ClarityResponse>(session, build(batch), schema, signal),
        });
      } catch (error) {
        if (isAbort(error)) throw error;
      }
    }
    return out;
  }

  async function readingOrder(): Promise<ManualDraft> {
    const items = await collect<ReadingItem[]>('WAI_COLLECT_READING');
    if (!items) throw new Error('先にページを検査してください。');
    return readingOrderDraft(items.length, readingOrderResults(items));
  }

  async function links(signal: AbortSignal): Promise<ManualDraft> {
    const data = await collect<{ links: LinkCandidate[] }>('WAI_COLLECT_TEXTS');
    if (!data) throw new Error('先にページを検査してください。');
    const responses = await batches(data.links, linkPromptText, LINK_SCHEMA, signal);
    const unclear: AuditResult[] = responses.flatMap(({ batch, response }) =>
      linkResults(batch, response),
    );
    return linkDraft(data.links.length, unclear);
  }

  async function errors(signal: AbortSignal): Promise<ManualDraft> {
    const candidates = await collect<ErrorMessageCandidate[]>('WAI_COLLECT_ERRORS');
    if (!candidates) throw new Error('先にページを検査してください。');
    if (!candidates.length) return errorDraft([], []);
    return errorDraft(candidates, await batches(candidates, errorPromptText, ERROR_SCHEMA, signal));
  }

  async function color(signal: AbortSignal): Promise<ManualDraft> {
    const axeHits = deps.axeCount('link-in-text-block');
    let image: ImageBitmapSource;
    try {
      image = await loadImage(await deps.captureScreen(), signal);
    } catch (error) {
      if (isAbort(error)) throw error;
      return {
        ...colorDraft(null, axeHits),
        summary: `画面を取得できなかったため、AIでの確認は行っていません（${errorText(error)}）。`,
      };
    }
    const session = await getPromptSession('image', progress);
    const response = await promptJson<ColorResponse>(
      session,
      [
        {
          role: 'user',
          content: [
            { type: 'text', value: COLOR_PROMPT },
            { type: 'image', value: image },
          ],
        },
      ],
      COLOR_SCHEMA,
      signal,
    );
    if (response.verdict !== 'possible') return colorDraft({ ...response, findings: [] }, axeHits);
    const findings = response.findings?.length ? response.findings : [response.reason];
    return colorDraft({ ...response, findings }, axeHits);
  }

  async function run(): Promise<ManualDraft[]> {
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    $('manual-ai').toggleAttribute('disabled', true);
    $('manual-ai-cancel').hidden = false;
    drafts = [];
    render();
    const ai = aiEnabled();
    const steps: [string, string, (signal: AbortSignal) => Promise<ManualDraft>, boolean][] = [
      [MANUAL_ITEMS.readingOrder, '読み上げ順と表示位置を比較中…', readingOrder, false],
      [MANUAL_ITEMS.link, 'リンクの目的をAIで確認中…', links, true],
      [MANUAL_ITEMS.error, 'エラーメッセージをAIで確認中…', errors, true],
      [MANUAL_ITEMS.color, '表示中の画面をAIで確認中…', color, true],
    ];
    try {
      for (const [item, message, task, needsAI] of steps) {
        signal.throwIfAborted();
        status(message);
        try {
          drafts.push(
            needsAI && !ai
              ? noAI(item, 'Chrome組み込みAIが使えないブラウザのため、確認できません。')
              : await task(signal),
          );
        } catch (error) {
          if (isAbort(error)) throw error;
          drafts.push(noAI(item, `確認できませんでした: ${errorText(error)}`));
        }
        render();
      }
      status(
        `${drafts.length}項目の判定候補を作りました。内容を確認し、「チェックリストに反映」で記録してください。判定はAIや位置関係からの推測です。`,
      );
    } catch (error) {
      status(isAbort(error) ? '中止しました。' : `下書きに失敗しました: ${errorText(error)}`);
    } finally {
      $('manual-ai').toggleAttribute('disabled', false);
      $('manual-ai-cancel').hidden = true;
    }
    return drafts;
  }

  $('manual-ai').addEventListener('click', () => {
    // クラウドのAIでは、4項目の確認の前に1回だけ送信を確認します。
    (aiEnabled() ? withAiConsent(run) : run()).catch((error: unknown) =>
      status(isAbort(error) ? '中止しました。' : errorText(error)),
    );
  });
  $('manual-ai-cancel').addEventListener('click', () => controller?.abort());

  return {
    /** AI総合検査用: 4項目の下書きを作って返します。 */
    run,
    cancel: () => controller?.abort(),
    drafts: () => drafts,
    reset() {
      controller?.abort();
      drafts = [];
      render();
      status('');
    },
    /** タブ切り替え用: 現在の下書きを保存します。 */
    snapshot(): ManualAiSnapshot {
      return { drafts, status: $('manual-ai-status').textContent ?? '' };
    },
    /** タブ切り替え用: 保存した下書きを表示します（未保存ならリセットします）。 */
    restore(snapshot?: ManualAiSnapshot) {
      controller?.abort();
      drafts = snapshot?.drafts ?? [];
      render();
      status(snapshot?.status ?? '');
    },
  };
}
