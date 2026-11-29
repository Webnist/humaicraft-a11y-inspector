import type { AuditResult } from '../types/audit';
import {
  normalizeLighthouse,
  sameDocumentUrl,
  scoreRating,
  type LighthouseFinding,
  type LighthouseSummary,
} from '../lighthouse/normalize';
import {
  PSI_ORIGIN,
  psiUnsupportedReason,
  runPageSpeed,
  type PsiStrategy,
} from '../lighthouse/psi';

export interface LighthousePanelDeps {
  /** 対象タブのIDとURL */
  target: () => { tabId?: number; url?: string; title?: string };
  /** 設定（APIキー・端末・送信前の確認） */
  settings: () => { apiKey: string; strategy: PsiStrategy; confirm: boolean };
  saveStrategy: (strategy: PsiStrategy) => void;
  confirm: (message: string, title: string) => Promise<boolean>;
  renderList: (container: HTMLElement, results: AuditResult[]) => void;
  /** 除外ルールに該当する指摘を取り除きます。 */
  filter: <T extends AuditResult>(results: T[]) => T[];
  /** 自動検査（axe-core）で検出済みのルールID（未検査ならnull） */
  axeRuleIds: () => Set<string> | null;
  /** 検査中に別のタブへ切り替わっていたら、そのタブの保存済みの状態へ結果を渡します。 */
  deliver: (tabId: number | undefined, snapshot: LighthouseSnapshot) => boolean;
  onChange: () => void;
}

export interface LighthouseSnapshot {
  summary: LighthouseSummary | null;
  status: string;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** 読み込むJSONの上限（DevToolsのレポートは通常数MB） */
const MAX_FILE_SIZE = 50 * 1024 * 1024;
const SOURCE_LABELS = { psi: 'PageSpeed Insights', json: 'JSONを読み込み' } as const;
const FORM_FACTORS: Record<string, string> = { mobile: 'モバイル', desktop: 'デスクトップ' };

function text<K extends keyof HTMLElementTagNameMap>(tag: K, value: string, className?: string) {
  const el = document.createElement(tag);
  el.textContent = value;
  if (className) el.className = className;
  return el;
}

export function setupLighthousePanel(deps: LighthousePanelDeps) {
  let summary: LighthouseSummary | null = null;
  let controller: AbortController | null = null;
  const status = (message: string) => ($('lighthouse-status').textContent = message);

  /** 除外ルールと、自動検査と重複するアクセシビリティの指摘を取り除いた指摘 */
  function visibleFindings(): { shown: LighthouseFinding[]; duplicated: number; hidden: number } {
    if (!summary) return { shown: [], duplicated: 0, hidden: 0 };
    const axe = deps.axeRuleIds();
    const unique = summary.findings.filter(
      (finding) => !(finding.lighthouseCategory === 'accessibility' && axe?.has(finding.auditId)),
    );
    const shown = deps.filter(unique);
    return {
      shown,
      duplicated: summary.findings.length - unique.length,
      hidden: unique.length - shown.length,
    };
  }

  function render() {
    const report = $('lighthouse-report');
    report.hidden = !summary;
    $('count-lighthouse').textContent = summary ? String(visibleFindings().shown.length) : '';
    if (!summary) {
      $('lighthouse-results').replaceChildren();
      deps.onChange();
      return;
    }
    const meta = [
      SOURCE_LABELS[summary.source],
      FORM_FACTORS[summary.formFactor] ?? summary.formFactor,
      new Date(summary.fetchedAt).toLocaleString(),
      summary.lighthouseVersion && `Lighthouse ${summary.lighthouseVersion}`,
    ].filter(Boolean);
    $('lighthouse-meta').textContent = `${meta.join(' / ')}\n${summary.url}`;
    const current = deps.target().url;
    const mismatch = !!current && !!summary.url && !sameDocumentUrl(current, summary.url);
    const warning = $('lighthouse-url-warning');
    warning.hidden = !mismatch;
    warning.textContent = mismatch
      ? '表示中のページと結果のURLが異なります。「対象を表示」は同じページを開いているときだけ使えます。'
      : '';
    $('lighthouse-scores').replaceChildren(
      ...summary.categories.map((category) => {
        const li = document.createElement('li');
        li.className = 'score-tile';
        li.dataset.rating = scoreRating(category.score);
        li.append(
          text('span', category.title),
          text('strong', category.score === null ? '–' : String(category.score)),
        );
        return li;
      }),
    );
    $('lighthouse-metrics-block').hidden = !summary.metrics.length;
    $('lighthouse-metrics').replaceChildren(
      ...summary.metrics.flatMap((metric) => {
        const dd = text('dd', metric.displayValue || '–');
        dd.dataset.rating = scoreRating(metric.score === null ? null : metric.score * 100);
        return [text('dt', metric.title), dd];
      }),
    );
    $('lighthouse-warnings').replaceChildren(
      ...summary.warnings.map((warning) => text('li', warning)),
    );
    const { shown, duplicated, hidden } = visibleFindings();
    const notes = [
      duplicated && `自動検査と重複する${duplicated}件を省略`,
      hidden && `除外ルールにより${hidden}件を非表示`,
    ].filter(Boolean);
    $('lighthouse-summary').textContent =
      `改善が必要な項目 ${shown.length}件${notes.length ? `（${notes.join('、')}）` : ''}`;
    deps.renderList($('lighthouse-results'), shown);
    deps.onChange();
  }

  function setRunning(running: boolean) {
    $('lighthouse-run').toggleAttribute('disabled', running);
    $('lighthouse-cancel').hidden = !running;
  }

  async function runPsi() {
    const target = deps.target();
    const reason = psiUnsupportedReason(target.url ?? '');
    if (reason) return status(reason);
    // 権限の確認画面はクリック直後に出す必要があるため、最初に要求します。
    const granted = await chrome.permissions.request({ origins: [PSI_ORIGIN] });
    if (!granted)
      return status('PageSpeed Insights（googleapis.com）への通信が許可されませんでした。');
    const settings = deps.settings();
    if (
      settings.confirm &&
      !(await deps.confirm(
        `このページのURLをGoogleのPageSpeed Insightsへ送信し、Googleのサーバーで読み込んでLighthouseを実行します。\n${target.url}\nページの内容（入力値など）は送信しませんが、公開されていないページは検査できません。`,
        'PageSpeed Insightsで検査しますか？',
      ))
    )
      return status('PageSpeed Insightsでの検査を中止しました。');
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    setRunning(true);
    status(
      `PageSpeed Insightsで検査中です（${settings.strategy === 'mobile' ? 'モバイル' : 'デスクトップ'}）。30秒〜1分ほどかかります…`,
    );
    try {
      const response = await runPageSpeed(target.url!, settings.strategy, settings.apiKey, signal);
      const result = normalizeLighthouse(response, 'psi');
      const done = 'PageSpeed Insightsでの検査が完了しました。';
      // 検査中に別のタブへ切り替えていたら、そのタブの結果として保存します。
      if (deps.deliver(target.tabId, { summary: result, status: done })) return;
      summary = result;
      status(done);
      render();
    } catch (error) {
      if (signal.aborted) status('PageSpeed Insightsでの検査を中止しました。');
      else status(errorText(error));
    } finally {
      if (controller?.signal === signal) {
        controller = null;
        setRunning(false);
      }
    }
  }

  async function importFile(file: File) {
    if (file.size > MAX_FILE_SIZE) return status('ファイルが大きすぎます（50MBまで）。');
    try {
      const json: unknown = JSON.parse(await file.text());
      summary = normalizeLighthouse(json, 'json');
      status(`「${file.name}」を読み込みました。`);
      render();
    } catch (error) {
      status(
        error instanceof SyntaxError
          ? 'JSONとして読み込めませんでした。LighthouseのJSONファイルを選んでください。'
          : errorText(error),
      );
    }
  }

  const strategySelect = $<HTMLSelectElement>('lighthouse-strategy');
  strategySelect.value = deps.settings().strategy;
  strategySelect.addEventListener('change', () =>
    deps.saveStrategy(strategySelect.value === 'desktop' ? 'desktop' : 'mobile'),
  );
  $('lighthouse-run').addEventListener('click', () => void runPsi());
  $('lighthouse-cancel').addEventListener('click', () => controller?.abort());
  $('lighthouse-clear').addEventListener('click', () => {
    summary = null;
    render();
    status('Lighthouseの結果をクリアしました。');
  });
  const fileInput = $<HTMLInputElement>('lighthouse-file');
  $('lighthouse-file-button').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (file) void importFile(file);
  });
  const drop = $('lighthouse-drop');
  drop.addEventListener('dragover', (event) => {
    event.preventDefault();
    drop.dataset.dragging = 'true';
  });
  drop.addEventListener('dragleave', () => delete drop.dataset.dragging);
  drop.addEventListener('drop', (event) => {
    event.preventDefault();
    delete drop.dataset.dragging;
    const file = event.dataTransfer?.files[0];
    if (file) void importFile(file);
  });

  return {
    /** 表示中の指摘（除外ルール・自動検査との重複を除く） */
    results: () => visibleFindings().shown,
    summary: () => summary,
    /** 除外ルールの変更や再検査を表示に反映します。 */
    refresh: render,
    /** 保存した設定（端末）を選択肢に反映します。 */
    syncSettings() {
      strategySelect.value = deps.settings().strategy;
    },
    snapshot(): LighthouseSnapshot {
      return { summary, status: $('lighthouse-status').textContent ?? '' };
    },
    /** タブ切り替え用: 保存した結果を表示します。検査中のPageSpeed Insightsは中止しません。 */
    restore(snapshot?: LighthouseSnapshot) {
      summary = snapshot?.summary ?? null;
      status(snapshot?.status ?? '');
      render();
    },
    reset() {
      summary = null;
      status('');
      render();
    },
  };
}

export type LighthousePanel = ReturnType<typeof setupLighthousePanel>;
