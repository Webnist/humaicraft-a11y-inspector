import type { ReadingItem } from '../types/ai';
import { accessibleName, explicitName, isHiddenFromAT } from '../rules/helpers';
import { uniqueSelector } from './selector';

/**
 * スクリーンリーダーのブラウズモードを簡略化して、ページをDOM順の読み上げ文に変換します。
 * 実際の読み上げソフト（NVDA・VoiceOver等）の言い回しや区切り方とは異なる場合があります。
 */

const normalize = (value: string | null | undefined) => (value ?? '').replace(/\s+/g, ' ').trim();
const SKIP = new Set(['script', 'style', 'template', 'noscript', 'head', 'meta', 'link', 'title']);
const BLOCK = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'caption',
  'dd',
  'details',
  'dialog',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'legend',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'td',
  'th',
  'tr',
  'ul',
]);

interface Description {
  kind: string;
  speech?: string;
  unnamed?: boolean;
  /** 子孫も読み上げるか（リスト・表・ランドマーク等） */
  descend?: boolean;
  /** 読み上げない（装飾画像等） */
  skip?: boolean;
}

const ROLE_LANDMARKS: Record<string, string> = {
  navigation: 'ナビゲーション',
  main: 'メイン',
  banner: 'バナー',
  contentinfo: 'コンテンツ情報',
  complementary: '補足',
  search: '検索',
  form: 'フォーム',
  region: '領域',
};

function landmarkOf(el: Element): string | undefined {
  const role = el.getAttribute('role');
  if (role) return ROLE_LANDMARKS[role];
  const sectioning = 'article,aside,main,nav,section';
  switch (el.localName) {
    case 'nav':
      return 'ナビゲーション';
    case 'main':
      return 'メイン';
    case 'aside':
      return '補足';
    case 'search':
      return '検索';
    case 'header':
      return el.parentElement?.closest(sectioning) ? undefined : 'バナー';
    case 'footer':
      return el.parentElement?.closest(sectioning) ? undefined : 'コンテンツ情報';
    case 'section':
      return explicitName(el) ? '領域' : undefined;
    case 'form':
      return explicitName(el) ? 'フォーム' : undefined;
    default:
      return undefined;
  }
}

const fileName = (url: string | null) => {
  if (!url) return '';
  try {
    return decodeURIComponent(new URL(url, location.href).pathname.split('/').pop() ?? '');
  } catch {
    return url;
  }
};

function states(el: Element) {
  const out: string[] = [];
  const expanded = el.getAttribute('aria-expanded');
  if (expanded === 'true') out.push('展開');
  if (expanded === 'false') out.push('折りたたみ');
  if (el.getAttribute('aria-pressed') === 'true') out.push('押されています');
  const popup = el.getAttribute('aria-haspopup');
  if (popup && popup !== 'false') out.push('ポップアップあり');
  if (el.getAttribute('aria-current') && el.getAttribute('aria-current') !== 'false')
    out.push('現在の項目');
  if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true')
    out.push('無効');
  return out;
}

const join = (...parts: (string | undefined | false)[]) => parts.filter(Boolean).join(' ');

function control(el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): Description {
  const name = accessibleName(el);
  const label = name || '（ラベルなし）';
  const extra = [
    (el.required || el.getAttribute('aria-required') === 'true') && '必須',
    el.getAttribute('aria-invalid') === 'true' && '無効な入力',
    el.disabled && '無効',
  ];
  const type = el.localName === 'input' ? (el as HTMLInputElement).type : el.localName;
  let speech: string;
  if (type === 'checkbox')
    speech = join(
      'チェックボックス',
      label,
      (el as HTMLInputElement).checked ? 'チェックあり' : 'チェックなし',
    );
  else if (type === 'radio')
    speech = join('ラジオボタン', label, (el as HTMLInputElement).checked ? '選択' : '未選択');
  else if (type === 'select') {
    const select = el as HTMLSelectElement;
    speech = join('コンボボックス', label, normalize(select.selectedOptions[0]?.textContent));
  } else if (type === 'textarea') speech = join(label, '編集 複数行');
  else if (type === 'range') speech = join('スライダー', label, el.value);
  else speech = join(label, '編集', type === 'password' && 'パスワード');
  return { kind: 'control', speech: join(speech, ...extra), unnamed: !name };
}

function describe(el: Element): Description | null {
  const tag = el.localName;
  const role = el.getAttribute('role');
  if (role === 'presentation' || role === 'none')
    return tag === 'img' || tag === 'svg' ? { kind: 'image', skip: true } : null;

  if (/^h[1-6]$/.test(tag) || role === 'heading') {
    const level = Number(el.getAttribute('aria-level')) || Number(tag.slice(1)) || 2;
    const name = accessibleName(el);
    return {
      kind: 'heading',
      speech: `見出しレベル${level} ${name || '（空の見出し）'}`,
      unnamed: !name,
    };
  }
  if ((tag === 'a' && el.hasAttribute('href')) || role === 'link') {
    const name = accessibleName(el);
    return {
      kind: 'link',
      speech: join(
        'リンク',
        name || `（名前なし: ${fileName(el.getAttribute('href')) || 'リンク先不明'}）`,
        ...states(el),
      ),
      unnamed: !name,
    };
  }
  const inputType = tag === 'input' ? (el as HTMLInputElement).type : '';
  if (inputType === 'hidden') return { kind: 'control', skip: true };
  if (
    tag === 'button' ||
    role === 'button' ||
    ['submit', 'button', 'reset', 'image'].includes(inputType)
  ) {
    const name = accessibleName(el);
    return {
      kind: 'button',
      speech: join('ボタン', name || '（名前なし）', ...states(el)),
      unnamed: !name,
    };
  }
  if (tag === 'img' || role === 'img' || tag === 'svg') {
    const name = accessibleName(el);
    if (tag === 'img' && el.getAttribute('alt') === '' && !name)
      return { kind: 'image', skip: true };
    if (tag === 'svg' && role !== 'img' && !name) return { kind: 'image', skip: true };
    if (!name && tag === 'img')
      return {
        kind: 'image',
        speech: `画像（代替テキストなし: ${fileName(el.getAttribute('src')) || 'ファイル名不明'}）`,
        unnamed: true,
      };
    return { kind: 'image', speech: `画像 ${name || '（名前なし）'}`, unnamed: !name };
  }
  if (tag === 'input' || tag === 'select' || tag === 'textarea')
    return control(el as HTMLInputElement);
  if (tag === 'iframe') {
    const title = normalize(el.getAttribute('title'));
    return { kind: 'frame', speech: `フレーム ${title || '（タイトルなし）'}`, unnamed: !title };
  }
  if (tag === 'video' || tag === 'audio') {
    const name = explicitName(el) || normalize(el.getAttribute('title'));
    return { kind: 'media', speech: join(tag === 'video' ? '動画' : '音声', name) };
  }
  if (tag === 'hr') return { kind: 'separator', speech: '区切り線' };
  if (tag === 'ul' || tag === 'ol' || role === 'list') {
    const count = el.querySelectorAll(':scope > li, :scope > [role="listitem"]').length;
    return { kind: 'list', speech: `リスト ${count}項目`, descend: true };
  }
  if (tag === 'table' || role === 'table' || role === 'grid') {
    const rows = Array.from((el as HTMLTableElement).rows ?? []);
    const columns = Math.max(0, ...rows.map((row) => row.cells.length));
    const caption = normalize((el as HTMLTableElement).caption?.textContent) || explicitName(el);
    return {
      kind: 'table',
      speech: join('表', rows.length ? `${rows.length}行 ${columns}列` : '', caption),
      descend: true,
    };
  }
  if (tag === 'dialog' || role === 'dialog' || role === 'alertdialog')
    return { kind: 'dialog', speech: join('ダイアログ', explicitName(el)), descend: true };
  const landmark = landmarkOf(el);
  if (landmark)
    return {
      kind: 'landmark',
      speech: join(`${landmark} ランドマーク`, explicitName(el)),
      descend: true,
    };
  return null;
}

/** 読み上げを、ページ内の行（DOM順）として集めます。 */
export function collectReadingOrder(limit = 400): ReadingItem[] {
  const items: ReadingItem[] = [];
  const pinnedCache = new Map<Element, boolean>();
  const isPinned = (el: Element | null): boolean => {
    if (!el || el === document.body) return false;
    const cached = pinnedCache.get(el);
    if (cached !== undefined) return cached;
    const position = getComputedStyle(el).position;
    const value = position === 'fixed' || position === 'sticky' || isPinned(el.parentElement);
    pinnedCache.set(el, value);
    return value;
  };
  const push = (el: Element, kind: string, speech: string, unnamed = false) => {
    if (items.length >= limit) return;
    const rect = el.getBoundingClientRect();
    items.push({
      selector: uniqueSelector(el),
      html: el.outerHTML.slice(0, 300),
      kind,
      speech,
      unnamed: unnamed || undefined,
      top: Math.round(rect.top + window.scrollY),
      left: Math.round(rect.left + window.scrollX),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      pinned: isPinned(el) || undefined,
    });
  };
  let buffer = '';
  let bufferOwner: Element | null = null;
  const flush = () => {
    const text = normalize(buffer);
    if (text && bufferOwner) push(bufferOwner, 'text', text);
    buffer = '';
    bufferOwner = null;
  };
  const visit = (node: Node, block: Element) => {
    if (items.length >= limit) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.textContent ?? '';
      if (!value.trim()) {
        if (value) buffer += ' ';
        return;
      }
      if (bufferOwner && bufferOwner !== block) flush();
      bufferOwner = block;
      buffer += value;
      return;
    }
    if (!(node instanceof Element) || SKIP.has(node.localName) || isHiddenFromAT(node)) return;
    const description = describe(node);
    if (description?.skip) return;
    if (description?.speech) {
      flush();
      push(node, description.kind, description.speech, description.unnamed);
      if (!description.descend) return;
    }
    const isBlock = BLOCK.has(node.localName) || !!description?.descend;
    if (isBlock) flush();
    for (const child of Array.from(node.childNodes)) visit(child, isBlock ? node : block);
    if (isBlock) flush();
  };
  if (document.body) visit(document.body, document.body);
  flush();
  return items;
}
