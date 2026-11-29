import type { AuditResult } from '../types/audit';
import type { ManualDraft } from '../ai/manual';
import {
  CRITERION_SCHEMA,
  criterionPromptText,
  groupFindings,
  OVERALL_SCHEMA,
  overallPromptText,
  reportToMarkdown,
  summarizeByCriterion,
  type AiAuditReport,
  type LighthouseOverview,
  type CriterionResponse,
  type CriterionSummary,
  type OverallResponse,
} from '../ai/report';
import { aiLabel, getPromptSession, isAbort, promptJson, withAiConsent } from '../ai/runtime';
import { reportFileName } from '../report/csv';
import { download } from '../report/download';

export interface FullAuditDeps {
  /** 未検査ならページを検査します。検査できればtrue。 */
  ensureAudit: () => Promise<boolean>;
  page: () => { url: string; title: string } | null;
  /** 除外ルールを適用した、すべての指摘（自動検査・AI確認・読み上げ確認） */
  results: () => AuditResult[];
  notes: () => string[];
  aiPanel: { runAll: (signal: AbortSignal) => Promise<void>; cancel: () => void };
  readingPanel: { collectAndReview: (signal: AbortSignal) => Promise<void>; cancel: () => void };
  manualAi: { run: () => Promise<ManualDraft[]>; cancel: () => void };
  showTarget: (selector: string, title: string) => Promise<void>;
  /** Lighthouseの結果（未実行ならresultsは空で、noteに理由が入ります） */
  lighthouse: () => Promise<{
    overview?: LighthouseOverview;
    results: AuditResult[];
    note?: string;
  }>;
  /** レポートが変わったとき（概要の表示更新用） */
  onChange?: () => void;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** AIで所見を作る達成基準の上限（処理時間と送信量を抑えるため）。 */
const MAX_AI_CRITERIA = 20;

function text<K extends keyof HTMLElementTagNameMap>(tag: K, value: string, className?: string) {
  const el = document.createElement(tag);
  el.textContent = value;
  if (className) el.className = className;
  return el;
}

const label = (summary: { id: string; name: string; level: string }) =>
  summary.level ? `${summary.id} ${summary.name}（${summary.level}）` : summary.name;

export interface FullAuditSnapshot {
  report: AiAuditReport | null;
  status: string;
}

export function setupFullAudit(deps: FullAuditDeps) {
  let controller: AbortController | null = null;
  let report: AiAuditReport | null = null;
  let running = false;
  // タブを切り替えたときに、前のタブで中止した実行の表示が残らないようにするための番号です。
  let generation = 0;
  const status = (message: string) => ($('ai-full-status').textContent = message);

  function criterionCard(summary: CriterionSummary, showTarget: FullAuditDeps['showTarget']) {
    const article = document.createElement('article');
    article.className = 'criterion';
    article.dataset.verdict = summary.verdict === '不適合の可能性' ? 'fail' : 'review';
    article.append(
      text('span', summary.verdict, 'badge'),
      text('h4', label(summary)),
      text(
        'p',
        `指摘候補 ${summary.findings.length}件${summary.drafts.length ? ` / 手動確認の下書き ${summary.drafts.length}件` : ''}`,
      ),
    );
    if (summary.summary) article.append(text('p', summary.summary));
    if (summary.action) article.append(text('p', `対応: ${summary.action}`, 'fix-example'));
    const details = document.createElement('details');
    details.append(text('summary', '指摘候補の内訳'));
    const list = document.createElement('ul');
    for (const group of groupFindings(summary.findings).slice(0, 10)) {
      const li = text('li', `${group.title} ×${group.count}`);
      const first = summary.findings.find(
        (result) => result.title === group.title && result.selector,
      );
      if (first?.selector) {
        const show = text('button', '対象を表示');
        show.type = 'button';
        show.addEventListener('click', () => void showTarget(first.selector!, first.title));
        li.append(' ', show);
      }
      list.append(li);
    }
    for (const draft of summary.drafts)
      list.append(text('li', `手動確認の下書き（${draft.status}）: ${draft.summary}`));
    details.append(list);
    article.append(details);
    return article;
  }

  function render() {
    const container = $('ai-full-report');
    $('ai-full-download').toggleAttribute('disabled', !report || running);
    deps.onChange?.();
    if (!report) return container.replaceChildren();
    const nodes: HTMLElement[] = [];
    if (report.overall) {
      nodes.push(text('h4', '全体の所見'), text('p', report.overall.summary));
      if (report.overall.priorities.length) {
        nodes.push(text('h4', '優先して取り組む対応'));
        const ol = document.createElement('ol');
        ol.append(...report.overall.priorities.map((item) => text('li', item)));
        nodes.push(ol);
      }
    }
    const failed = report.detected.filter((summary) => summary.verdict === '不適合の可能性').length;
    nodes.push(
      text(
        'p',
        `不適合の可能性 ${failed}基準 / 要確認 ${report.detected.length - failed}基準 / 自動検出なし ${report.undetected.length}基準`,
        'ai-full-counts',
      ),
      ...report.detected.map((summary) => criterionCard(summary, deps.showTarget)),
    );
    if (report.lighthouse) {
      const lighthouse = report.lighthouse;
      const block = document.createElement('details');
      block.className = 'block';
      block.append(
        text(
          'summary',
          `Lighthouse（参考）: ${lighthouse.categories.map((category) => `${category.title} ${category.score ?? '–'}`).join('・')}`,
        ),
        text(
          'p',
          'アクセシビリティの監査は、上の達成基準ごとの判定候補に含めています。パフォーマンス・ベストプラクティス・SEOの主な改善項目は次のとおりです。',
          'hint',
        ),
      );
      const list = document.createElement('ul');
      list.append(
        ...lighthouse.issues.map((issue) =>
          text(
            'li',
            `${issue.category}: ${issue.title}${issue.count > 1 ? ` ×${issue.count}` : ''}`,
          ),
        ),
      );
      if (lighthouse.issues.length) block.append(list);
      nodes.push(block);
    }
    const undetected = document.createElement('details');
    undetected.append(
      text(
        'summary',
        `自動では問題が見つからなかった達成基準（${report.undetected.length}件・人による確認が必要）`,
      ),
    );
    const list = document.createElement('ul');
    list.append(...report.undetected.map((summary) => text('li', label(summary))));
    undetected.append(list);
    nodes.push(undetected);
    container.replaceChildren(...nodes);
  }

  function setRunning(value: boolean) {
    running = value;
    $('ai-full').toggleAttribute('disabled', value);
    $('ai-full-cancel').hidden = !value;
    render();
  }

  async function writeInsights(detected: CriterionSummary[], signal: AbortSignal, notes: string[]) {
    let session: Awaited<ReturnType<typeof getPromptSession>>;
    try {
      session = await getPromptSession('text', (ratio) =>
        status(
          ratio >= 1
            ? 'モデルを準備しています…'
            : `モデルをダウンロード中… ${Math.round(ratio * 100)}%`,
        ),
      );
    } catch (error) {
      notes.push(`AIを利用できないため、AIによる所見は作成していません（${errorText(error)}）。`);
      return undefined;
    }
    const targets = detected.slice(0, MAX_AI_CRITERIA);
    if (detected.length > targets.length)
      notes.push(`AIの所見は優先度の高い${targets.length}基準だけに作成しました。`);
    for (const [index, summary] of targets.entries()) {
      signal.throwIfAborted();
      status(`達成基準ごとの所見をAIで作成中… ${index + 1}/${targets.length}`);
      try {
        const response = await promptJson<CriterionResponse>(
          session,
          criterionPromptText(summary),
          CRITERION_SCHEMA,
          signal,
        );
        summary.summary = response.summary?.trim();
        summary.action = response.action?.trim();
        render();
      } catch (error) {
        if (isAbort(error)) throw error;
      }
    }
    return session;
  }

  async function run() {
    const current = ++generation;
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    report = null;
    setRunning(true);
    try {
      status('ページを検査しています…（1/5）');
      if (!(await deps.ensureAudit())) {
        status('ページを検査できなかったため中止しました。上部のメッセージを確認してください。');
        return;
      }
      const page = deps.page()!;
      status('画像・リンク・見出し・言語をAIで確認しています…（2/5）');
      await deps.aiPanel.runAll(signal);
      signal.throwIfAborted();
      status('読み上げ内容を作成し、AIで確認しています…（3/5）');
      await deps.readingPanel.collectAndReview(signal);
      signal.throwIfAborted();
      status('手動確認の下書きを作っています…（4/5）');
      const drafts = await deps.manualAi.run();
      signal.throwIfAborted();
      status('達成基準ごとにまとめています…（5/5）');
      const lighthouse = await deps.lighthouse();
      signal.throwIfAborted();
      const { detected, undetected } = summarizeByCriterion(
        [...deps.results(), ...lighthouse.results],
        drafts,
      );
      const notes = [...deps.notes()];
      if (lighthouse.note) notes.push(lighthouse.note);
      report = {
        url: page.url,
        title: page.title,
        createdAt: new Date().toISOString(),
        ai: aiLabel(),
        detected,
        undetected: undetected.map(({ id, name, level }) => ({ id, name, level })),
        drafts,
        notes,
        lighthouse: lighthouse.overview,
      };
      render();
      const session = await writeInsights(detected, signal, notes);
      if (session && detected.length) {
        status('全体の所見をAIでまとめています…');
        try {
          report.overall = await promptJson<OverallResponse>(
            session,
            overallPromptText(page, detected, undetected.length, lighthouse.overview),
            OVERALL_SCHEMA,
            signal,
          );
          report.overall.priorities = (report.overall.priorities ?? [])
            .filter((item) => item.trim())
            .slice(0, 3);
        } catch (error) {
          if (isAbort(error)) throw error;
          notes.push('全体の所見をAIで作成できませんでした。');
        }
      }
      const failed = detected.filter((summary) => summary.verdict === '不適合の可能性').length;
      status(
        `AI総合検査が完了しました。不適合の可能性 ${failed}基準、要確認 ${detected.length - failed}基準です。判定は推測のため、内容を確認してください。`,
      );
    } catch (error) {
      if (current === generation)
        status(isAbort(error) ? '中止しました。' : `AI総合検査に失敗しました: ${errorText(error)}`);
    } finally {
      setRunning(false);
    }
  }

  function cancel() {
    controller?.abort();
    deps.aiPanel.cancel();
    deps.readingPanel.cancel();
    deps.manualAi.cancel();
  }

  $('ai-full').addEventListener('click', () => {
    // クラウドのAIでは、開始時に1回だけ送信を確認し、各段階では確認しません。
    withAiConsent(run).catch((error: unknown) =>
      status(isAbort(error) ? '中止しました。' : errorText(error)),
    );
  });
  $('ai-full-cancel').addEventListener('click', cancel);
  $('ai-full-download').addEventListener('click', () => {
    if (!report) return;
    download(
      reportFileName(report.url, report.createdAt, 'md').replace('wai-report', 'wai-ai-report'),
      reportToMarkdown(report),
      'text/markdown;charset=utf-8',
    );
  });

  return {
    report: () => report,
    /** ページの移動・再検査時に結果を消します。実行中は、abortがtrueのときだけ中止します。 */
    reset(abort: boolean) {
      if (running && !abort) return;
      if (running) cancel();
      generation += 1;
      report = null;
      render();
      status('');
    },
    /** タブ切り替え用: 現在のレポートを保存します（実行中なら中止して途中までを保存します）。 */
    snapshot(): FullAuditSnapshot {
      return { report, status: running ? '' : ($('ai-full-status').textContent ?? '') };
    },
    /** タブ切り替え用: 保存したレポートを表示します（未保存ならリセットします）。 */
    restore(snapshot?: FullAuditSnapshot) {
      if (running) cancel();
      generation += 1;
      report = snapshot?.report ?? null;
      render();
      status(snapshot?.status ?? '');
    },
  };
}
