import type {
  ErrorMessageCandidate,
  HeadingCandidate,
  ImageCandidate,
  LanguageBlock,
  LanguageCollection,
  LinkCandidate,
} from '../types/ai';
import { accessibleName, isHiddenFromAT } from '../rules/helpers';
import { uniqueSelector } from './selector';

const clip = (value: string | null | undefined, length: number) =>
  (value ?? '').replace(/\s+/g, ' ').trim().slice(0, length);

const CONTEXT_BLOCK = 'p,li,td,th,dd,figure,blockquote,section,article';

/** 要素を含む段落などの周辺テキスト。 */
function contextOf(element: Element, length: number) {
  const block = element.parentElement?.closest(CONTEXT_BLOCK) ?? element.parentElement;
  return clip(block?.textContent, length);
}

const isHeading = (element: Element) =>
  /^h[1-6]$/.test(element.localName) || element.getAttribute('role') === 'heading';

/** alt属性を持つ画像（alt未指定は独自ルールで検出済みのため対象外）。 */
export function collectImages(limit = 20): ImageCandidate[] {
  const out: ImageCandidate[] = [];
  for (const img of Array.from(document.querySelectorAll<HTMLImageElement>('img[alt]'))) {
    if (out.length >= limit) break;
    if (isHiddenFromAT(img)) continue;
    const src = img.currentSrc || img.src;
    if (!src) continue;
    const rect = img.getBoundingClientRect();
    const width = Math.round(rect.width || img.width);
    const height = Math.round(rect.height || img.height);
    // 計測用の1px画像などは判定対象外にします。
    if (width && height && (width < 16 || height < 16)) continue;
    const control = img.closest('a[href],button,[role="button"],[role="link"]');
    const figure = img.closest('figure');
    const role: ImageCandidate['role'] = control
      ? control.localName === 'a' || control.getAttribute('role') === 'link'
        ? 'link'
        : 'button'
      : figure
        ? 'figure'
        : 'image';
    const caption = figure?.querySelector('figcaption')?.textContent;
    const context = [
      control ? `リンク・ボタン全体の名前: ${clip(accessibleName(control), 100)}` : '',
      caption ? `キャプション: ${clip(caption, 120)}` : '',
      `周辺のテキスト: ${contextOf(img, 200) || '(なし)'}`,
    ]
      .filter(Boolean)
      .join(' / ');
    out.push({
      selector: uniqueSelector(img),
      html: img.outerHTML.slice(0, 1000),
      src,
      alt: img.getAttribute('alt') ?? '',
      role,
      context,
      width,
      height,
    });
  }
  return out;
}

function displayHref(link: HTMLAnchorElement) {
  try {
    const url = new URL(link.href);
    return url.origin === location.origin ? `${url.pathname}${url.search}${url.hash}` : url.href;
  } catch {
    return link.getAttribute('href') ?? '';
  }
}

export function collectLinks(limit = 60): LinkCandidate[] {
  const seen = new Set<string>();
  const out: LinkCandidate[] = [];
  for (const link of Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
    if (out.length >= limit) break;
    if (isHiddenFromAT(link)) continue;
    const name = clip(accessibleName(link), 120);
    if (!name) continue;
    const href = displayHref(link);
    const key = `${name}|${href}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      selector: uniqueSelector(link),
      html: link.outerHTML.slice(0, 1000),
      name,
      href,
      context: contextOf(link, 160),
    });
  }
  return out;
}

/** 見出しの直後に続く内容（次の見出しまで）。 */
function followingText(heading: Element, length: number) {
  let text = '';
  let node = heading.nextElementSibling ?? heading.parentElement?.nextElementSibling ?? null;
  while (node && text.length < length) {
    if (isHeading(node) || node.querySelector('h1,h2,h3,h4,h5,h6,[role="heading"]')) break;
    text += ` ${node.textContent ?? ''}`;
    node = node.nextElementSibling;
  }
  return clip(text, length);
}

export function collectHeadings(limit = 30): HeadingCandidate[] {
  const out: HeadingCandidate[] = [];
  for (const heading of Array.from(
    document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]'),
  )) {
    if (out.length >= limit) break;
    if (isHiddenFromAT(heading)) continue;
    const text = clip(accessibleName(heading), 120);
    if (!text) continue;
    const level =
      heading.getAttribute('role') === 'heading'
        ? Number(heading.getAttribute('aria-level')) || 2
        : Number(heading.localName.slice(1));
    out.push({
      selector: uniqueSelector(heading),
      html: heading.outerHTML.slice(0, 1000),
      level,
      text,
      following: followingText(heading, 300),
    });
  }
  return out;
}

const TEXT_BLOCK = 'p,li,h1,h2,h3,h4,h5,h6,td,th,dd,dt,blockquote,figcaption,caption';

/** 言語判定用に、lang属性の指定と本文のテキストを段落単位で集めます。 */
export function collectLanguageBlocks(limit = 150): LanguageCollection {
  const blocks: LanguageBlock[] = [];
  for (const element of Array.from(document.querySelectorAll(TEXT_BLOCK))) {
    if (blocks.length >= limit) break;
    // 入れ子の段落（li内のpなど）は内側だけを対象にして重複を避けます。
    if (element.querySelector(TEXT_BLOCK) || isHiddenFromAT(element)) continue;
    const text = clip(element.textContent, 500);
    if (text.length < 30) continue;
    blocks.push({
      selector: uniqueSelector(element),
      html: element.outerHTML.slice(0, 1000),
      text,
      lang: element.closest('[lang]')?.getAttribute('lang') ?? '',
    });
  }
  const body = document.body as HTMLElement | null;
  return {
    pageLang: document.documentElement.getAttribute('lang') ?? '',
    pageSample: clip(body?.innerText || body?.textContent, 2000),
    blocks,
  };
}

/**
 * 外部CSSのURL（link要素と、読み取れるCSSの@import先）を集めます。
 * 本文はサイドパネル側で取得し、W3C CSS Validatorへ送ります。
 */
export function collectStylesheetLinks(limit = 30): string[] {
  const urls = new Set<string>();
  const add = (href: string | null | undefined) => {
    if (href && /^(https?|file):/.test(href)) urls.add(href);
  };
  document
    .querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet" i][href]')
    .forEach((link) => !link.disabled && add(link.href));
  const visit = (sheet: CSSStyleSheet, depth: number) => {
    add(sheet.href);
    if (depth > 3) return;
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      return; // クロスオリジンのCSSは中身を読めません（URLだけ使います）。
    }
    for (const rule of Array.from(rules)) {
      // CSSRule.IMPORT_RULE（=3）。CSSImportRuleが未定義の環境でも動くよう型番号で判定します。
      const imported = rule.type === 3 ? (rule as CSSImportRule).styleSheet : null;
      if (imported) visit(imported, depth + 1);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) visit(sheet, 0);
  return [...urls].slice(0, limit);
}

/** style要素に書かれたCSS（記述されたままのテキスト）。拡張機能が注入したものは除きます。 */
export function collectInlineStyles(limit = 30): { label: string; text: string }[] {
  return Array.from(document.querySelectorAll('style:not(#__wai_inspector_style__)'))
    .map((style) => style.textContent ?? '')
    .filter((text) => text.trim())
    .slice(0, limit)
    .map((text, index) => ({ label: `<style> ${index + 1}`, text }));
}

const ERROR_SELECTOR =
  '[role="alert"],[aria-live="assertive"],[class*="error" i],[class*="invalid" i],[id*="error" i]';

/**
 * 表示中のエラーメッセージを集めます。
 * aria-invalidな入力欄に関連付けられた説明と、エラーらしい名前・役割を持つ要素が対象です。
 */
export function collectErrorMessages(limit = 20): ErrorMessageCandidate[] {
  const found = new Map<string, ErrorMessageCandidate>();
  const add = (element: Element | null, field: string) => {
    if (!element || isHiddenFromAT(element)) return;
    const text = clip(element.textContent, 200);
    if (!text || found.has(text)) return;
    found.set(text, {
      selector: uniqueSelector(element),
      html: element.outerHTML.slice(0, 500),
      text,
      field,
    });
  };
  document.querySelectorAll('[aria-invalid="true"]').forEach((control) => {
    const field = accessibleName(control);
    for (const attr of ['aria-errormessage', 'aria-describedby'])
      control
        .getAttribute(attr)
        ?.split(/\s+/)
        .forEach((id) => add(id ? document.getElementById(id) : null, field));
  });
  document.querySelectorAll(ERROR_SELECTOR).forEach((element) => {
    // 入力欄そのものや、エラー表示を入れ子に含む大きな枠は除きます。
    if (element.matches('input,select,textarea,form,body,html')) return;
    if (element.querySelector(ERROR_SELECTOR)) return;
    const control = element
      .closest('label,div,li,p,fieldset')
      ?.querySelector('input,select,textarea');
    add(element, control ? accessibleName(control) : '');
  });
  return [...found.values()].slice(0, limit);
}
