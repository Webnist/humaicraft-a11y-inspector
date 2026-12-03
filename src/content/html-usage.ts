import { uniqueSelector } from './selector';

/** ページで使われているHTMLの要素・属性・属性値（Baselineの確認用に集計したもの） */
export interface HtmlUsage {
  element: string;
  attribute?: string;
  value?: string;
  count: number;
  /** 最初に見つかった要素のセレクター（ハイライト用） */
  selector: string;
}

/** 値がキーワードで、値ごとに対応状況が違うことのある属性 */
const VALUE_ATTRIBUTES = new Set([
  'type',
  'rel',
  'sandbox',
  'allow',
  'loading',
  'decoding',
  'fetchpriority',
  'autocomplete',
  'inputmode',
  'enterkeyhint',
  'popover',
  'popovertargetaction',
  'contenteditable',
  'referrerpolicy',
  'crossorigin',
  'as',
  'method',
  'target',
  'dir',
  'closedby',
  'command',
  'blocking',
  'hidden',
  'shadowrootmode',
  'http-equiv',
  'name',
  'capture',
  'kind',
  'preload',
  'translate',
  'spellcheck',
  'autocapitalize',
  'wrap',
]);
/** 空白区切りで複数の値を書ける属性 */
const TOKEN_LIST_ATTRIBUTES = new Set(['rel', 'sandbox', 'blocking']);
/** 属性名だけでは機能が判断できない、または対象外の属性 */
const SKIPPED_ATTRIBUTE = /^(?:class|id|style|data-.*|aria-.*|on.*|xmlns(?::.*)?)$/;
const KEYWORD = /^[a-z][a-z0-9-]{0,39}$/;

function valuesOf(attribute: string, value: string): string[] {
  if (!VALUE_ATTRIBUTES.has(attribute)) return [];
  const lower = value.trim().toLowerCase();
  const tokens =
    attribute === 'allow'
      ? // 「camera 'self'; fullscreen」のような指定から機能名だけを取り出します。
        lower.split(';').map((part) => part.trim().split(/\s+/)[0] ?? '')
      : TOKEN_LIST_ATTRIBUTES.has(attribute)
        ? lower.split(/\s+/)
        : [lower];
  return [...new Set(tokens.filter((token) => KEYWORD.test(token)))];
}

/** 拡張機能が注入した要素（ハイライトや文字間隔の検査用のstyleなど） */
const isOwnElement = (element: Element) =>
  element.id.startsWith('__wai_') ||
  Array.from(element.classList).some((name) => name.startsWith('__wai_'));

/**
 * ページ（現在のDOM）で使われている要素・属性・属性値を数えます。
 * カスタム要素（名前に「-」を含むもの）は対象外です。
 */
export function collectHtmlUsage(root: Document = document, limit = 20000): HtmlUsage[] {
  const found = new Map<string, HtmlUsage>();
  const add = (element: Element, name: string, attribute?: string, value?: string) => {
    const key = [name, attribute ?? '', value ?? ''].join('|');
    const existing = found.get(key);
    if (existing) existing.count += 1;
    else
      found.set(key, {
        element: name,
        ...(attribute ? { attribute } : {}),
        ...(value ? { value } : {}),
        count: 1,
        selector: uniqueSelector(element),
      });
  };
  const elements = Array.from(root.getElementsByTagName('*')).slice(0, limit);
  for (const element of elements) {
    if (isOwnElement(element)) continue;
    const name = element.localName.toLowerCase();
    if (name.includes('-') || element.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
    add(element, name);
    for (const { name: attributeName, value } of Array.from(element.attributes)) {
      const attribute = attributeName.toLowerCase();
      if (SKIPPED_ATTRIBUTE.test(attribute)) continue;
      add(element, name, attribute);
      for (const token of valuesOf(attribute, value)) add(element, name, attribute, token);
    }
  }
  return [...found.values()];
}
