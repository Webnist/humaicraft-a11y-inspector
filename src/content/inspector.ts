import axe from 'axe-core';
import type { AuditResult, PageAudit } from '../types/audit';
import { runRules } from '../rules';
import { dedupeAgainstAxe } from '../rules/dedupe';
import { clearHighlight, highlight } from './highlighter';
import { axeRuleTitle } from './axe-labels';
import {
  collectHeadings,
  collectImages,
  collectErrorMessages,
  collectInlineStyles,
  collectLanguageBlocks,
  collectLinks,
  collectStylesheetLinks,
} from './collectors';
import { collectHtmlUsage } from './html-usage';
import { collectReadingOrder } from './reading';
import {
  runManualAutomation,
  isTextResized,
  recordZoomBaseline,
  runZoomCheck,
  isTextSpacingApplied,
  setTextResize,
  setTextSpacing,
  startFocusRecording,
  stopFocusRecording,
} from './manual-assistant';

declare global {
  interface Window {
    __waiInspectorLoaded__?: boolean;
  }
}

const impact = (value: string | null | undefined): AuditResult['severity'] =>
  value === 'critical'
    ? 'critical'
    : value === 'serious'
      ? 'serious'
      : value === 'moderate'
        ? 'moderate'
        : value === 'minor'
          ? 'minor'
          : 'review';

async function audit(): Promise<PageAudit> {
  const custom = runRules();
  const axeResult = await axe.run(document, {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa', 'best-practice'],
    },
    resultTypes: ['violations', 'incomplete', 'passes'],
    elementRef: true,
  });
  const axeHits = new Map<string, Element[]>();
  for (const item of [...axeResult.violations, ...axeResult.incomplete]) {
    const elements = item.nodes
      .map((node) => node.element)
      .filter((element): element is HTMLElement => element instanceof Element);
    axeHits.set(item.id, [...(axeHits.get(item.id) ?? []), ...elements]);
  }
  const convert = (
    kind: 'violation' | 'incomplete',
    item: axe.Result,
    severity: AuditResult['severity'],
  ): AuditResult[] =>
    item.nodes.map((node, index) => ({
      id: `axe-${kind}-${item.id}-${index}`,
      ruleId: item.id,
      category: 'accessibility',
      severity,
      title: axeRuleTitle(item.id, item.help),
      description: `英語原文: ${item.help} — ${item.description}`,
      help: node.failureSummary ?? item.help,
      wcag: item.tags.filter((tag) => /^wcag\d/.test(tag)),
      // iframe・Shadow DOM内の対象は配列で表現されるため、最後の要素だけを使います。
      selector: String(node.target[node.target.length - 1] ?? ''),
      html: node.html,
      elementIndex: index,
      documentationUrl: item.helpUrl,
    }));
  return {
    url: location.href,
    title: document.title,
    checkedAt: new Date().toISOString(),
    axeVersion: axe.version,
    results: [
      ...axeResult.violations.flatMap((item) => convert('violation', item, impact(item.impact))),
      ...axeResult.incomplete.flatMap((item) => convert('incomplete', item, 'review')),
      ...dedupeAgainstAxe(custom.results, axeHits),
    ],
    passes: axeResult.passes.length,
    headings: custom.headings,
    landmarks: custom.landmarks,
    stylesheets: collectStylesheetLinks(),
    html: `${document.doctype ? '<!doctype html>\n' : ''}${document.documentElement.outerHTML}`,
    notices: [
      ...custom.notices,
      ...(document.querySelectorAll('iframe[src]').length
        ? ['iframeは親文書のみ検査しました。クロスオリジンiframeは対象外です。']
        : []),
      ...(Array.from(document.querySelectorAll('*')).some((el) => el.shadowRoot)
        ? [
            'Open Shadow DOMはaxe-coreの対応範囲で検査されます。独自ルールとClosed Shadow DOMは対象外です。',
          ]
        : []),
    ],
  };
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

// 同時に複数の検査要求が来てもaxe.runを重複実行しないよう、実行中のPromiseを共有します。
let runningAudit: Promise<PageAudit> | null = null;
function auditOnce() {
  runningAudit ??= audit().finally(() => {
    runningAudit = null;
  });
  return runningAudit;
}

function listen() {
  chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') return;
    const msg = message as {
      type: string;
      selector?: string;
      title?: string;
      on?: boolean;
      zoom?: number;
    };
    switch (msg.type) {
      case 'WAI_PING':
        sendResponse({ ok: true });
        return;
      case 'WAI_ZOOM_BASELINE':
        recordZoomBaseline();
        sendResponse({ ok: true });
        return;
      case 'WAI_ZOOM_CHECK':
        runZoomCheck(msg.zoom ?? 2)
          .then((data) => sendResponse({ ok: true, data }))
          .catch((error) => sendResponse({ ok: false, error: errorMessage(error) }));
        return true;
      case 'WAI_DISPLAY_STATE':
        sendResponse({
          ok: true,
          data: { resize: isTextResized(), spacing: isTextSpacingApplied() },
        });
        return;
      case 'WAI_AXE_RULE_TAGS':
        // Lighthouseのアクセシビリティ監査（axe-coreのルール）をWCAGの達成基準に対応づけるために使います。
        sendResponse({
          ok: true,
          data: Object.fromEntries(
            axe
              .getRules()
              .map((rule) => [rule.ruleId, rule.tags.filter((tag) => /^wcag\d/.test(tag))]),
          ),
        });
        return;
      case 'WAI_AUDIT':
        auditOnce()
          .then((data) => sendResponse({ ok: true, data }))
          .catch((error) => sendResponse({ ok: false, error: errorMessage(error) }));
        return true;
      case 'WAI_HIGHLIGHT':
        sendResponse({ ok: highlight(msg.selector ?? '', msg.title ?? '検査対象') });
        return;
      case 'WAI_CLEAR':
        clearHighlight();
        sendResponse({ ok: true });
        return;
      case 'WAI_MANUAL_AUTO':
        sendResponse({ ok: true, data: runManualAutomation() });
        return;
      // onがtrueなら適用したまま（目視で確認するため）、falseなら元に戻します。
      case 'WAI_TEXT_SPACING':
        setTextSpacing(msg.on !== false)
          .then((data) => sendResponse({ ok: true, data }))
          .catch((error) => sendResponse({ ok: false, error: errorMessage(error) }));
        return true;
      case 'WAI_TEXT_RESIZE':
        setTextResize(msg.on !== false)
          .then((data) => sendResponse({ ok: true, data }))
          .catch((error) => sendResponse({ ok: false, error: errorMessage(error) }));
        return true;
      case 'WAI_FOCUS_START':
        startFocusRecording();
        sendResponse({ ok: true });
        return;
      case 'WAI_COLLECT_IMAGES':
        sendResponse({ ok: true, data: collectImages() });
        return;
      case 'WAI_COLLECT_TEXTS':
        sendResponse({ ok: true, data: { links: collectLinks(), headings: collectHeadings() } });
        return;
      case 'WAI_COLLECT_LANG':
        sendResponse({ ok: true, data: collectLanguageBlocks() });
        return;
      case 'WAI_COLLECT_READING':
        sendResponse({ ok: true, data: collectReadingOrder() });
        return;
      case 'WAI_COLLECT_ERRORS':
        sendResponse({ ok: true, data: collectErrorMessages() });
        return;
      case 'WAI_COLLECT_CSS':
        sendResponse({ ok: true, data: collectInlineStyles() });
        return;
      case 'WAI_COLLECT_HTML_USAGE':
        sendResponse({ ok: true, data: collectHtmlUsage() });
        return;
      case 'WAI_FOCUS_STOP':
        sendResponse({ ok: true, data: stopFocusRecording() });
        return;
    }
  });
}

// executeScriptで再注入されてもリスナーと状態が重複しないようにします。
if (!window.__waiInspectorLoaded__) {
  window.__waiInspectorLoaded__ = true;
  listen();
}
