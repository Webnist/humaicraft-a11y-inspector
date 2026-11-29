import type { FocusRecord, ManualAutomationResult } from '../types/manual';
import { uniqueSelector } from './selector';

let focusRecords: FocusRecord[] = [];
let recordingFocus = false;

const nameOf = (element: Element) =>
  element.getAttribute('aria-label')?.trim() ||
  element.textContent?.trim().slice(0, 80) ||
  element.localName;

const focusListener = (event: FocusEvent) => {
  if (!recordingFocus || !(event.target instanceof Element)) return;
  const element = event.target;
  const rect = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  focusRecords.push({
    selector: uniqueSelector(element),
    name: nameOf(element),
    visible:
      rect.width > 0 &&
      rect.height > 0 &&
      rect.bottom > 0 &&
      rect.right > 0 &&
      rect.top < innerHeight &&
      rect.left < innerWidth,
    indicator: `outline: ${style.outlineWidth} ${style.outlineStyle}; box-shadow: ${style.boxShadow}`,
  });
};

export function startFocusRecording() {
  focusRecords = [];
  recordingFocus = true;
  document.addEventListener('focusin', focusListener, true);
}

export function stopFocusRecording() {
  recordingFocus = false;
  document.removeEventListener('focusin', focusListener, true);
  return [...focusRecords];
}

export function runManualAutomation(): ManualAutomationResult[] {
  const results: ManualAutomationResult[] = [];
  const videos = Array.from(document.querySelectorAll('video'));
  const missingCaptions = videos.filter((video) => !video.querySelector('track[kind="captions"]'));
  results.push({
    id: 'media-captions',
    title: '動画の字幕トラック',
    status: missingCaptions.length ? 'review' : 'pass',
    evidence: videos.length
      ? `${videos.length}件中${missingCaptions.length}件にcaptionsトラックがありません。字幕内容の正確性は手動確認が必要です。`
      : '動画要素はありません。',
    selector: missingCaptions[0] ? uniqueSelector(missingCaptions[0]) : undefined,
  });

  const autoplay = Array.from(
    document.querySelectorAll<HTMLMediaElement>('audio[autoplay],video[autoplay]'),
  );
  results.push({
    id: 'media-autoplay',
    title: 'メディアの自動再生',
    status: autoplay.length ? 'review' : 'pass',
    evidence: autoplay.length
      ? `autoplay指定が${autoplay.length}件あります。停止操作を確認してください。`
      : 'autoplay指定はありません。',
    selector: autoplay[0] ? uniqueSelector(autoplay[0]) : undefined,
  });

  const animated = Array.from(document.querySelectorAll('body *')).filter((element) => {
    const style = getComputedStyle(element);
    return (
      style.animationName !== 'none' ||
      style.transitionDuration.split(',').some((value) => parseFloat(value) > 0.5)
    );
  });
  results.push({
    id: 'motion',
    title: '動き・アニメーション',
    status: animated.length ? 'review' : 'pass',
    evidence: animated.length
      ? `長いトランジションまたはアニメーション候補が${animated.length}件あります。停止手段と動きを減らす設定を確認してください。`
      : '顕著なアニメーション候補は検出されませんでした。',
    selector: animated[0] ? uniqueSelector(animated[0]) : undefined,
  });

  const dialogs = Array.from(
    document.querySelectorAll('dialog,[role="dialog"],[role="alertdialog"]'),
  );
  const unnamedDialog = dialogs.find(
    (dialog) => !dialog.getAttribute('aria-label') && !dialog.getAttribute('aria-labelledby'),
  );
  const modalCandidate = dialogs.find(
    (dialog) => dialog.localName !== 'dialog' && dialog.getAttribute('aria-modal') !== 'true',
  );
  results.push({
    id: 'dialog-semantics',
    title: 'モーダルの基本構造',
    status: unnamedDialog || modalCandidate ? 'review' : 'pass',
    evidence: `${dialogs.length}件のダイアログ候補を確認。名前なし: ${unnamedDialog ? 1 : 0}件、aria-modal不足候補: ${modalCandidate ? 1 : 0}件。フォーカス制御とEsc操作は実操作で確認してください。`,
    selector: unnamedDialog
      ? uniqueSelector(unnamedDialog)
      : modalCandidate
        ? uniqueSelector(modalCandidate)
        : undefined,
  });

  const draggable = Array.from(document.querySelectorAll('[draggable="true"],[ondragstart]'));
  results.push({
    id: 'drag-alternative',
    title: 'ドラッグ操作の代替手段',
    status: draggable.length ? 'review' : 'pass',
    evidence: draggable.length
      ? `ドラッグ可能な要素が${draggable.length}件あります。クリックやキーボードによる代替操作を確認してください。`
      : '明示的なドラッグ要素はありません。',
    selector: draggable[0] ? uniqueSelector(draggable[0]) : undefined,
  });

  const horizontalOverflow =
    document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
  results.push({
    id: 'horizontal-overflow',
    title: '現在幅での横スクロール',
    status: horizontalOverflow ? 'review' : 'pass',
    evidence: `表示幅 ${document.documentElement.clientWidth}px、文書幅 ${document.documentElement.scrollWidth}px。320 CSS pxでの最終確認は実際にウィンドウ幅を変更して行ってください。`,
  });
  return results;
}

const TEXT_SPACING_STYLE_ID = '__wai_text_spacing__';
// WCAG 1.4.12の確認用ブックマークレットと同等の値を、すべての要素へ!importantで適用します。
export const TEXT_SPACING_CSS =
  '*{line-height:1.5!important;letter-spacing:0.12em!important;word-spacing:0.16em!important}' +
  'p{margin-bottom:2em!important}';

const nextFrame = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

function clippedElements(): Set<HTMLElement> {
  return new Set(
    Array.from(document.querySelectorAll<HTMLElement>('body *')).filter((element) => {
      if (!element.textContent?.trim()) return false;
      const style = getComputedStyle(element);
      const clipsX =
        ['hidden', 'clip'].includes(style.overflowX) || style.textOverflow === 'ellipsis';
      const clipsY = ['hidden', 'clip'].includes(style.overflowY);
      return (
        (clipsX && element.scrollWidth > element.clientWidth + 1) ||
        (clipsY && element.scrollHeight > element.clientHeight + 1)
      );
    }),
  );
}

export async function runTextSpacingTest(): Promise<ManualAutomationResult[]> {
  document.getElementById(TEXT_SPACING_STYLE_ID)?.remove();
  // 変更前から切れている要素（カルーセル等）は除外し、変更によって新たに切れた要素だけを数えます。
  const before = clippedElements();
  const style = document.createElement('style');
  style.id = TEXT_SPACING_STYLE_ID;
  style.textContent = TEXT_SPACING_CSS;
  document.documentElement.append(style);
  let clipped: HTMLElement[];
  try {
    await nextFrame();
    clipped = Array.from(clippedElements()).filter((element) => !before.has(element));
  } finally {
    style.remove();
  }
  return [
    {
      id: 'text-spacing',
      title: '文字間隔変更',
      status: clipped.length ? 'review' : 'pass',
      evidence: clipped.length
        ? `文字間隔を変更すると新たに内容が切れる候補を${clipped.length}件検出しました。`
        : '文字間隔変更による明らかなクリッピング候補は検出されませんでした。目視でも重なりを確認してください。',
      selector: clipped[0] ? uniqueSelector(clipped[0]) : undefined,
    },
  ];
}

/** 内容が要素の枠からはみ出している要素（overflow: visibleで高さが固定されている場合など）。 */
function overflowingElements(): Set<HTMLElement> {
  return new Set(
    Array.from(document.querySelectorAll<HTMLElement>('body *')).filter((element) => {
      if (!element.textContent?.trim() || element.clientHeight === 0) return false;
      const style = getComputedStyle(element);
      return style.overflowY === 'visible' && element.scrollHeight > element.clientHeight + 1;
    }),
  );
}

const hasHorizontalScroll = () =>
  document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;

/**
 * 1.4.4 テキストのサイズ変更: すべての要素の文字サイズを一時的に2倍にし、
 * 新たに切れる・はみ出す要素を検出します。終了後は元のスタイルに戻します。
 */
export async function runTextResizeTest(scale = 2): Promise<ManualAutomationResult[]> {
  const beforeClipped = clippedElements();
  const beforeOverflow = overflowingElements();
  const scrolledBefore = hasHorizontalScroll();
  // 先にすべての文字サイズを読み取ってから書き換えます（親の変更が子の計算値に影響しないように）。
  const targets = Array.from(document.querySelectorAll('body, body *'))
    .filter((el): el is HTMLElement | SVGElement => 'style' in el)
    .map((el) => ({
      el,
      size: parseFloat(getComputedStyle(el).fontSize) || 0,
      value: el.style.getPropertyValue('font-size'),
      priority: el.style.getPropertyPriority('font-size'),
    }))
    .filter(({ size }) => size > 0);
  let clipped: HTMLElement[] = [];
  let overflowing: HTMLElement[] = [];
  let scrolled = false;
  try {
    for (const { el, size } of targets)
      el.style.setProperty('font-size', `${size * scale}px`, 'important');
    await nextFrame();
    clipped = Array.from(clippedElements()).filter((element) => !beforeClipped.has(element));
    overflowing = Array.from(overflowingElements()).filter(
      (element) => !beforeOverflow.has(element) && !clipped.includes(element),
    );
    scrolled = !scrolledBefore && hasHorizontalScroll();
  } finally {
    for (const { el, value, priority } of targets) {
      if (value) el.style.setProperty('font-size', value, priority);
      else el.style.removeProperty('font-size');
    }
  }
  const percent = `${Math.round(scale * 100)}%`;
  const results: ManualAutomationResult[] = [
    {
      id: 'text-resize-clip',
      title: `文字サイズ${percent}（切れ）`,
      status: clipped.length ? 'review' : 'pass',
      evidence: clipped.length
        ? `文字を${percent}にすると、内容が切れて読めなくなる候補を${clipped.length}件検出しました（overflow: hiddenや省略記号）。`
        : `文字を${percent}にしても、明らかに切れる要素は検出されませんでした。`,
      selector: clipped[0] ? uniqueSelector(clipped[0]) : undefined,
    },
    {
      id: 'text-resize-overflow',
      title: `文字サイズ${percent}（はみ出し・重なり）`,
      status: overflowing.length ? 'review' : 'pass',
      evidence: overflowing.length
        ? `文字を${percent}にすると、高さが固定された枠から文字がはみ出す候補を${overflowing.length}件検出しました。周りの内容と重なっていないか確認してください。`
        : `文字を${percent}にしても、枠からはみ出す要素は検出されませんでした。`,
      selector: overflowing[0] ? uniqueSelector(overflowing[0]) : undefined,
    },
  ];
  if (scrolled)
    results.push({
      id: 'text-resize-scroll',
      title: `文字サイズ${percent}（横スクロール）`,
      status: 'info',
      evidence: `文字を${percent}にすると、ページ全体に横スクロールが発生しました。読むために左右へのスクロールが必要になっていないか確認してください（1.4.10）。`,
    });
  return results;
}
