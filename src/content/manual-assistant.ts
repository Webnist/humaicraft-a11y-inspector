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

/** 文字間隔の変更を適用中ならtrue（ボタンの表示をページの状態に合わせるため）。 */
export const isTextSpacingApplied = () => !!document.getElementById(TEXT_SPACING_STYLE_ID);

/**
 * 1.4.12 テキストの間隔: 文字間隔の変更を適用し、新たに切れる要素を検出します。
 * onがtrueなら適用したままにし（目視で確認できるように）、falseなら元に戻します。
 */
export async function setTextSpacing(on: boolean): Promise<ManualAutomationResult[]> {
  document.getElementById(TEXT_SPACING_STYLE_ID)?.remove();
  if (!on) return [];
  // 変更前から切れている要素（カルーセル等）は除外し、変更によって新たに切れた要素だけを数えます。
  const before = clippedElements();
  const style = document.createElement('style');
  style.id = TEXT_SPACING_STYLE_ID;
  style.textContent = TEXT_SPACING_CSS;
  document.documentElement.append(style);
  await nextFrame();
  const clipped = Array.from(clippedElements()).filter((element) => !before.has(element));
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

/** 文字間隔を変更して検出し、すぐ元に戻します。 */
export async function runTextSpacingTest(): Promise<ManualAutomationResult[]> {
  try {
    return await setTextSpacing(true);
  } finally {
    await setTextSpacing(false);
  }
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

interface ResizedStyle {
  el: HTMLElement | SVGElement;
  value: string;
  priority: string;
}
/** 文字サイズを変更した要素と、変更前のインラインスタイル（元に戻すため） */
let resized: ResizedStyle[] | null = null;

/** 文字サイズの変更を適用中ならtrue。 */
export const isTextResized = () => resized !== null;

/** 文字サイズの変更を元に戻します。 */
export function restoreTextResize() {
  for (const { el, value, priority } of resized ?? []) {
    if (value) el.style.setProperty('font-size', value, priority);
    else el.style.removeProperty('font-size');
  }
  resized = null;
}

/**
 * 1.4.4 テキストのサイズ変更: すべての要素の文字サイズを2倍にし、
 * 新たに切れる・はみ出す要素を検出します。onがtrueなら変更したままにし（目視で確認できるように）、
 * falseなら元のスタイルに戻します。適用後に追加された要素は対象になりません。
 */
export async function setTextResize(on: boolean, scale = 2): Promise<ManualAutomationResult[]> {
  restoreTextResize();
  if (!on) return [];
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
  resized = targets.map(({ el, value, priority }) => ({ el, value, priority }));
  for (const { el, size } of targets)
    el.style.setProperty('font-size', `${size * scale}px`, 'important');
  await nextFrame();
  const clipped = Array.from(clippedElements()).filter((element) => !beforeClipped.has(element));
  const overflowing = Array.from(overflowingElements()).filter(
    (element) => !beforeOverflow.has(element) && !clipped.includes(element),
  );
  const scrolled = !scrolledBefore && hasHorizontalScroll();
  return textResizeResults(scale, clipped, overflowing, scrolled);
}

/** 文字サイズを変更して検出し、すぐ元に戻します。 */
export async function runTextResizeTest(scale = 2): Promise<ManualAutomationResult[]> {
  try {
    return await setTextResize(true, scale);
  } finally {
    restoreTextResize();
  }
}

function textResizeResults(
  scale: number,
  clipped: HTMLElement[],
  overflowing: HTMLElement[],
  scrolled: boolean,
): ManualAutomationResult[] {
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

/** 拡大前に切れていた要素（拡大によって新たに切れた要素だけを数えるため） */
let zoomBaseline: Set<HTMLElement> | null = null;

/** ページを拡大する前の状態を記録します。 */
export function recordZoomBaseline() {
  zoomBaseline = clippedElements();
}

/** スクロールできる枠の中にある要素か（その枠の中で読めるため、画面外とはみなしません）。 */
function insideScrollContainer(element: HTMLElement) {
  for (
    let parent = element.parentElement;
    parent && parent !== document.body;
    parent = parent.parentElement
  ) {
    const { overflowX } = getComputedStyle(parent);
    if (overflowX === 'auto' || overflowX === 'scroll') return true;
  }
  return false;
}

/**
 * 1.4.4 テキストのサイズ変更（ブラウザの拡大）: ページを拡大した状態で、
 * 新たに切れた要素、画面の右にはみ出した要素、固定表示の要素が画面を覆う割合、横スクロールを調べます。
 * 拡大はサイドパネル側（chrome.tabs.setZoom）で行い、反映を待ってから調べます。
 */
export async function runZoomCheck(zoom: number, delay = 300): Promise<ManualAutomationResult[]> {
  // 拡大後の再レイアウト（resize）を待ちます。
  await new Promise((resolve) => setTimeout(resolve, delay));
  await nextFrame();
  const before = zoomBaseline ?? new Set<HTMLElement>();
  zoomBaseline = null;
  const width = document.documentElement.clientWidth;
  const height = window.innerHeight;
  const clipped = Array.from(clippedElements()).filter((element) => !before.has(element));
  const elements = Array.from(document.querySelectorAll<HTMLElement>('body *'));
  const offscreen = elements.filter((element) => {
    if (
      !element.childNodes.length ||
      ![...element.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
      )
    )
      return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.right > width + 1 && !insideScrollContainer(element);
  });
  // 固定表示（fixed、上端に張り付いたsticky）の要素が画面の高さを覆う割合。入れ子は外側だけ数えます。
  const pinned = elements.filter((element) => {
    const { position, display, visibility } = getComputedStyle(element);
    if (display === 'none' || visibility === 'hidden') return false;
    if (position === 'fixed') return true;
    return position === 'sticky' && element.getBoundingClientRect().top <= 1;
  });
  const outer = pinned.filter(
    (element) => !pinned.some((other) => other !== element && other.contains(element)),
  );
  const covered = outer.reduce((sum, element) => {
    const rect = element.getBoundingClientRect();
    return sum + Math.max(0, Math.min(rect.bottom, height) - Math.max(rect.top, 0));
  }, 0);
  const ratio = height ? Math.min(1, covered / height) : 0;
  const percent = `${Math.round(zoom * 100)}%`;
  const results: ManualAutomationResult[] = [
    {
      id: 'zoom-clip',
      title: `拡大${percent}（切れ）`,
      status: clipped.length ? 'review' : 'pass',
      evidence: clipped.length
        ? `${percent}に拡大すると、内容が切れて読めなくなる候補を${clipped.length}件検出しました。`
        : `${percent}に拡大しても、明らかに切れる要素は検出されませんでした。`,
      selector: clipped[0] ? uniqueSelector(clipped[0]) : undefined,
    },
    {
      id: 'zoom-offscreen',
      title: `拡大${percent}（画面外へのはみ出し）`,
      status: offscreen.length ? 'review' : 'pass',
      evidence: offscreen.length
        ? `${percent}に拡大すると、表示幅（${width}px）の右へはみ出す文字を含む要素が${offscreen.length}件あります。横にスクロールしないと読めない、または読めなくなっていないか確認してください。`
        : `${percent}に拡大しても（表示幅 ${width}px）、画面の右へはみ出す文字は検出されませんでした。`,
      selector: offscreen[0] ? uniqueSelector(offscreen[0]) : undefined,
    },
    {
      id: 'zoom-fixed',
      title: `拡大${percent}（固定表示の要素）`,
      status: ratio > 0.3 ? 'review' : 'pass',
      evidence: outer.length
        ? `固定表示の要素（ヘッダー・バナーなど）が画面の高さの約${Math.round(ratio * 100)}%を覆っています。${ratio > 0.3 ? '本文を読める範囲が狭くなっていないか確認してください。' : ''}`
        : '固定表示の要素はありません。',
      selector: outer[0] && ratio > 0.3 ? uniqueSelector(outer[0]) : undefined,
    },
  ];
  if (hasHorizontalScroll())
    results.push({
      id: 'zoom-scroll',
      title: `拡大${percent}（横スクロール）`,
      status: 'info',
      evidence: `${percent}に拡大すると、ページ全体に横スクロールが発生します（文書幅 ${document.documentElement.scrollWidth}px / 表示幅 ${width}px）。`,
    });
  return results;
}
