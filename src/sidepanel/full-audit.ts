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
import {
  aiEnabled,
  aiLabel,
  getPromptSession,
  isAbort,
  promptJson,
  withAiConsent,
} from '../ai/runtime';
import { reportFileName } from '../report/csv';
import { download } from '../report/download';

export interface FullAuditDeps {
  /** 未検査ならページを検査します。検査できればtrue。 */
  ensureAudit: () => Promise<boolean>;
  page: () => { url: string; title: string } | null;
  /** 除外ルールを適用した、すべての指摘（自動検査・AI確認・読み上げ確認） */
  results: () => AuditResult[];
  notes: () => string[];
  aiPanel: {
    runAll: (
      signal: AbortSignal,
      onStep?: (kind: 'alt' | 'text' | 'lang', usable: boolean) => void,
    ) => Promise<void>;
    cancel: () => void;
  };
  readingPanel: { collectAndReview: (signal: AbortSignal) => Promise<void>; cancel: () => void };
  manualAi: { run: () => Promise<ManualDraft[]>; cancel: () => void };
  showTarget: (selector: string, title: string) => Promise<void>;
  /** Lighthouseの結果（未実行ならresultsは空で、noteに理由が入ります） */
  lighthouse: () => Promise<{
    overview?: LighthouseOverview;
    results: AuditResult[];
    note?: string;
  }>;
  /** 実行が終わったとき（保留していたタブの切り替え用） */
  onFinish?: () => void;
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
  /** 実行中の段階の説明（進み具合の表示の中） */
  const status = (message: string) => ($('ai-full-status').textContent = message);
  /** 完了・中止・失敗の結果（進み具合の表示を閉じた後も残ります） */
  const result = (message: string) => ($('ai-full-result').textContent = message);

  // ---- 実行中の進み具合（段階・経過時間・各処理の詳細） ----
  const STEPS = [
    'ページの検査',
    '画像のaltのAI確認',
    'リンク・見出しのAI確認',
    '言語指定の確認',
    '読み上げ内容の作成とAI確認',
    '手動確認の下書き',
    '達成基準ごとのまとめ',
    'AIによる所見の作成',
  ];
  /** AI確認パネルの各確認に対応する段階と、実行中の説明 */
  const AI_CHECK_STEPS = {
    alt: [1, '画像のaltをAIで確認しています…'],
    text: [2, 'リンク・見出しをAIで確認しています…'],
    lang: [3, '言語指定を確認しています…'],
  } as const;
  /** 使えないため省いた段階 */
  const skipped = new Set<number>();
  /** 各段階で詳細を表示する、ほかのパネルの状況表示 */
  const DETAIL_SOURCES = [
    'status',
    'ai-status',
    'ai-download-progress',
    'reading-status',
    'manual-ai-status',
  ];
  let step = -1;
  let startedAt = 0;
  let ticker: ReturnType<typeof setInterval> | undefined;
  let observer: MutationObserver | null = null;
  const elapsedText = () => {
    const seconds = Math.floor((Date.now() - startedAt) / 1000);
    return seconds >= 60
      ? `${Math.floor(seconds / 60)}分${String(seconds % 60).padStart(2, '0')}秒`
      : `${seconds}秒`;
  };
  const detail = (message: string) => ($('ai-full-detail').textContent = message);

  function renderSteps() {
    $('ai-full-steps').replaceChildren(
      ...STEPS.map((name, index) => {
        const li = document.createElement('li');
        const state = skipped.has(index)
          ? 'skipped'
          : index < step
            ? 'done'
            : index === step
              ? 'current'
              : 'pending';
        li.dataset.state = state;
        if (state === 'current') li.setAttribute('aria-current', 'step');
        li.append(name);
        const label = { done: '（完了）', current: '（実行中）', skipped: '（使えないため省略）' }[
          state as 'done' | 'current' | 'skipped'
        ];
        if (label) li.append(text('span', label, 'state'));
        return li;
      }),
    );
  }
  /** 進み具合のバー（段階ごとに等分し、所見の作成中は件数に応じて進めます） */
  function setBar(fraction = 0) {
    ($('ai-full-bar') as HTMLProgressElement).value = Math.round(
      ((step + fraction) / STEPS.length) * 100,
    );
  }
  /** ヘッダーの帯（AIタブ以外を表示中でも進み具合が分かるように） */
  function updateBanner() {
    $('run-banner-text').textContent =
      `AI総合検査を実行中…${step >= 0 ? `（${step + 1}/${STEPS.length}）` : ''} 経過 ${elapsedText()}`;
  }
  function setStep(index: number, message: string) {
    step = index;
    updateBanner();
    status(`${message}（${index + 1}/${STEPS.length}）`);
    detail('');
    setBar();
    renderSteps();
  }
  function startProgress() {
    startedAt = Date.now();
    step = -1;
    skipped.clear();
    result('');
    $('ai-full-progress').hidden = false;
    $('ai-full-elapsed').textContent = '経過 0秒';
    ticker = setInterval(() => {
      $('ai-full-elapsed').textContent = `経過 ${elapsedText()}`;
      updateBanner();
    }, 1000);
    $('run-banner').hidden = false;
    updateBanner();
    // 各段階の細かな進み具合はほかのパネルに表示されるため、その内容をここにも映します。
    observer = new MutationObserver((records) => {
      const changed = records
        .map((record) =>
          record.target instanceof Element ? record.target : record.target.parentElement,
        )
        .find((el) => el && DETAIL_SOURCES.includes(el.id) && el.textContent?.trim());
      if (changed) detail(changed.textContent!.trim());
    });
    for (const id of DETAIL_SOURCES) {
      const el = document.getElementById(id);
      if (el) observer.observe(el, { childList: true, characterData: true, subtree: true });
    }
  }
  function stopProgress(message: string) {
    clearInterval(ticker);
    observer?.disconnect();
    observer = null;
    const elapsed = startedAt ? `（所要時間 ${elapsedText()}）` : '';
    $('ai-full-progress').hidden = true;
    $('run-banner').hidden = true;
    step = -1;
    result(message ? `${message}${elapsed}` : '');
  }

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
    // 実行中と、AIを使えない設定のときは押せないようにします。
    $('ai-full').toggleAttribute('disabled', value || !aiEnabled());
    $('ai-full-cancel').hidden = !value;
    render();
  }

  async function writeInsights(detected: CriterionSummary[], signal: AbortSignal, notes: string[]) {
    let session: Awaited<ReturnType<typeof getPromptSession>>;
    try {
      session = await getPromptSession('text', (ratio) =>
        detail(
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
      detail(`達成基準ごとの所見を作成中… ${index + 1}/${targets.length}`);
      setBar(index / (targets.length + 1));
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
    startProgress();
    try {
      setStep(0, 'ページを検査しています…');
      if (!(await deps.ensureAudit())) {
        stopProgress(
          'ページを検査できなかったため中止しました。上部のメッセージを確認してください。',
        );
        return;
      }
      const page = deps.page()!;
      setStep(1, AI_CHECK_STEPS.alt[1]);
      await deps.aiPanel.runAll(signal, (kind, usable) => {
        const [index, message] = AI_CHECK_STEPS[kind];
        if (!usable) skipped.add(index);
        setStep(index, message);
      });
      signal.throwIfAborted();
      setStep(4, '読み上げ内容を作成し、AIで確認しています…');
      await deps.readingPanel.collectAndReview(signal);
      signal.throwIfAborted();
      setStep(5, '手動確認の下書きを作っています…');
      const drafts = await deps.manualAi.run();
      signal.throwIfAborted();
      setStep(6, '達成基準ごとにまとめています…');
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
      setStep(7, 'AIで所見を作成しています…');
      const session = await writeInsights(detected, signal, notes);
      if (session && detected.length) {
        detail('全体の所見をまとめています…');
        setBar(
          detected.slice(0, MAX_AI_CRITERIA).length /
            (detected.slice(0, MAX_AI_CRITERIA).length + 1),
        );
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
      stopProgress(
        `AI総合検査が完了しました。不適合の可能性 ${failed}基準、要確認 ${detected.length - failed}基準です。判定は推測のため、内容を確認してください。`,
      );
    } catch (error) {
      if (current === generation)
        stopProgress(
          isAbort(error) ? '中止しました。' : `AI総合検査に失敗しました: ${errorText(error)}`,
        );
    } finally {
      setRunning(false);
      deps.onFinish?.();
    }
  }

  function cancel() {
    controller?.abort();
    deps.aiPanel.cancel();
    deps.readingPanel.cancel();
    deps.manualAi.cancel();
  }

  $('ai-full').addEventListener('click', () => {
    if (running) return;
    // クラウドのAIでは、開始時に1回だけ送信を確認し、各段階では確認しません。
    withAiConsent(run).catch((error: unknown) =>
      result(isAbort(error) ? '中止しました。' : errorText(error)),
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
    isRunning: () => running,
    cancel,
    /** ページの移動・再検査時に結果を消します。実行中は、abortがtrueのときだけ中止します。 */
    reset(abort: boolean) {
      if (running && !abort) return;
      if (running) cancel();
      generation += 1;
      report = null;
      render();
      // 中止した実行の後始末（経過時間の更新を止め、進み具合の表示を閉じる）
      stopProgress('');
    },
    /** タブ切り替え用: 現在のレポートを保存します（実行中なら中止して途中までを保存します）。 */
    snapshot(): FullAuditSnapshot {
      return { report, status: running ? '' : ($('ai-full-result').textContent ?? '') };
    },
    /** タブ切り替え用: 保存したレポートを表示します（未保存ならリセットします）。 */
    restore(snapshot?: FullAuditSnapshot) {
      if (running) cancel();
      generation += 1;
      report = snapshot?.report ?? null;
      render();
      stopProgress('');
      result(snapshot?.status ?? '');
    },
  };
}
