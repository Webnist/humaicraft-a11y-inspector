import './styles/main.css';
import type { AuditCategory, AuditResult, PageAudit } from '../types/audit';
import type { ValidatorRun, ValidatorTarget } from '../types/validator';
import type { FocusRecord, ManualAutomationResult } from '../types/manual';
import { permissionPattern, SEVERITY_LABELS, unsupportedPageReason } from '../shared/constants';
import { sanitizeHtml } from '../content/sanitizer';
import {
  addIgnoredRule,
  aiConfigOf,
  FONT_SIZES,
  isFontSize,
  loadSettings,
  removeIgnoredRule,
  saveSettings,
  withoutIgnored,
  type Settings,
} from '../storage/settings';
import { validateHtml } from '../validator/client';
import { cssContext, formatCss, isMinifiedCss } from '../validator/format-css';
import {
  classifyMessage,
  CLASS_LABELS,
  CLASS_NOTES,
  type MessageClass,
} from '../validator/classify';
import { aiEnabled, aiLabel, configureAi, hasBuiltInAI } from '../ai/runtime';
import {
  isLocalEndpoint,
  PROVIDERS,
  providerOrigin,
  type AiProviderId,
  type CloudProviderId,
} from '../ai/providers';
import {
  CSS_VALIDATOR_INTERVAL,
  CSS_VALIDATOR_ORIGIN,
  stylesheetLabel,
  validateCss,
} from '../validator/css';
import { auditToCsv, reportFileName, UTF8_BOM } from '../report/csv';
import { download } from '../report/download';
import { setupAiPanel, type AiPanelSnapshot } from './ai-panel';
import { renderGroupList, type GroupView } from './groups';
import { groupMessages, groupResults, type ResultGroup } from '../report/group';
import { setupReadingPanel, type ReadingSnapshot } from './reading-panel';
import { setupManualAi, type ManualAiSnapshot } from './manual-ai';
import { setupFullAudit, type FullAuditSnapshot } from './full-audit';
import { setupLighthousePanel, type LighthouseSnapshot } from './lighthouse-panel';
import { lighthouseAccessibilityResults, lighthouseOverview } from '../ai/report';
import { sameDocumentUrl } from '../lighthouse/normalize';
import { draftMemo, type ManualDraft } from '../ai/manual';
const CATEGORY_LABELS: Record<AuditCategory, string> = {
  accessibility: 'アクセシビリティ',
  html: 'HTML',
  heading: '見出し',
  landmark: 'ランドマーク',
  image: '画像',
  link: 'リンク',
  form: 'フォーム',
  interactive: '操作要素',
  css: 'CSS',
  ai: 'AI確認',
  performance: 'パフォーマンス',
  manual: '手動確認',
  lighthouse: 'Lighthouse',
};
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
/** 除外ルールに該当する指摘を取り除きます。 */
const visible = (results: AuditResult[]) => withoutIgnored(results, settings?.ignoredRules ?? []);
const hiddenNote = (all: AuditResult[]) => {
  const hidden = all.length - visible(all).length;
  return hidden ? `、除外ルールにより${hidden}件を非表示` : '';
};
let tabId: number | undefined;
let page: PageAudit | null = null;
let validator: ValidatorRun[] = [];
/** 検査したCSSの本文（出どころの表示名→本文。minifyされたものは整形済み） */
let cssTexts = new Map<string, string>();
let settings: Settings;
const requestedTargetTabId = Number(new URLSearchParams(location.search).get('targetTabId'));
const fixedTarget = Number.isInteger(requestedTargetTabId) && requestedTargetTabId > 0;
let windowId: number | undefined;
let focusRecording = false;
/** 手動確認チェックリストで「未確認」以外にした項目数（現在のページ） */
let manualDone = 0;
/** 確認アシスタントの最新の結果（タブ切り替え時の保存用） */
let manualAutomation: ManualAutomationResult[] = [];
const manualItems = [
  'Tabキーですべての操作要素へ移動できる',
  'フォーカス順が視覚順と一致している',
  'フォーカスインジケーターが十分に見える',
  'フォーカスが画面外へ移動しない',
  'モーダル内でフォーカスが適切に管理される',
  'Escキーでモーダルを閉じられる',
  '200%拡大で情報や操作が欠落しない',
  '320 CSS px相当で横スクロールが発生しない',
  '文字間隔変更で情報が欠落しない',
  '色だけで情報を伝えていない',
  'リンクだけを読んでも目的が分かる',
  '読み上げ順が視覚的な順序と一致する',
  '動画に字幕がある',
  '音声に代替手段がある',
  '自動再生を停止できる',
  '動きやアニメーションを停止できる',
  'エラーメッセージが具体的',
  '入力エラー箇所へフォーカスできる',
  'タイムアウト前に警告がある',
  'ドラッグ操作に代替操作がある',
];
function text<K extends keyof HTMLElementTagNameMap>(tag: K, value: string, className?: string) {
  const el = document.createElement(tag);
  el.textContent = value;
  if (className) el.className = className;
  return el;
}
function setStatus(value: string) {
  $('status').textContent = value;
}
let busy = false;
/** 検査中にタブが切り替わったら、検査が終わってから切り替えます。 */
let pendingSwitch = false;
function setBusy(value: boolean) {
  busy = value;
  for (const id of [
    'audit',
    'validate',
    'validate-css',
    'validate-css-local',
    'baseline-check',
    'reset-results',
  ])
    $(id).toggleAttribute('disabled', value);
  document.body.setAttribute('aria-busy', String(value));
  if (!value) flushPendingSwitch();
}
/** AI総合検査の実行中にタブを切り替えたときの注意（1回の実行につき1回だけ表示します）。 */
let fullAuditNoticeShown = false;
async function noticeFullAuditRunning() {
  if (fullAuditNoticeShown) return;
  fullAuditNoticeShown = true;
  const stop = await confirmDialog(
    'AI総合検査の実行中は、ほかのタブを検査できません。\n検査は今のタブで続けており、完了すると表示中のタブに切り替わります。\n中止すると、すぐに表示中のタブへ切り替わります（AI総合検査は最初からやり直しになります）。',
    'AI総合検査を実行中です',
    '中止して切り替える',
    'このまま続ける',
  );
  // 中止すると実行の終了時に、保留していたタブの切り替えが行われます。
  if (stop && fullAudit.isRunning()) fullAudit.cancel();
}
/** 保留していたタブの切り替えを、検査とAI総合検査がどちらも終わっていれば行います。 */
function flushPendingSwitch() {
  if (!pendingSwitch || busy || fullAudit.isRunning()) return;
  pendingSwitch = false;
  // 検査の後処理（結果の表示・メッセージ）が終わってから切り替えます。
  setTimeout(() => void switchToActiveTab(), 0);
}
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
function showPageInfo(tab: chrome.tabs.Tab) {
  $('page-title').textContent = tab.title || '(タイトルなし)';
  $('page-url').textContent = tab.url || '';
  // URLは1行で省略表示するため、全体はtitleで確認できるようにします。
  $('page-url').title = tab.url || '';
}
async function activeTab() {
  const tab = fixedTarget
    ? await chrome.tabs.get(requestedTargetTabId).catch(() => undefined)
    : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!tab) throw new Error('現在のタブを取得できません。');
  tabId = tab.id;
  showPageInfo(tab);
  return tab;
}
async function send(message: object) {
  if (tabId === undefined) throw new Error('現在のタブを取得できません。');
  return chrome.tabs.sendMessage(tabId, message);
}
async function sendToInspector(message: object, missingMessage: string) {
  if (!page) {
    setStatus('先にページを検査してください。');
    return undefined;
  }
  try {
    return await send(message);
  } catch {
    page = null;
    setStatus(missingMessage);
    return undefined;
  }
}
async function ensurePagePermission(url: string | undefined) {
  if (!url) throw new Error('ページURLを取得できません。拡張機能アイコンから開き直してください。');
  const origin = permissionPattern(url);
  if (!origin) return;
  const permissions = { origins: [origin] };
  if (await chrome.permissions.contains(permissions)) return;
  const granted = await chrome.permissions.request(permissions);
  if (!granted) {
    throw new Error(
      `「${origin}」へのアクセスが許可されなかったため検査できません。もう一度検査し、Chromeの確認画面で許可してください。`,
    );
  }
}
async function ensureValidatorPermission(endpoint: string) {
  const origin = permissionPattern(endpoint);
  if (!origin) throw new Error('ValidatorエンドポイントのURLが正しくありません。');
  const permissions = { origins: [origin] };
  if (await chrome.permissions.contains(permissions)) return;
  const granted = await chrome.permissions.request(permissions);
  if (!granted) throw new Error(`Validator「${origin}」への通信が許可されませんでした。`);
}
async function runAudit() {
  const tab = await activeTab();
  const unsupported = unsupportedPageReason(tab.url);
  if (unsupported) throw new Error(unsupported);
  await ensurePagePermission(tab.url);
  setBusy(true);
  setStatus('検査中です…');
  try {
    try {
      // 注入済みなら再注入しない（リスナー重複とaxeの同時実行を防ぐ）
      const loaded = await send({ type: 'WAI_PING' }).catch(() => undefined);
      if (!loaded?.ok)
        await chrome.scripting.executeScript({
          target: { tabId: tabId! },
          files: ['src/inspector.js'],
        });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `ページを検査する権限がありません。対象ページを表示した状態で拡張機能アイコンをもう一度クリックしてください。file:// の場合は拡張機能の「ファイルのURLへのアクセスを許可する」も有効にしてください。詳細: ${detail}`,
      );
    }
    const response = (await send({ type: 'WAI_AUDIT' })) as {
      ok: boolean;
      data?: PageAudit;
      error?: string;
    };
    if (!response.ok || !response.data) throw new Error(response.error || '検査に失敗しました。');
    page = response.data;
    validator = [];
    aiPanel.reset();
    readingPanel.reset();
    manualAi.reset();
    fullAudit.reset(false);
    renderValidator();
    render();
    // 自動検査と重複するLighthouseの指摘を省くため、表示し直します。
    lighthousePanel.refresh();
    void refreshManualProgress();
    void syncDisplayState();
    aiPanel.autoTranslate();
    $('audit').textContent = '再検査';
    setStatus(
      `${visible(page.results).length}件の指摘候補を検出しました。自動検査だけではWCAG準拠を保証しません。${page.notices.join(' ')}`,
    );
  } finally {
    setBusy(false);
  }
}
/** axe-coreの指摘の英語原文（翻訳対象）。 */
function englishOf(result: AuditResult) {
  return result.category === 'accessibility'
    ? result.description.replace(/^英語原文: /, '')
    : undefined;
}
function englishTexts() {
  return [
    ...(page?.results ?? []).flatMap((result) =>
      result.category === 'accessibility' ? [englishOf(result) ?? '', result.help ?? ''] : [],
    ),
    ...validator.flatMap((run) => run.messages.map((message) => message.message)),
  ];
}
function descriptionNodes(result: AuditResult) {
  const nodes: HTMLElement[] = [text('p', result.description)];
  const translated = aiPanel.translated(englishOf(result));
  if (translated) nodes.push(text('p', `機械翻訳: ${translated}`, 'translation'));
  return nodes;
}
function copyButton(result: AuditResult) {
  const kind =
    result.category === 'css'
      ? 'CSS'
      : result.category === 'lighthouse' && !result.selector
        ? 'URL'
        : 'HTML';
  const copy = text('button', `${kind}をコピー`);
  copy.type = 'button';
  copy.addEventListener('click', () => {
    navigator.clipboard
      .writeText(result.html ?? '')
      .then(() => {
        copy.textContent = 'コピーしました';
        setStatus(`${kind}をクリップボードへコピーしました。`);
        setTimeout(() => (copy.textContent = `${kind}をコピー`), 2000);
      })
      .catch((error) => setStatus(`コピーできませんでした: ${errorText(error)}`));
  });
  return copy;
}
/** グループ内の1件分（対象要素ごと）の表示 */
function resultInstance(result: AuditResult, shared: boolean) {
  const li = document.createElement('li');
  if (!shared) {
    li.append(...descriptionNodes(result));
    if (result.fixExample) li.append(text('p', `改善案: ${result.fixExample}`, 'fix-example'));
  }
  if (result.selector) li.append(text('code', result.selector));
  if (result.html) li.append(text('pre', result.html));
  const actions = document.createElement('div');
  actions.className = 'actions';
  if (result.selector) {
    const show = text('button', '対象を表示');
    show.type = 'button';
    show.addEventListener('click', () => void showTarget(result.selector!, result.title));
    actions.append(show);
  }
  if (result.html) actions.append(copyButton(result));
  if (actions.childElementCount) li.append(actions);
  return li;
}
/** 同じルールの指摘を1つの折りたたみグループとして表示します。 */
function resultGroupView(group: ResultGroup): GroupView {
  const first = group.items[0];
  const shared = group.sharedDescription !== undefined;
  return {
    key: group.key,
    severity: group.severity,
    summary: [
      text('span', SEVERITY_LABELS[group.severity], 'badge'),
      text('span', group.title, 'group-title'),
      text('span', `${group.items.length}件`, 'group-count'),
    ],
    body: () => {
      const nodes: HTMLElement[] = [];
      const meta = [CATEGORY_LABELS[first.category]];
      if (first.wcag?.length) meta.push(`WCAG ${first.wcag.join(' / ')}`);
      nodes.push(text('p', meta.join(' ・ '), 'category'));
      if (shared) nodes.push(...descriptionNodes(first));
      const translatedHelp =
        first.category === 'accessibility' ? aiPanel.translated(first.help) : undefined;
      if (translatedHelp)
        nodes.push(text('p', `修正のヒント（機械翻訳）: ${translatedHelp}`, 'translation'));
      if (shared && first.fixExample)
        nodes.push(text('p', `改善案: ${first.fixExample}`, 'fix-example'));
      if (first.documentationUrl) {
        const link = text(
          'a',
          first.category === 'lighthouse' ? '解説（Lighthouse）' : '解説（英語・Deque University）',
        );
        link.href = first.documentationUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        nodes.push(link);
      }
      const instances = group.items
        .map((result) => resultInstance(result, shared))
        .filter((li) => li.childElementCount);
      if (instances.length) {
        const list = document.createElement('ol');
        list.className = 'instances';
        list.append(...instances);
        nodes.push(list);
      }
      const actions = document.createElement('div');
      actions.className = 'actions';
      const ignore = text('button', 'このルールを除外');
      ignore.type = 'button';
      ignore.addEventListener('click', () => void ignoreRule(first.ruleId, first.title));
      actions.append(ignore);
      nodes.push(actions);
      return nodes;
    },
  };
}
/** 指摘をルールごとの折りたたみグループで描画します。 */
function renderResults(container: HTMLElement, results: AuditResult[], empty?: string) {
  const groups = groupResults(results);
  renderGroupList(container, groups.map(resultGroupView), {
    caption: `${groups.length}ルール・${results.length}件`,
    empty,
  });
}
/** 除外ルールを変更して保存し、すべての結果表示に反映します。 */
async function updateIgnoredRules(next: Settings) {
  settings = next;
  await saveSettings(settings);
  render();
  aiPanel.refresh();
  readingPanel.refresh();
  lighthousePanel.refresh();
  renderIgnoredRules();
}
async function ignoreRule(ruleId: string, title: string) {
  await updateIgnoredRules(addIgnoredRule(settings, ruleId, title));
  setStatus(`「${title}」（${ruleId}）を除外しました。設定タブの「除外ルール」から戻せます。`);
}
function renderIgnoredRules() {
  const ids = settings?.ignoredRules ?? [];
  $('ignored-rules').replaceChildren(
    ...(ids.length
      ? ids.map((id) => {
          const li = document.createElement('li');
          const label = settings.ignoredRuleLabels[id];
          li.append(text('span', label ? `${label}（${id}）` : id));
          const remove = text('button', '除外を解除');
          remove.type = 'button';
          remove.setAttribute('aria-label', `${label || id}の除外を解除`);
          remove.addEventListener('click', () => {
            void updateIgnoredRules(removeIgnoredRule(settings, id)).then(() =>
              setStatus(`「${label || id}」の除外を解除しました。`),
            );
          });
          li.append(remove);
          return li;
        })
      : [text('li', '除外しているルールはありません。')]),
  );
}
async function showTarget(selector: string, title: string) {
  const response = (await sendToInspector(
    { type: 'WAI_HIGHLIGHT', selector, title },
    'ページが移動または再読み込みされました。もう一度「ページを検査」を実行してください。',
  )) as { ok?: boolean } | undefined;
  if (response && !response.ok)
    setStatus(
      '対象要素が見つかりません。iframe内・Shadow DOM内の要素か、ページが変化した可能性があります。',
    );
}
function filtered(
  results: AuditResult[],
  { severity, query, category }: { severity: string; query: string; category?: string },
) {
  const q = query.toLowerCase();
  return results.filter(
    (r) =>
      (!severity || r.severity === severity) &&
      (!category || r.category === category) &&
      (!q || `${r.title} ${r.description} ${r.ruleId} ${r.selector}`.toLowerCase().includes(q)),
  );
}
function structureItem(label: string, selector: string, indent = 0) {
  const li = document.createElement('li');
  li.style.marginInlineStart = `${indent}px`;
  const button = text('button', label, 'link-button');
  button.type = 'button';
  button.addEventListener('click', () => void showTarget(selector, label));
  li.append(button);
  return li;
}
function render() {
  if (!page) return;
  const allAxe = page.results.filter((r) => r.category === 'accessibility');
  const axe = visible(allAxe);
  const visibleAxe = filtered(axe, {
    severity: $<HTMLSelectElement>('severity').value,
    query: $<HTMLInputElement>('search').value,
  });
  $('summary').textContent =
    `指摘候補 ${axe.length}件（表示 ${visibleAxe.length}件${hiddenNote(allAxe)}） / 合格ルール ${page.passes}件`;
  renderResults($('results'), visibleAxe, '該当する指摘はありません。');
  const allCustom = page.results.filter((r) => r.category !== 'accessibility');
  const custom = visible(allCustom);
  const categorySelect = $<HTMLSelectElement>('structure-category');
  const selectedCategory = categorySelect.value;
  categorySelect.replaceChildren(
    new Option('すべて', ''),
    ...[...new Set(custom.map((r) => r.category))].map(
      (category) => new Option(CATEGORY_LABELS[category], category),
    ),
  );
  categorySelect.value = custom.some((r) => r.category === selectedCategory)
    ? selectedCategory
    : '';
  const visibleCustom = filtered(custom, {
    severity: $<HTMLSelectElement>('structure-severity').value,
    query: $<HTMLInputElement>('structure-search').value,
    category: categorySelect.value,
  });
  $('structure-summary').textContent =
    `独自ルールの指摘 ${custom.length}件（表示 ${visibleCustom.length}件${hiddenNote(allCustom)}）`;
  renderResults($('structure-results'), visibleCustom, '該当する指摘はありません。');
  $('headings').replaceChildren(
    ...page.headings.map((h) =>
      structureItem(`H${h.level} ${h.text}`, h.selector, (h.level - 1) * 14),
    ),
  );
  $('landmarks').replaceChildren(
    ...page.landmarks.map((l) => structureItem(`${l.role}: ${l.name || '(名前なし)'}`, l.selector)),
  );
  $('count-accessibility').textContent = String(axe.length);
  $('count-structure').textContent = String(custom.length);
  $('count-findings').textContent = String(axe.length + custom.length);
  renderReport();
}
const VALIDATOR_LABELS = { error: 'エラー', warning: '警告', info: '情報' } as const;
/** W3C検査の種別を、カードの色分け用の重大度に対応させます。 */
const VALIDATOR_TONE = { error: 'serious', warning: 'moderate', info: 'info' } as const;
/** W3C検査の結果の分類を示す小さなラベル */
function classChip(kind: MessageClass, label = CLASS_LABELS[kind]) {
  const chip = text('span', label, 'class-chip');
  chip.dataset.class = kind;
  return chip;
}
function renderValidator() {
  const target = $<HTMLSelectElement>('validator-target-filter').value;
  const type = $<HTMLSelectElement>('validator-type-filter').value;
  const classFilter = $<HTMLSelectElement>('validator-class-filter').value;
  const query = $<HTMLInputElement>('validator-search').value.toLowerCase();
  const all = validator.flatMap((run) =>
    run.messages.map((message) => ({
      run,
      message,
      kind: classifyMessage(run.target, message),
    })),
  );
  const matchesClass = (kind: MessageClass | undefined) =>
    !classFilter ||
    (classFilter === 'false-positive'
      ? kind === 'modern' || kind === 'vendor'
      : kind === classFilter);
  const visible = all.filter(
    ({ run, message, kind }) =>
      (!target || run.target === target) &&
      (!type || message.type === type) &&
      matchesClass(kind) &&
      (!query ||
        `${message.message} ${message.explanation ?? ''} ${message.extract ?? ''}`
          .toLowerCase()
          .includes(query)),
  );
  const errors = all.filter(({ message }) => message.type === 'error').length;
  const warnings = all.filter(({ message }) => message.type === 'warning').length;
  const information = all.filter(({ message }) => message.type === 'info').length;
  const a11y = all.filter(({ kind }) => kind === 'a11y').length;
  const falsePositive = all.filter(({ kind }) => kind === 'modern' || kind === 'vendor').length;
  $('validator-summary').textContent = validator.length
    ? `エラー ${errors}件 / 警告 ${warnings}件 / 情報 ${information}件（表示 ${visible.length}件）` +
      ` ・ アクセシビリティに影響しうる ${a11y}件 / 誤検出の可能性 ${falsePositive}件`
    : '';
  $('validator-filters').hidden = validator.length === 0;
  $('validator-hint').hidden = validator.length === 0;
  $('count-html').textContent = validator.length ? String(errors) : '';
  // 英語のメッセージが残っているときだけ翻訳ボタンを表示します（CSSは日本語で返ります）。
  $('validate-translate').hidden = !all.some(
    ({ message }) => /[A-Za-z]{2,}/.test(message.message) && !aiPanel.translated(message.message),
  );
  const groups = groupMessages(visible);
  renderGroupList(
    $('validator-results'),
    groups.map((group) => {
      const first = group.items[0].message;
      // 同じメッセージでも抜粋によって分類が変わる（CSSの新しい書き方など）ため、誤検出の可能性を優先します。
      const kinds = group.items.map((item) => item.kind);
      const kind =
        kinds.find((value) => value === 'modern' || value === 'vendor') ??
        kinds.find((value) => value === 'a11y') ??
        kinds.find(Boolean);
      return {
        key: group.key,
        severity: VALIDATOR_TONE[group.type],
        summary: [
          text('span', VALIDATOR_LABELS[group.type], 'badge'),
          // 翻訳済みなら見出しは日本語にし、原文は開いたときに表示します。
          text('span', aiPanel.translated(group.message) ?? group.message, 'group-title'),
          ...(kind ? [classChip(kind)] : []),
          text('span', `${group.items.length}件`, 'group-count'),
        ],
        body: () => {
          const nodes: HTMLElement[] = [];
          if (kind) nodes.push(text('p', CLASS_NOTES[kind], `class-note class-${kind}`));
          if (aiPanel.translated(group.message))
            nodes.push(text('p', `原文: ${group.message}`, 'translation'));
          if (first.explanation) nodes.push(text('p', `補足: ${first.explanation}`));
          const list = document.createElement('ol');
          list.className = 'instances';
          list.append(
            ...group.items.map(({ run, message }) => {
              const li = document.createElement('li');
              li.append(
                text('span', run.label, 'validator-target'),
                text('span', `${message.firstLine ?? '-'}行目:${message.firstColumn ?? '-'}文字目`),
              );
              if (message.extract) li.append(text('pre', message.extract));
              const source = run.source && cssTexts.get(run.source);
              if (run.source && source && message.firstLine)
                li.append(cssSourceView(run.source, source, message.firstLine));
              return li;
            }),
          );
          nodes.push(list);
          return nodes;
        },
      };
    }),
    {
      caption: `${groups.length}種類・${visible.length}件`,
      // 初期表示はエラーだけのため、該当なしのときは警告・情報の見方を案内します。
      empty: validator.length
        ? '該当する結果はありません。「結果種別」「分類」を変えると、警告・情報なども表示できます。'
        : undefined,
    },
  );
  if (page) renderReport();
}

const aiAvailable = () => aiEnabled();
const readingCollected = () => $('reading-list').childElementCount > 0;
/** 重大度で絞り込んで指摘タブを開きます。該当がaxe-coreになく独自ルールにだけあれば構造を開きます。 */
function showFindings(severity: string) {
  $<HTMLSelectElement>('severity').value = severity;
  $<HTMLSelectElement>('structure-severity').value = severity;
  render();
  const results = visible(page?.results ?? []).filter(
    (result) => !severity || result.severity === severity,
  );
  const axeHas = results.some((result) => result.category === 'accessibility');
  openPanel(axeHas || !results.length ? 'accessibility' : 'structure');
}
function overviewTile(key: keyof typeof SEVERITY_LABELS, count: number) {
  const li = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tile';
  button.dataset.severity = key;
  if (!count) button.dataset.zero = '';
  // 読み上げでは「重大 3」の順になるよう、ラベルを先に置いてCSSで数字を上に表示します。
  button.append(text('span', SEVERITY_LABELS[key]), text('strong', String(count)));
  button.addEventListener('click', () => showFindings(key));
  li.append(button);
  return li;
}
interface NextStep {
  message: string;
  tone?: 'critical' | 'done';
  label?: string;
  action?: () => void;
}
function nextSteps(results: AuditResult[]): NextStep[] {
  const steps: NextStep[] = [];
  const severe = results.filter(
    (result) => result.severity === 'critical' || result.severity === 'serious',
  ).length;
  if (severe)
    steps.push({
      message: `重大・深刻な指摘候補が${severe}件あります。優先して確認してください。`,
      tone: 'critical',
      label: '指摘を見る',
      action: () => showFindings(''),
    });
  const report = fullAudit.report();
  if (aiAvailable())
    steps.push(
      report
        ? {
            message: 'AI総合検査の結果が出ています。判定候補を人が確認してください。',
            label: '結果を見る',
            action: () => openPanel('ai'),
          }
        : {
            message: 'AI総合検査で、WCAGの達成基準ごとに判定候補と所見を整理します。',
            label: 'AI総合検査へ',
            action: () => {
              openPanel('ai');
              $('ai-full').focus();
            },
          },
    );
  if (!validator.length)
    steps.push({
      message: 'W3C HTML・CSS検査で文法を確認します（W3Cへ送信します）。',
      label: 'HTML・CSS検査へ',
      action: () => openPanel('html'),
    });
  if (!readingCollected())
    steps.push({
      message: '読み上げ確認で、読み上げの順序と内容を確認します。',
      label: '読み上げへ',
      action: () => openPanel('reading'),
    });
  const remaining = manualItems.length - manualDone;
  if (remaining)
    steps.push({
      message: `手動確認のチェックリストが残り${remaining}項目あります。`,
      label: '手動確認へ',
      action: () => openPanel('manual'),
    });
  if (!steps.length)
    steps.push({
      message: 'すべての確認が済みました。レポートを出力して記録してください。',
      tone: 'done',
    });
  return steps;
}
function renderOverview() {
  document
    .querySelectorAll<HTMLElement>('[data-needs-ai]')
    .forEach((el) => (el.hidden = !aiAvailable()));
  $('overview-empty').hidden = !!page;
  $('overview-body').hidden = !page;
  if (!page) return;
  const results = visible(page.results);
  $('overview-meta').textContent =
    `${new Date(page.checkedAt).toLocaleString()} に検査 / axe-core ${page.axeVersion}`;
  $('overview-severity').replaceChildren(
    ...(['critical', 'serious', 'moderate', 'minor', 'review'] as const).map((key) =>
      overviewTile(key, results.filter((result) => result.severity === key).length),
    ),
  );
  $('overview-next').replaceChildren(
    ...nextSteps(results).map((step) => {
      const li = document.createElement('li');
      if (step.tone) li.dataset.tone = step.tone;
      li.append(text('p', step.message));
      if (step.label && step.action) {
        const button = text('button', step.label);
        button.type = 'button';
        button.addEventListener('click', step.action);
        li.append(button);
      }
      return li;
    }),
  );
  const messages = validator.flatMap((run) => run.messages);
  const report = fullAudit.report();
  const failed =
    report?.detected.filter((summary) => summary.verdict === '不適合の可能性').length ?? 0;
  $('overview-sources').replaceChildren(
    ...[
      [
        '自動検査（axe-core）',
        `${results.filter((result) => result.category === 'accessibility').length}件（合格ルール ${page.passes}件）`,
      ],
      ['独自ルール', `${results.filter((result) => result.category !== 'accessibility').length}件`],
      [
        'W3C HTML・CSS',
        validator.length
          ? `エラー ${messages.filter((m) => m.type === 'error').length}件・警告 ${messages.filter((m) => m.type === 'warning').length}件（アクセシビリティに影響しうる ${validator.flatMap((run) => run.messages.filter((m) => classifyMessage(run.target, m) === 'a11y')).length}件）`
          : '未実行',
      ],
      ['AI確認', aiAvailable() ? `${visible(aiPanel.results()).length}件` : '利用できません'],
      [
        '読み上げ確認',
        readingCollected() ? `${visible(readingPanel.results()).length}件` : '未実行',
      ],
      ['手動確認', `${manualDone}/${manualItems.length}項目 確認済み`],
      [
        'Lighthouse',
        lighthousePanel.summary()
          ? lighthousePanel
              .summary()!
              .categories.map((category) => `${category.title} ${category.score ?? '–'}`)
              .join('・')
          : '未実行',
      ],
      [
        'AI総合検査',
        report
          ? `不適合の可能性 ${failed}基準・要確認 ${report.detected.length - failed}基準`
          : aiAvailable()
            ? '未実行'
            : '利用できません',
      ],
      ['除外ルール', `${settings?.ignoredRules.length ?? 0}件`],
    ].flatMap(([key, value]) => [text('dt', key), text('dd', value)]),
  );
}
function renderReport() {
  renderOverview();
  if (!page) return;
  const counts = Object.keys(SEVERITY_LABELS).map(
    (key) =>
      [
        SEVERITY_LABELS[key as keyof typeof SEVERITY_LABELS],
        visible(page!.results).filter((result) => result.severity === key).length,
      ] as const,
  );
  const validatorMessages = validator.flatMap((run) => run.messages);
  $('report-summary').replaceChildren(
    ...[
      ['URL', page.url],
      ['ページタイトル', page.title],
      ['検査日時', new Date(page.checkedAt).toLocaleString()],
      ['axe-core', page.axeVersion],
      ...counts,
      ['W3Cエラー', validatorMessages.filter((message) => message.type === 'error').length],
      ['W3C警告', validatorMessages.filter((message) => message.type === 'warning').length],
      ['AI確認の指摘候補', visible(aiPanel.results()).length],
      ['読み上げ確認の指摘候補', visible(readingPanel.results()).length],
      ['除外ルール', settings?.ignoredRules.length ?? 0],
    ].flatMap(([key, value]) => [text('dt', String(key)), text('dd', String(value))]),
  );
}

function confirmDialog(
  message: string,
  title = 'W3C Validatorへ送信しますか？',
  okLabel = '送信する',
  cancelLabel = 'キャンセル',
): Promise<boolean> {
  // Side Panelではwindow.confirm()が使えない場合があるため、dialog要素で確認します。
  const dialog = $<HTMLDialogElement>('confirm-dialog');
  // ほかの確認を表示中なら、重ねて開かずに「キャンセル」として扱います。
  if (dialog.open) return Promise.resolve(false);
  $('confirm-title').textContent = title;
  $('confirm-ok').textContent = okLabel;
  $('confirm-cancel').textContent = cancelLabel;
  $('confirm-message').textContent = message;
  dialog.returnValue = '';
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
    dialog.showModal();
  });
}
async function runValidator() {
  if (!page) return setStatus('先にページを検査してください。');
  await ensureValidatorPermission(settings.validatorEndpoint);
  const sources: { target: ValidatorTarget; label: string; html: string }[] = [];
  if (settings.validatorMode === 'dom' || settings.validatorMode === 'both') {
    sources.push({ target: 'dom', label: '現在のDOM', html: page.html });
  }
  if (settings.validatorMode === 'source' || settings.validatorMode === 'both') {
    try {
      const response = await fetch(page.url, { credentials: 'include' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      sources.push({ target: 'source', label: '配信HTML', html: await response.text() });
    } catch (error) {
      throw new Error(
        `配信HTMLを取得できません。サイトアクセス許可、CORS、認証状態を確認してください: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  const prepared = sources.map((source) => ({
    ...source,
    ...sanitizeHtml(source.html, settings.sanitization),
  }));
  $('sanitize-preview').hidden = false;
  $('sanitize-summary').textContent = prepared
    .map(
      (item) =>
        `${item.label}: ${item.html.length.toLocaleString()}文字、削除 ${item.removed.toLocaleString()}件`,
    )
    .join(' / ');
  $('sanitize-html').textContent = prepared
    .map((item) => `===== ${item.label} =====\n${item.html.slice(0, 5000)}`)
    .join('\n\n');
  if (
    settings.confirmBeforeSend &&
    !(await confirmDialog(
      `${prepared.map((item) => `${item.label} ${item.html.length.toLocaleString()}文字`).join(' / ')}を${new URL(settings.validatorEndpoint).host}へ個別に送信します。\n削除した項目: ${prepared.reduce((sum, item) => sum + item.removed, 0)}件\n機密情報を含むページでは送信しないでください。`,
    ))
  ) {
    setStatus('W3C検査を中止しました。');
    return;
  }
  setBusy(true);
  setStatus('HTMLを検査中です…');
  try {
    // CSS検査の結果は残し、HTMLの結果だけを入れ替えます。
    validator = validator.filter((run) => run.target === 'css');
    for (const item of prepared) {
      const response = await validateHtml(settings.validatorEndpoint, item.html);
      const messages = [
        ...new Map(
          response.messages.map((message) => [
            `${message.type}|${message.firstLine}|${message.firstColumn}|${message.message}|${message.extract}`,
            message,
          ]),
        ).values(),
      ];
      validator.push({
        target: item.target,
        label: item.label,
        characters: item.html.length,
        removed: item.removed,
        messages,
      });
    }
    $<HTMLSelectElement>('validator-target-filter').value = '';
    renderValidator();
    setStatus(`W3C検査が完了しました。${prepared.length}種類のHTMLを個別に検査しました。`);
    aiPanel.autoTranslate();
  } finally {
    setBusy(false);
  }
}
/** 1MBを超えるCSSは送信しません（Validatorの負荷と応答時間のため）。 */
const CSS_SIZE_LIMIT = 1_000_000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/**
 * 検査対象のCSS（外部CSSとstyle要素）を集めます。
 * extraOriginsは、取得先の権限と一緒に求める送信先の権限です（W3C CSS検査など）。
 */
async function collectCssSources(extraOrigins: string[] = []) {
  if (!page) {
    setStatus('先にページを検査してください。');
    return undefined;
  }
  const hrefs = page.stylesheets;
  // ユーザー操作の直後に権限を確認します（他の非同期処理の後だと確認画面を出せません）。
  const origins = [
    ...new Set(hrefs.map(permissionPattern).filter((origin): origin is string => !!origin)),
  ];
  if (origins.length || extraOrigins.length)
    await chrome.permissions.request({ origins: [...extraOrigins, ...origins] }).catch(() => false);
  const inline = (await sendToInspector(
    { type: 'WAI_COLLECT_CSS' },
    'ページが更新されました。もう一度検査してください。',
  )) as { ok: boolean; data?: { label: string; text: string }[] } | undefined;
  if (!inline?.ok) return undefined;
  setBusy(true);
  setStatus('CSSを取得中です…');
  const sources: { label: string; text: string }[] = [];
  const skipped: string[] = [];
  try {
    for (const href of hrefs) {
      const label = stylesheetLabel(href);
      try {
        const response = await fetch(href, { credentials: 'include' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        sources.push({ label, text: await response.text() });
      } catch (error) {
        skipped.push(`${label}（取得できません: ${errorText(error)}）`);
      }
    }
  } finally {
    setBusy(false);
  }
  sources.push(...(inline.data ?? []));
  // minifyされたCSSは、行番号から場所を探せるよう整形してから検査します。
  let formatted = 0;
  for (const source of sources) {
    if (!isMinifiedCss(source.text)) continue;
    source.text = formatCss(source.text);
    source.label = `${source.label}（整形済み）`;
    formatted += 1;
  }
  for (const source of sources) cssTexts.set(source.label, source.text);
  return { sources, skipped, formatted };
}
const formattedNote = (count: number) =>
  count ? `minifyされたCSS ${count}件は整形してから検査しました（行番号は整形後のものです）。` : '';
/** CSSの該当行の前後を表示し、整形したCSS全体を開けるようにします。 */
function cssSourceView(label: string, source: string, line: number) {
  const details = document.createElement('details');
  details.className = 'css-context';
  details.append(text('summary', `CSSの${line}行目の前後を見る`));
  details.addEventListener(
    'toggle',
    () => {
      const open = document.createElement('button');
      open.type = 'button';
      open.textContent = 'CSS全体を新しいタブで開く';
      open.addEventListener('click', () => {
        const url = URL.createObjectURL(new Blob([source], { type: 'text/plain;charset=utf-8' }));
        void chrome.tabs.create({ url });
        // 開いたタブが読み込むまで待ってから解放します。
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      });
      details.append(text('pre', cssContext(source, line)), open);
      open.setAttribute('aria-label', `${label}の全体を新しいタブで開く`);
    },
    { once: true },
  );
  return details;
}
async function runCssValidator() {
  const collected = await collectCssSources([CSS_VALIDATOR_ORIGIN]);
  if (!collected) return;
  const { sources, skipped, formatted } = collected;
  const sendable = sources.filter((source) => {
    if (source.text.length <= CSS_SIZE_LIMIT) return true;
    skipped.push(`${source.label}（${source.text.length.toLocaleString()}文字のため送信しません）`);
    return false;
  });
  if (!sendable.length)
    return setStatus(
      `検査できるCSSがありません。${skipped.length ? `対象外: ${skipped.join('、')}` : ''}`,
    );
  const total = sendable.reduce((sum, source) => sum + source.text.length, 0);
  const names = sendable.map((source) => source.label);
  if (
    settings.confirmBeforeSend &&
    !(await confirmDialog(
      `CSS ${sendable.length}件（合計${total.toLocaleString()}文字）をjigsaw.w3.orgへ1件ずつ送信します。\n${names.slice(0, 10).join('、')}${names.length > 10 ? ` ほか${names.length - 10}件` : ''}\n公開前のデザインなど、外部に送れない内容を含む場合は送信しないでください。`,
    ))
  ) {
    setStatus('W3C CSS検査を中止しました。');
    return;
  }
  setBusy(true);
  try {
    const runs: ValidatorRun[] = [];
    for (const [index, source] of sendable.entries()) {
      setStatus(`CSSを検査中です…（${index + 1}/${sendable.length}）`);
      // Validatorの利用ルールに従い、連続送信の間隔をあけます。
      if (index > 0) await wait(CSS_VALIDATOR_INTERVAL);
      try {
        const response = await validateCss(source.text);
        runs.push({
          target: 'css',
          engine: 'w3c',
          label: `CSS: ${source.label}`,
          source: source.label,
          characters: source.text.length,
          removed: 0,
          messages: response.messages,
        });
      } catch (error) {
        skipped.push(`${source.label}（検査に失敗: ${errorText(error)}）`);
      }
    }
    // ローカルCSS検査の結果は残し、W3C CSS検査の結果だけを入れ替えます。
    validator = [
      ...validator.filter((run) => run.target !== 'css' || run.engine === 'local'),
      ...runs,
    ];
    $<HTMLSelectElement>('validator-target-filter').value = 'css';
    renderValidator();
    setStatus(
      `W3C CSS検査が完了しました。${runs.length}件のCSSを検査しました。${formattedNote(formatted)}${skipped.length ? `対象外: ${skipped.join('、')}` : ''}`,
    );
    aiPanel.autoTranslate();
  } finally {
    setBusy(false);
  }
}
/** CSSを拡張機能の中で検査します（外部へは送信しません）。 */
async function runLocalCssValidator() {
  const collected = await collectCssSources();
  if (!collected) return;
  const { sources, skipped, formatted } = collected;
  if (!sources.length)
    return setStatus(
      `検査できるCSSがありません。${skipped.length ? `対象外: ${skipped.join('、')}` : ''}`,
    );
  setBusy(true);
  setStatus('CSSをローカルで検査しています…');
  try {
    // css-treeは大きいため、使うときだけ読み込みます。
    const { validateCssLocally } = await import('../validator/local-css');
    const runs: ValidatorRun[] = sources.map((source) => ({
      target: 'css',
      engine: 'local',
      label: `CSS（ローカル）: ${source.label}`,
      source: source.label,
      characters: source.text.length,
      removed: 0,
      messages: validateCssLocally(source.text),
    }));
    validator = [
      ...validator.filter((run) => !(run.target === 'css' && run.engine === 'local')),
      ...runs,
    ];
    $<HTMLSelectElement>('validator-target-filter').value = 'css';
    renderValidator();
    const count = runs.reduce((sum, run) => sum + run.messages.length, 0);
    setStatus(
      `CSS ${runs.length}件をローカルで検査し、${count}件の指摘がありました（このブラウザが受け付ける書き方は除いています）。${formattedNote(formatted)}${skipped.length ? `対象外: ${skipped.join('、')}` : ''}`,
    );
  } catch (error) {
    setStatus(`ローカルCSS検査に失敗しました: ${errorText(error)}`);
  } finally {
    setBusy(false);
  }
}

// ---- Baseline（HTML・CSS） ----
type BaselineModule = typeof import('../baseline/usage');
type BaselineUsages = Awaited<ReturnType<BaselineModule['resolveUsages']>>;
let baselineUsages: BaselineUsages | null = null;
let baselineModule: BaselineModule | null = null;
let baselineData: import('../baseline/build').BaselineData | null = null;
function baselineTarget(): import('../baseline/usage').BaselineTarget {
  const mode = settings?.baselineMode ?? 'high';
  if (mode === 'date')
    return { mode, month: settings.baselineMonth || new Date().toISOString().slice(0, 7) };
  return { mode };
}
const BASELINE_TONE: Record<0 | 1 | 2, string> = { 0: 'serious', 1: 'review', 2: 'info' };
function renderBaseline() {
  const section = $('baseline');
  section.hidden = !baselineUsages;
  if (!baselineUsages || !baselineModule || !baselineData) return;
  const { summarizeBaseline, LEVEL_LABELS } = baselineModule;
  const target = baselineTarget();
  const kind = $<HTMLSelectElement>('baseline-kind').value;
  const all = summarizeBaseline(baselineUsages, baselineData, target).filter(
    (summary) => !kind || summary.kind === kind,
  );
  const onlyFailing = $<HTMLSelectElement>('baseline-show').value === 'fail';
  const shown = onlyFailing ? all.filter((summary) => !summary.meets) : all;
  const failing = all.filter((summary) => !summary.meets).length;
  const counts = ([2, 1, 0] as const).map(
    (level) =>
      `${LEVEL_LABELS[level]} ${all.filter((summary) => summary.level === level).length}件`,
  );
  const targetLabel =
    target.mode === 'date'
      ? `${target.month.replace('-', '年')}月の時点で対応済み`
      : LEVEL_LABELS[target.mode === 'high' ? 2 : 1];
  $('baseline-summary').textContent =
    `使用している機能 ${all.length}件（${counts.join(' / ')}）。基準「${targetLabel}」を満たさないもの ${failing}件`;
  const date = (value: string) =>
    value
      ? value.replace(/^≤/, '').slice(0, 7).replace('-', '年') +
        '月' +
        (value.startsWith('≤') ? '以前' : '')
      : '';
  renderGroupList(
    $('baseline-results'),
    shown.map((summary) => ({
      key: summary.key,
      severity: summary.meets ? 'info' : BASELINE_TONE[summary.level],
      summary: [
        text('span', LEVEL_LABELS[summary.level], 'badge'),
        text('span', `${summary.usages[0].label}（${summary.feature}）`, 'group-title'),
        ...(summary.meets ? [] : [classChip('a11y', '基準外')]),
        text('span', `${summary.total}箇所`, 'group-count'),
      ],
      body: () => {
        const nodes: HTMLElement[] = [
          text(
            'p',
            [
              summary.low
                ? `新しく利用可能: ${date(summary.low)}`
                : 'まだすべての主要ブラウザでは使えません',
              summary.high ? `広く利用可能: ${date(summary.high)}` : '',
            ]
              .filter(Boolean)
              .join(' / '),
          ),
          text('p', `データのキー: ${summary.key}`, 'hint'),
        ];
        const link = text('a', 'Web Platform Statusで詳しく見る');
        link.href = `https://webstatus.dev/features/${encodeURIComponent(summary.featureId)}`;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        nodes.push(link);
        const list = document.createElement('ol');
        list.className = 'instances';
        list.append(
          ...summary.usages.slice(0, 20).map((usage) => {
            const li = text(
              'li',
              `${usage.source}${usage.line ? ` ${usage.line}行目` : ''}: ${usage.label}${usage.count && usage.count > 1 ? `（${usage.count}箇所）` : ''}`,
            );
            const source = cssTexts.get(usage.source);
            if (source && usage.line) li.append(cssSourceView(usage.source, source, usage.line));
            if (usage.selector) {
              const show = document.createElement('button');
              show.type = 'button';
              show.className = 'link-button';
              show.textContent = 'ページで表示';
              show.setAttribute('aria-label', `${usage.label}の最初の要素をページで表示`);
              const selector = usage.selector;
              show.addEventListener('click', () => void showTarget(selector, usage.label));
              li.append(' ', show);
            }
            return li;
          }),
        );
        if (summary.usages.length > 20)
          list.append(text('li', `ほか${summary.usages.length - 20}件`));
        nodes.push(list);
        return nodes;
      },
    })),
    {
      caption: `${shown.length}機能`,
      empty: onlyFailing
        ? '基準を満たさない機能はありません。「表示」を「すべて」にすると、使っている機能をすべて確認できます。'
        : '確認できる機能はありませんでした。',
    },
  );
}
/** ページのHTML（現在のDOM）とCSSで使っている機能のBaselineを確認します。 */
async function runBaselineCheck() {
  const collected = await collectCssSources();
  if (!collected) return;
  const { sources, skipped, formatted } = collected;
  const html = (await sendToInspector(
    { type: 'WAI_COLLECT_HTML_USAGE' },
    'ページが更新されました。もう一度検査してください。',
  )) as { ok: boolean; data?: import('../content/html-usage').HtmlUsage[] } | undefined;
  if (!html?.ok) return;
  setBusy(true);
  setStatus('HTMLとCSSで使っている機能のBaselineを確認しています…');
  try {
    // css-treeとBaselineのデータは大きいため、使うときだけ読み込みます。
    const [module, data] = await Promise.all([
      import('../baseline/usage'),
      import('virtual:baseline').then((loaded) => loaded.default),
    ]);
    baselineModule = module;
    baselineData = data;
    baselineUsages = module.resolveUsages(
      [
        ...module.htmlCandidates(html.data ?? []),
        ...sources.flatMap((source) => module.collectCssCandidates(source.text, source.label)),
      ],
      data,
    );
    renderBaseline();
    $('baseline').scrollIntoView({ block: 'start' });
    setStatus(
      `HTML（現在のDOM）とCSS ${sources.length}件で使っている機能のBaselineを確認しました。${formattedNote(formatted)}${skipped.length ? `対象外: ${skipped.join('、')}` : ''}`,
    );
  } catch (error) {
    setStatus(`Baselineを確認できませんでした: ${errorText(error)}`);
  } finally {
    setBusy(false);
  }
}
function setupBaselineSettings() {
  const mode = $<HTMLSelectElement>('baseline-mode');
  const month = $<HTMLInputElement>('baseline-month');
  mode.value = settings.baselineMode;
  month.value = settings.baselineMonth || new Date().toISOString().slice(0, 7);
  $('baseline-month-field').hidden = mode.value !== 'date';
  const save = () => {
    settings = {
      ...settings,
      baselineMode: mode.value as Settings['baselineMode'],
      baselineMonth: month.value,
    };
    $('baseline-month-field').hidden = mode.value !== 'date';
    void saveSettings(settings);
    renderBaseline();
  };
  mode.addEventListener('change', save);
  month.addEventListener('change', save);
  $('baseline-show').addEventListener('change', renderBaseline);
  $('baseline-kind').addEventListener('change', renderBaseline);
}
type ManualState = Record<string, { status: string; memo: string }>;
const manualKey = () => `manual:${page?.url || $('page-url').textContent}`;
async function loadManualState(key: string) {
  return ((await chrome.storage.local.get(key))[key] as ManualState | undefined) ?? {};
}
function setManualProgress(state: ManualState) {
  const statuses = manualItems.map((_, index) => state[index]?.status ?? '未確認');
  manualDone = statuses.filter((status) => status !== '未確認').length;
  const failed = statuses.filter((status) => status === '不合格').length;
  $('manual-progress').textContent =
    `確認済み ${manualDone}/${manualItems.length}項目${failed ? `（不合格 ${failed}項目）` : ''}`;
  $('count-manual').textContent = manualDone ? `${manualDone}/${manualItems.length}` : '';
  renderOverview();
}
async function refreshManualProgress() {
  setManualProgress(await loadManualState(manualKey()));
}
async function renderManual() {
  const key = manualKey();
  const stored = await loadManualState(key);
  // 全項目で同じオブジェクトを更新し、別項目の変更を上書きしないようにします。
  const state: ManualState = { ...stored };
  setManualProgress(state);
  const nodes = manualItems.map((item, index) => {
    const wrap = document.createElement('fieldset');
    wrap.append(text('legend', item));
    const select = document.createElement('select');
    for (const value of ['未確認', '合格', '不合格', '対象外']) {
      const option = text('option', value);
      option.value = value;
      select.append(option);
    }
    select.value = stored?.[index]?.status || '未確認';
    select.setAttribute('aria-label', `${item}の確認結果`);
    const memo = document.createElement('input');
    memo.placeholder = 'メモ';
    memo.setAttribute('aria-label', `${item}のメモ`);
    memo.value = stored?.[index]?.memo || '';
    wrap.dataset.status = select.value;
    const save = () => {
      state[index] = { status: select.value, memo: memo.value };
      wrap.dataset.status = select.value;
      void chrome.storage.local.set({ [key]: state });
      setManualProgress(state);
    };
    select.addEventListener('change', save);
    memo.addEventListener('change', save);
    wrap.append(select, memo);
    return wrap;
  });
  $('manual-list').replaceChildren(...nodes);
}
function renderManualAutomation(results: ManualAutomationResult[]) {
  manualAutomation = results;
  $('manual-automation-results').replaceChildren(
    ...results.map((result) => {
      const article = document.createElement('article');
      article.className = 'manual-result';
      article.dataset.status = result.status;
      article.append(
        text(
          'h4',
          `${result.status === 'pass' ? '自動確認済み' : result.status === 'review' ? '要確認' : '情報'}: ${result.title}`,
        ),
        text('p', result.evidence),
      );
      if (result.selector) {
        const button = text('button', '対象を表示');
        button.type = 'button';
        button.addEventListener('click', () => void showTarget(result.selector!, result.title));
        article.append(button);
      }
      return article;
    }),
  );
}
/** ページの表示を変えて確認する機能（オン・オフで切り替え、オンの間は変更したままにします） */
const DISPLAY_CHECKS = {
  spacing: { button: 'text-spacing-test', type: 'WAI_TEXT_SPACING', label: '文字間隔の変更' },
  resize: { button: 'text-resize-test', type: 'WAI_TEXT_RESIZE', label: '文字サイズ200%' },
  zoom: { button: 'zoom-test', type: 'WAI_ZOOM_CHECK', label: '拡大200%' },
} as const;
type DisplayCheck = keyof typeof DISPLAY_CHECKS;
const displayOn: Record<DisplayCheck, boolean> = { spacing: false, resize: false, zoom: false };
/** ブラウザの拡大の倍率 */
const ZOOM_FACTOR = 2;
/** 拡大中のタブと、拡大前の倍率（元に戻すため） */
const zoomedTabs = new Map<number, number>();
/** タブを拡大（ブラウザのズーム）して検出するか、元の倍率に戻します。 */
async function setPageZoom(on: boolean): Promise<ManualAutomationResult[]> {
  if (tabId === undefined) throw new Error('現在のタブを取得できません。');
  const id = tabId;
  if (!on) {
    // 拡大前の倍率に戻し、サイトごとの倍率の扱い（既定）に戻します。
    await chrome.tabs.setZoom(id, zoomedTabs.get(id) ?? 0);
    await chrome.tabs.setZoomSettings(id, { scope: 'per-origin' }).catch(() => undefined);
    zoomedTabs.delete(id);
    return [];
  }
  await send({ type: 'WAI_ZOOM_BASELINE' });
  const previous = await chrome.tabs.getZoom(id);
  // このタブだけを拡大します（同じサイトのほかのタブや、保存済みの倍率は変えません）。
  await chrome.tabs.setZoomSettings(id, { mode: 'automatic', scope: 'per-tab' });
  await chrome.tabs.setZoom(id, ZOOM_FACTOR);
  zoomedTabs.set(id, previous);
  const response = (await send({ type: 'WAI_ZOOM_CHECK', zoom: ZOOM_FACTOR })) as
    { ok?: boolean; data?: ManualAutomationResult[]; error?: string } | undefined;
  if (!response?.ok) throw new Error(response?.error ?? '拡大後の確認に失敗しました。');
  return response.data ?? [];
}
function setDisplayOn(kind: DisplayCheck, on: boolean) {
  const { button, label } = DISPLAY_CHECKS[kind];
  displayOn[kind] = on;
  const el = $(button);
  el.textContent = on ? `${label}を解除` : label;
  el.classList.toggle('active', on);
}
async function toggleDisplay(kind: DisplayCheck) {
  const { type, label } = DISPLAY_CHECKS[kind];
  const on = !displayOn[kind];
  if (kind === 'zoom') {
    if (!page) return setStatus('先にページを検査してください。');
    try {
      const results = await setPageZoom(on);
      setDisplayOn(kind, on);
      if (!on) {
        $('manual-assistant-status').textContent = `${label}を元の倍率に戻しました。`;
        return;
      }
      renderManualAutomation(results);
      $('manual-assistant-status').textContent =
        `ページを${label}にしました。崩れ・重なり・読めない部分がないか確認し、終わったら「${label}を解除」を押してください。`;
    } catch (error) {
      $('manual-assistant-status').textContent = `確認に失敗しました: ${errorText(error)}`;
    }
    return;
  }
  const response = (await sendToInspector(
    { type, on },
    'ページが更新されました。もう一度「ページを検査」を実行してください。',
  )) as { ok?: boolean; data?: ManualAutomationResult[]; error?: string } | undefined;
  if (!response) return;
  if (!response.ok) {
    $('manual-assistant-status').textContent =
      `確認に失敗しました: ${response.error ?? '不明なエラー'}`;
    return;
  }
  setDisplayOn(kind, on);
  if (!on) {
    $('manual-assistant-status').textContent = `${label}を元に戻しました。`;
    return;
  }
  renderManualAutomation(response.data ?? []);
  $('manual-assistant-status').textContent =
    `${label}を適用しました。ページで崩れや重なりを確認し、終わったら「${label}を解除」を押してください。`;
}
/** ボタンの表示を、ページ側の実際の状態（適用中かどうか）に合わせます。 */
async function syncDisplayState() {
  const response = page
    ? ((await send({ type: 'WAI_DISPLAY_STATE' }).catch(() => undefined)) as
        { ok?: boolean; data?: Record<DisplayCheck, boolean> } | undefined)
    : undefined;
  for (const kind of Object.keys(DISPLAY_CHECKS) as DisplayCheck[])
    setDisplayOn(
      kind,
      kind === 'zoom'
        ? tabId !== undefined && zoomedTabs.has(tabId)
        : !!response?.data?.[kind as 'spacing' | 'resize'],
    );
}
async function runManualAssistant(type: 'WAI_MANUAL_AUTO') {
  const response = (await sendToInspector(
    { type },
    'ページが更新されました。もう一度「ページを検査」を実行してください。',
  )) as { ok?: boolean; data?: ManualAutomationResult[]; error?: string } | undefined;
  if (response && !response.ok) {
    $('manual-assistant-status').textContent =
      `確認に失敗しました: ${response.error ?? '不明なエラー'}`;
    return;
  }
  if (response?.ok && response.data) {
    renderManualAutomation(response.data);
    $('manual-assistant-status').textContent =
      `${response.data.length}項目を確認しました。要確認項目は対象を表示して手動で判断してください。`;
  }
}
function setFocusRecording(value: boolean) {
  focusRecording = value;
  $('focus-start').toggleAttribute('disabled', value);
  $('focus-stop').toggleAttribute('disabled', !value);
}
async function startFocusAssistant() {
  const response = await sendToInspector(
    { type: 'WAI_FOCUS_START' },
    'ページが更新されました。もう一度検査してください。',
  );
  if (!response) return;
  setFocusRecording(true);
  $('manual-assistant-status').textContent =
    '記録中です。対象ページへ移動し、Tabキーで操作してください。終了後に「記録を終了して表示」を押します。';
}
async function stopFocusAssistant() {
  const response = (await sendToInspector(
    { type: 'WAI_FOCUS_STOP' },
    'ページが更新されました。もう一度検査してください。',
  )) as { ok?: boolean; data?: FocusRecord[] } | undefined;
  setFocusRecording(false);
  if (!response?.ok || !response.data) return;
  const results: ManualAutomationResult[] = response.data.map((record, index) => ({
    id: `focus-${index}`,
    title: `${index + 1}. ${record.name}`,
    status: record.visible ? 'info' : 'review',
    evidence: `${record.visible ? '画面内' : '画面外の可能性'} / ${record.indicator}`,
    selector: record.selector,
  }));
  renderManualAutomation(results);
  $('manual-assistant-status').textContent =
    `${results.length}回のフォーカス移動を記録しました。順序とフォーカス表示を確認してください。`;
}
/** 同じタブリストに属するタブ（画面のタブと、指摘・確認作業内のサブタブを別々に扱います） */
const siblingTabs = (button: HTMLButtonElement) =>
  Array.from(
    button
      .closest('[role="tablist"]')!
      .querySelectorAll<HTMLButtonElement>(':scope > [role="tab"]'),
  );
/** 要素自身と祖先のどれも非表示でなければtrue。 */
const isShown = (el: HTMLElement) => !el.closest('[hidden]');
function selectTab(button: HTMLButtonElement, focus = false) {
  for (const tab of siblingTabs(button)) {
    const selected = tab === button;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(tab.getAttribute('aria-controls')!).hidden = !selected;
  }
  if (focus) button.focus();
  if (isShown($('manual'))) void renderManual();
  if (isShown($('overview'))) renderOverview();
}
/** パネルを開きます。サブタブ内のパネルなら、親のタブも選びます。 */
function openPanel(id: string) {
  const chain: HTMLButtonElement[] = [];
  for (
    let panel: HTMLElement | null = $(id);
    panel;
    panel = panel.parentElement?.closest<HTMLElement>('[role="tabpanel"]') ?? null
  ) {
    const tab = document.querySelector<HTMLButtonElement>(
      `[role="tab"][aria-controls="${panel.id}"]`,
    );
    if (tab) chain.unshift(tab);
  }
  chain.forEach((tab) => selectTab(tab));
  window.scrollTo({ top: 0 });
}
function setupTabs() {
  const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  tabs.forEach((button) => {
    button.addEventListener('click', () => selectTab(button));
    // WAI-ARIA Authoring Practicesのタブパターン（自動アクティベーション）に合わせたキー操作
    button.addEventListener('keydown', (event) => {
      // 非表示のタブ（組み込みAIのないブラウザの「AI」など）は移動対象から外します。
      const visible = siblingTabs(button).filter((tab) => !tab.hidden);
      const index = visible.indexOf(button);
      const next =
        event.key === 'ArrowRight'
          ? visible[(index + 1) % visible.length]
          : event.key === 'ArrowLeft'
            ? visible[(index - 1 + visible.length) % visible.length]
            : event.key === 'Home'
              ? visible[0]
              : event.key === 'End'
                ? visible[visible.length - 1]
                : undefined;
      if (!next) return;
      event.preventDefault();
      selectTab(next, true);
    });
  });
}
function resetResults(message: string) {
  page = null;
  validator = [];
  cssTexts = new Map();
  baselineUsages = null;
  renderBaseline();
  manualAutomation = [];
  if (focusRecording) setFocusRecording(false);
  $('audit').textContent = 'ページを検査';
  for (const id of [
    'results',
    'structure-results',
    'headings',
    'landmarks',
    'validator-results',
    'manual-automation-results',
    'report-summary',
  ])
    $(id).replaceChildren();
  for (const id of [
    'summary',
    'structure-summary',
    'validator-summary',
    'manual-assistant-status',
    'count-findings',
    'count-accessibility',
    'count-structure',
    'count-html',
  ])
    $(id).textContent = '';
  $('validator-filters').hidden = true;
  $('sanitize-preview').hidden = true;
  aiPanel.reset();
  readingPanel.reset();
  manualAi.reset();
  fullAudit.reset(true);
  lighthousePanel.reset();
  setStatus(message);
  void syncDisplayState();
  if (isShown($('manual'))) void renderManual();
  else void refreshManualProgress();
}
interface TabState {
  /** 自動検査の結果（Lighthouseだけ実行したタブではnull） */
  page: PageAudit | null;
  validator: ValidatorRun[];
  manualAutomation: ManualAutomationResult[];
  manualStatus: string;
  ai?: AiPanelSnapshot;
  reading?: ReadingSnapshot;
  manualAi?: ManualAiSnapshot;
  fullAudit?: FullAuditSnapshot;
  lighthouse?: LighthouseSnapshot;
  baseline?: BaselineUsages | null;
  cssTexts?: Map<string, string>;
}
/** タブごとの検査結果（サイドパネルを閉じるまで保持します） */
const tabStates = new Map<number, TabState>();
function saveTabState() {
  if (tabId === undefined) return;
  const lighthouse = lighthousePanel.snapshot();
  if (!page && !lighthouse.summary) {
    tabStates.delete(tabId);
    return;
  }
  tabStates.set(tabId, {
    page,
    validator,
    manualAutomation,
    manualStatus: $('manual-assistant-status').textContent ?? '',
    ai: aiPanel.snapshot(),
    reading: readingPanel.snapshot(),
    manualAi: manualAi.snapshot(),
    fullAudit: fullAudit.snapshot(),
    lighthouse,
    baseline: baselineUsages,
    cssTexts,
  });
}
/**
 * PageSpeed Insightsの検査中に別のタブへ切り替えていたら、結果を検査したタブの状態へ保存します。
 * 保存した場合はtrueを返します（表示中のタブの結果ならfalse）。
 */
function deliverLighthouse(owner: number | undefined, snapshot: LighthouseSnapshot) {
  if (owner === undefined || owner === tabId) return false;
  const saved = tabStates.get(owner);
  if (saved) saved.lighthouse = snapshot;
  else
    tabStates.set(owner, {
      page: null,
      validator: [],
      manualAutomation: [],
      manualStatus: '',
      lighthouse: snapshot,
    });
  setStatus('PageSpeed Insightsでの検査が終わりました。検査したタブに戻ると結果を表示します。');
  return true;
}
function restoreTabState(state: TabState) {
  if (!state.page) {
    resetResults('このタブは未検査です。「ページを検査」で検査してください。');
    lighthousePanel.restore(state.lighthouse);
    return;
  }
  page = state.page;
  validator = state.validator;
  baselineUsages = state.baseline ?? null;
  cssTexts = state.cssTexts ?? new Map();
  renderBaseline();
  if (focusRecording) setFocusRecording(false);
  $('audit').textContent = '再検査';
  $('sanitize-preview').hidden = true;
  aiPanel.restore(state.ai);
  readingPanel.restore(state.reading);
  manualAi.restore(state.manualAi);
  fullAudit.restore(state.fullAudit);
  lighthousePanel.restore(state.lighthouse);
  renderManualAutomation(state.manualAutomation);
  $('manual-assistant-status').textContent = state.manualStatus;
  renderValidator();
  render();
  void syncDisplayState();
  if (isShown($('manual'))) void renderManual();
  else void refreshManualProgress();
}
/** 表示中のタブへ対象を切り替えます。検査済みのタブなら、そのタブの結果を表示します。 */
async function switchToActiveTab() {
  saveTabState();
  try {
    await activeTab();
  } catch (error) {
    setStatus(errorText(error));
    return;
  }
  if (tabId === undefined) return;
  const saved = tabStates.get(tabId);
  if (saved) {
    restoreTabState(saved);
    if (saved.page)
      setStatus(
        `このタブの検査結果（${new Date(saved.page.checkedAt).toLocaleTimeString()}に検査）を表示しています。`,
      );
  } else resetResults('このタブは未検査です。「ページを検査」で検査してください。');
}
/** 表示中のタブの検査結果をすべて消します（手動確認のチェックリストはURLごとに保存しているため残します）。 */
async function clearResults() {
  if (!page && !lighthousePanel.summary()) return setStatus('クリアする結果はありません。');
  const confirmed = await confirmDialog(
    'このタブの検査結果（自動検査・W3C検査・Lighthouse・AI確認・読み上げ確認・AI総合検査）を消します。\n手動確認のチェックリストはURLごとに保存しているため消えません。',
    '検査結果をクリアしますか？',
    'クリアする',
  );
  if (!confirmed) return;
  if (page)
    for (const message of [
      { type: 'WAI_CLEAR' },
      // 表示の変更（文字間隔・文字サイズ）も元に戻します。
      { type: 'WAI_TEXT_SPACING', on: false },
      { type: 'WAI_TEXT_RESIZE', on: false },
    ])
      await send(message).catch(() => undefined);
  if (tabId !== undefined && zoomedTabs.has(tabId)) await setPageZoom(false).catch(() => undefined);
  if (tabId !== undefined) tabStates.delete(tabId);
  resetResults('検査結果をクリアしました。');
}
function watchTabs() {
  // Side Panelでは表示中のタブが切り替わったら対象も切り替え、検査結果はタブごとに保持します。
  // Arcの専用タブ（targetTabId指定）では起動元タブを固定で対象にします。
  chrome.tabs.onActivated.addListener((info) => {
    if (fixedTarget || (windowId !== undefined && info.windowId !== windowId)) return;
    if (info.tabId === tabId) return;
    if (busy || fullAudit.isRunning()) {
      pendingSwitch = true;
      setStatus(
        fullAudit.isRunning()
          ? 'AI総合検査は検査中のタブで続けています。終わったら、表示中のタブに切り替えます。'
          : '検査が終わったら、表示中のタブに切り替えます。',
      );
      if (fullAudit.isRunning()) void noticeFullAuditRunning();
      return;
    }
    void switchToActiveTab();
  });
  chrome.tabs.onRemoved.addListener((removedTabId) => {
    tabStates.delete(removedTabId);
    zoomedTabs.delete(removedTabId);
  });
  chrome.tabs.onUpdated.addListener((updatedTabId, change, tab) => {
    // このタブだけの拡大は、再読み込み・ページ移動で元の倍率に戻ります。
    if (change.status === 'loading') zoomedTabs.delete(updatedTabId);
    // 裏のタブが再読み込み・移動したら、そのタブの保存済みの結果は使えないため破棄します。
    if (updatedTabId !== tabId) {
      if (change.status === 'loading') tabStates.delete(updatedTabId);
      return;
    }
    if (change.status === 'loading' && page)
      resetResults('ページが再読み込みまたは移動されました。もう一度検査してください。');
    if (change.title || change.url) {
      showPageInfo(tab);
    }
  });
}
function applyFontSize(size: keyof typeof FONT_SIZES) {
  document.documentElement.style.fontSize = `${FONT_SIZES[size].px}px`;
}
async function setupSettings() {
  settings = await loadSettings();
  applyFontSize(settings.fontSize);
  const fontSelect = $<HTMLSelectElement>('font-size');
  fontSelect.replaceChildren(
    ...Object.entries(FONT_SIZES).map(
      ([value, { label, px }]) => new Option(`${label}（${px}px）`, value),
    ),
  );
  fontSelect.value = settings.fontSize;
  // 文字サイズは選んだ時点で反映・保存します（見ながら調整できるように）。
  fontSelect.addEventListener('change', () => {
    if (!isFontSize(fontSelect.value)) return;
    settings = { ...settings, fontSize: fontSelect.value };
    applyFontSize(settings.fontSize);
    void saveSettings(settings);
  });
  $('endpoint').setAttribute('value', settings.validatorEndpoint);
  $<HTMLSelectElement>('validator-mode').value = settings.validatorMode;
  $<HTMLInputElement>('confirm-send').checked = settings.confirmBeforeSend;
  $<HTMLInputElement>('ai-translate-auto').checked = settings.aiTranslate;
  $<HTMLInputElement>('psi-key').value = settings.psiApiKey;
  lighthousePanel.syncSettings();
  renderIgnoredRules();
  $('ignore-rule-add').addEventListener('click', () => {
    const input = $<HTMLInputElement>('ignore-rule-input');
    const id = input.value.trim();
    if (!id) return setStatus('除外するルールIDを入力してください。');
    void updateIgnoredRules(addIgnoredRule(settings, id)).then(() => {
      input.value = '';
      setStatus(`ルール「${id}」を除外しました。`);
    });
  });
  const labels: { key: keyof Settings['sanitization']; label: string }[] = [
    { key: 'inputValues', label: 'inputのvalue' },
    { key: 'textareaValues', label: 'textareaの内容' },
    { key: 'selectState', label: 'selectの選択状態' },
    { key: 'hiddenFields', label: 'hiddenフィールド' },
    { key: 'comments', label: 'HTMLコメント' },
    { key: 'dataAttributes', label: 'data-*属性' },
    { key: 'nonce', label: 'nonce属性' },
    { key: 'csrf', label: 'CSRFトークン候補' },
    { key: 'passwords', label: 'パスワード項目' },
  ];
  $('sanitize-options').replaceChildren(
    ...labels.map(({ key, label }) => {
      const wrap = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.key = key;
      input.checked = settings.sanitization[key];
      wrap.append(input, ` ${label}`);
      return wrap;
    }),
  );
  setupAiSettings();
  setupBaselineSettings();
  $('settings-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const ai = readAiSettings();
    // 権限の確認画面はクリック直後に出す必要があるため、保存より先に要求します。
    const origin = providerOrigin(aiConfigOf({ ...settings, ...ai }));
    const granted =
      ai.aiProvider === 'nano' || !origin
        ? true
        : await chrome.permissions.request({ origins: [origin] }).catch(() => false);
    const sanitization = { ...settings.sanitization };
    document
      .querySelectorAll<HTMLInputElement>('#sanitize-options input')
      .forEach(
        (input) => (sanitization[input.dataset.key as keyof typeof sanitization] = input.checked),
      );
    settings = {
      ...settings,
      validatorEndpoint: $<HTMLInputElement>('endpoint').value,
      validatorMode: $<HTMLSelectElement>('validator-mode').value as Settings['validatorMode'],
      confirmBeforeSend: $<HTMLInputElement>('confirm-send').checked,
      aiTranslate: $<HTMLInputElement>('ai-translate-auto').checked,
      psiApiKey: $<HTMLInputElement>('psi-key').value.trim(),
      sanitization,
      ...ai,
    };
    await saveSettings(settings);
    applyAiSettings();
    setStatus(
      granted
        ? '設定を保存しました。'
        : `設定を保存しましたが、${origin?.replace(/\/\*$/, '')}への通信が許可されていないため、AI確認は使えません。もう一度「設定を保存」を押して許可してください。`,
    );
  });
}
const AI_HINTS: Record<AiProviderId, string> = {
  nano: 'Chrome 138以降の組み込みAIを端末内で使います。ページの内容は外部へ送信しません。Arcなど組み込みAIのないブラウザでは使えません。',
  claude:
    'Claude Console（platform.claude.com）で作成したAPIキーを入力します。ページの文章・画像・画面のキャプチャをAnthropicへ送信します。料金はAPIの利用量に応じてかかります。',
  gemini:
    'Google AI Studioで作成したAPIキーを入力します。ページの文章・画像・画面のキャプチャをGoogleへ送信します。料金や無料枠はGoogleの条件に従います。',
  openai:
    'OpenAI PlatformでAPIキーを作成して入力します。ページの文章・画像・画面のキャプチャをOpenAIへ送信します。料金はAPIの利用量に応じてかかります。',
  local:
    'Ollama・LM StudioなどのOpenAI互換APIのURLとモデル名を入力します（APIキーは必要な場合だけ）。localhostなら外部へは送信しません。画像の確認には画像入力に対応したモデルが必要です。',
};
/** 設定画面で入力中のAPIキー・モデル（AIを切り替えても入力内容を保ちます） */
let aiDraft: { keys: Record<CloudProviderId, string>; models: Record<CloudProviderId, string> };
let shownProvider: AiProviderId = 'nano';
function storeAiFields() {
  if (shownProvider === 'nano') return;
  aiDraft.keys[shownProvider] = $<HTMLInputElement>('ai-key').value.trim();
  aiDraft.models[shownProvider] = $<HTMLInputElement>('ai-model').value.trim();
}
function showAiFields(provider: AiProviderId) {
  shownProvider = provider;
  const cloud = provider !== 'nano';
  $('ai-key-field').hidden = !cloud;
  $('ai-model-field').hidden = !cloud;
  $('ai-endpoint-field').hidden = provider !== 'local';
  $('ai-provider-hint').textContent = AI_HINTS[provider];
  if (!cloud) return;
  $<HTMLInputElement>('ai-key').value = aiDraft.keys[provider];
  $<HTMLInputElement>('ai-model').value = aiDraft.models[provider];
  $<HTMLInputElement>('ai-model').placeholder = PROVIDERS[provider].defaultModel || '例: gemma3';
  $('ai-model-options').replaceChildren(
    ...PROVIDERS[provider].models.map((model) => new Option(model, model)),
  );
}
function setupAiSettings() {
  aiDraft = { keys: { ...settings.aiApiKeys }, models: { ...settings.aiModels } };
  const select = $<HTMLSelectElement>('ai-provider');
  select.value = settings.aiProvider;
  $<HTMLInputElement>('ai-endpoint').value = settings.aiEndpoint;
  $<HTMLInputElement>('ai-confirm-send').checked = settings.aiConfirmBeforeSend;
  showAiFields(settings.aiProvider);
  select.addEventListener('change', () => {
    storeAiFields();
    showAiFields(select.value as AiProviderId);
  });
  applyAiSettings();
}
function readAiSettings(): Pick<
  Settings,
  'aiProvider' | 'aiApiKeys' | 'aiModels' | 'aiEndpoint' | 'aiConfirmBeforeSend'
> {
  storeAiFields();
  return {
    aiProvider: $<HTMLSelectElement>('ai-provider').value as AiProviderId,
    aiApiKeys: { ...aiDraft.keys },
    aiModels: { ...aiDraft.models },
    aiEndpoint: $<HTMLInputElement>('ai-endpoint').value.trim(),
    aiConfirmBeforeSend: $<HTMLInputElement>('ai-confirm-send').checked,
  };
}
/** 使用するAIの設定を反映し、AIタブ・ボタンの表示を切り替えます。 */
function applyAiSettings() {
  const config = aiConfigOf(settings);
  configureAi(config, (message) => confirmDialog(message, 'AIへ送信しますか？', '送信する'));
  const enabled = aiEnabled();
  // 組み込みAIの翻訳・言語判定だけでも使えるため、どちらかがあればAIタブを表示します。
  $('tab-ai').hidden = !(enabled || hasBuiltInAI());
  $('reading-ai').hidden = !enabled;
  $('ai-full').toggleAttribute('disabled', !enabled || fullAudit.isRunning());
  const label = PROVIDERS[config.provider].label;
  $('ai-heading').textContent = `AI確認（${config.provider === 'nano' ? 'Gemini Nano' : label}）`;
  $('ai-intro').textContent =
    config.provider === 'nano'
      ? 'Chromeに組み込まれたGemini Nanoを端末内で使います。ページの内容は外部へ送信しません。'
      : !enabled
        ? `${label}の設定（APIキー・モデルなど）が未入力です。設定タブで入力してください。`
        : config.provider === 'local' && isLocalEndpoint(config.endpoint)
          ? `${aiLabel()}を使います。ページの内容は端末内のローカルLLMへ送信します（外部へは送信しません）。`
          : `${aiLabel()}を使います。ページの文章・画像・画面のキャプチャを${providerOrigin(config)?.replace(/\/\*$/, '') ?? ''}へ送信します。`;
  void aiPanel.refreshAvailability();
  renderOverview();
}
const aiPanel = setupAiPanel({
  send: (message) => sendToInspector(message, 'ページが更新されました。もう一度検査してください。'),
  renderList: renderResults,
  rerender: () => {
    render();
    renderValidator();
  },
  englishTexts,
  autoTranslate: () => settings?.aiTranslate ?? false,
  filter: visible,
});
/** 手動確認の下書きをチェックリストへ反映します（「要確認」は判定を変えずメモだけ入れます）。 */
function applyManualDraft(draft: ManualDraft) {
  const fieldset = $('manual-list').children[manualItems.indexOf(draft.item)];
  const select = fieldset?.querySelector('select');
  const memo = fieldset?.querySelector('input');
  if (!select || !memo) return false;
  if (draft.status !== '要確認') select.value = draft.status;
  memo.value = draftMemo(draft);
  select.dispatchEvent(new Event('change'));
  return true;
}
async function captureScreen() {
  if (tabId === undefined) throw new Error('現在のタブを取得できません。');
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active) throw new Error('検査対象のタブを表示した状態で実行してください。');
  return chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 85 });
}
const missingPage = 'ページが更新されました。もう一度検査してください。';
const readingPanel = setupReadingPanel({
  send: (message) => sendToInspector(message, missingPage),
  renderList: renderResults,
  showTarget,
  onChange: () => renderReport(),
  filter: visible,
});
const manualAi = setupManualAi({
  send: (message) => sendToInspector(message, missingPage),
  captureScreen,
  axeCount: (ruleId) =>
    page?.results.filter(
      (result) => result.category === 'accessibility' && result.ruleId === ruleId,
    ).length ?? 0,
  applyDraft: applyManualDraft,
  showTarget,
});
const lighthousePanel = setupLighthousePanel({
  target: () => ({
    tabId,
    url: page?.url ?? $('page-url').textContent ?? undefined,
    title: page?.title,
  }),
  settings: () => ({
    apiKey: settings?.psiApiKey ?? '',
    strategy: settings?.psiStrategy ?? 'mobile',
    confirm: settings?.confirmBeforeSend ?? true,
  }),
  saveStrategy: (strategy) => {
    settings = { ...settings, psiStrategy: strategy };
    void saveSettings(settings);
  },
  confirm: confirmDialog,
  renderList: renderResults,
  filter: (results) => withoutIgnored(results, settings?.ignoredRules ?? []),
  axeRuleIds: () =>
    page
      ? new Set(
          page.results
            .filter((result) => result.category === 'accessibility')
            .map((result) => result.ruleId),
        )
      : null,
  deliver: deliverLighthouse,
  onChange: () => renderReport(),
});
const fullAudit = setupFullAudit({
  ensureAudit: async () => {
    if (!page) await runAudit().catch((error) => setStatus(errorText(error)));
    return !!page;
  },
  page: () => (page ? { url: page.url, title: page.title } : null),
  results: () =>
    visible([...(page?.results ?? []), ...aiPanel.results(), ...readingPanel.results()]),
  notes: () =>
    settings.ignoredRules.length
      ? [`除外ルール${settings.ignoredRules.length}件に該当する指摘は含めていません。`]
      : [],
  lighthouse: async () => {
    const summary = lighthousePanel.summary();
    if (!summary)
      return {
        results: [],
        note: 'Lighthouseの結果は含めていません（「指摘」→「Lighthouse」で実行するとレポートに含めます）。',
      };
    if (page && summary.url && !sameDocumentUrl(summary.url, page.url))
      return {
        results: [],
        note: `Lighthouseの結果は検査したページと異なるURL（${summary.url}）のため含めていません。`,
      };
    const findings = lighthousePanel.results();
    // axe-coreのルール情報からWCAGのタグを取り出し、Lighthouseのアクセシビリティ監査を達成基準に対応づけます。
    const response = (await send({ type: 'WAI_AXE_RULE_TAGS' }).catch(() => undefined)) as
      { ok?: boolean; data?: Record<string, string[]> } | undefined;
    return {
      overview: lighthouseOverview(summary, findings),
      results: lighthouseAccessibilityResults(findings, response?.ok ? (response.data ?? {}) : {}),
    };
  },
  aiPanel,
  readingPanel,
  manualAi,
  showTarget,
  onChange: renderOverview,
  onFinish: () => {
    fullAuditNoticeShown = false;
    flushPendingSwitch();
  },
});
setupTabs();
renderOverview();
watchTabs();
void setupSettings();
void chrome.windows
  .getCurrent()
  .then((window) => (windowId = window.id))
  .catch(() => undefined);
void activeTab().catch((error) => setStatus(errorText(error)));
$('audit').addEventListener('click', () => runAudit().catch((e) => setStatus(errorText(e))));
$('clear').addEventListener('click', () => {
  void sendToInspector(
    { type: 'WAI_CLEAR' },
    '解除対象はありません。ページが更新された場合は、もう一度検査してください。',
  );
});
$('reset-results').addEventListener('click', () => void clearResults());
$('run-banner-open').addEventListener('click', () => openPanel('ai'));
$('validate-translate').addEventListener('click', async () => {
  const button = $<HTMLButtonElement>('validate-translate');
  button.disabled = true;
  setStatus('英語のメッセージを日本語に翻訳しています…');
  try {
    setStatus(await aiPanel.translate());
  } finally {
    button.disabled = false;
  }
});
$('validate').addEventListener('click', () => runValidator().catch((e) => setStatus(errorText(e))));
$('validate-css-local').addEventListener('click', () => void runLocalCssValidator());
const openHelp = () => $<HTMLDialogElement>('help-dialog').showModal();
$('help-open').addEventListener('click', openHelp);
$('help-open-overview').addEventListener('click', openHelp);
$('baseline-check').addEventListener('click', () => void runBaselineCheck());
$('validate-css').addEventListener('click', () =>
  runCssValidator().catch((e) => setStatus(errorText(e))),
);
for (const id of ['severity', 'structure-category', 'structure-severity'])
  $(id).addEventListener('change', render);
for (const id of ['search', 'structure-search']) $(id).addEventListener('input', render);
$('validator-target-filter').addEventListener('change', renderValidator);
$('validator-type-filter').addEventListener('change', renderValidator);
$('validator-class-filter').addEventListener('change', renderValidator);
$('validator-search').addEventListener('input', renderValidator);
$('manual-auto').addEventListener('click', () => void runManualAssistant('WAI_MANUAL_AUTO'));
$('text-spacing-test').addEventListener('click', () => void toggleDisplay('spacing'));
$('text-resize-test').addEventListener('click', () => void toggleDisplay('resize'));
$('zoom-test').addEventListener('click', () => void toggleDisplay('zoom'));
$('focus-start').addEventListener('click', () => void startFocusAssistant());
$('focus-stop').addEventListener('click', () => void stopFocusAssistant());
$('json').addEventListener('click', () => {
  if (!page) return setStatus('先にページを検査してください。');
  download(
    reportFileName(page.url, page.checkedAt, 'json'),
    JSON.stringify(
      {
        ...page,
        results: visible(page.results),
        validator,
        ai: visible(aiPanel.results()),
        reading: visible(readingPanel.results()),
        lighthouse: lighthousePanel.summary()
          ? { ...lighthousePanel.summary(), findings: lighthousePanel.results() }
          : null,
        ignoredRules: settings.ignoredRules,
        aiReport: fullAudit.report(),
      },
      null,
      2,
    ),
    'application/json',
  );
});
$('csv').addEventListener('click', () => {
  if (!page) return setStatus('先にページを検査してください。');
  download(
    reportFileName(page.url, page.checkedAt, 'csv'),
    UTF8_BOM +
      auditToCsv({ ...page, results: visible(page.results) }, validator, [
        ...visible(aiPanel.results()),
        ...visible(readingPanel.results()),
        ...lighthousePanel.results(),
      ]),
    'text/csv;charset=utf-8',
  );
});
