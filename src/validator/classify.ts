import type { ValidatorMessage, ValidatorTarget } from '../types/validator';

/**
 * W3C検査の結果の分類。
 * - a11y: アクセシビリティに影響しうるもの（idの重複、不正な入れ子、ARIAの誤りなど）
 * - modern: 新しい仕様のため、検証サービスが未対応で誤検出している可能性があるもの
 * - vendor: ベンダープレフィックス（ブラウザ独自の拡張）のため指摘されているもの
 * - syntax: 文法だけの問題（WCAG 2.2では4.1.1が削除され、文法の誤り自体は不適合ではありません）
 */
export type MessageClass = 'a11y' | 'modern' | 'vendor' | 'syntax';

export const CLASS_LABELS: Record<MessageClass, string> = {
  a11y: 'アクセシビリティに影響しうる',
  modern: '新しい仕様（誤検出の可能性）',
  vendor: 'ベンダー拡張（誤検出の可能性）',
  syntax: '文法のみ',
};

export const CLASS_NOTES: Record<MessageClass, string> = {
  a11y: '支援技術が要素の関係や名前を正しく伝えられなくなる可能性があります。優先して確認してください。',
  modern:
    '比較的新しい仕様の書き方です。検証サービスが対応していないため指摘されている可能性があります。対象のブラウザで動作していれば、修正の必要はないことがあります。',
  vendor:
    'ブラウザ独自の拡張（-webkit-など）のため、検証サービスでは扱えずに指摘されています。標準のプロパティも併記していれば、通常は問題ありません。',
  syntax:
    '文法上の指摘です。WCAG 2.2では4.1.1（構文解析）が削除されたため、それだけではアクセシビリティの不適合にはなりません。',
};

/** 検証サービスが未対応のことがある、新しいCSSの書き方 */
const MODERN_CSS_TOKENS = [
  ':has(',
  ':is(',
  ':where(',
  ':focus-visible',
  ':user-invalid',
  ':user-valid',
  '@container',
  '@layer',
  '@property',
  '@scope',
  '@starting-style',
  'selector(',
  'container-type',
  'container-name',
  'aspect-ratio',
  'accent-color',
  'text-wrap',
  'text-underline-offset',
  'text-decoration-thickness',
  'content-visibility',
  'overscroll-behavior',
  'scrollbar-gutter',
  'scrollbar-color',
  'scrollbar-width',
  'backdrop-filter',
  'field-sizing',
  'anchor-name',
  'position-anchor',
  'view-transition',
  'inset-inline',
  'inset-block',
  'margin-inline',
  'margin-block',
  'padding-inline',
  'padding-block',
  'block-size',
  'inline-size',
  'color-mix(',
  'oklch(',
  'oklab(',
  'lch(',
  'lab(',
  'light-dark(',
  'clamp(',
  'min(',
  'max(',
  'round(',
  'var(--',
];
const MODERN_CSS_UNIT = /\d(?:[sld]v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max)|r?lh)\b/i;
/** CSSのネスト（セレクターの先頭や区切りの後の「&」） */
const CSS_NESTING = /(^|[\s,{(:])&/m;
const VENDOR_PREFIX = /(^|[^a-z-])-(webkit|moz|ms|o)-/i;

/** 検証サービスが未対応のことがある、新しいHTMLの属性・要素 */
const MODERN_HTML_NAMES = [
  'popover',
  'popovertarget',
  'popovertargetaction',
  'inert',
  'closedby',
  'command',
  'commandfor',
  'fetchpriority',
  'blocking',
  'shadowrootmode',
  'shadowrootdelegatesfocus',
  'writingsuggestions',
  'search',
];

/** アクセシビリティに影響しうるHTMLの指摘 */
const A11Y_PATTERNS = [
  /duplicate id/i,
  /aria-/i,
  /attribute “?role/i,
  /bad value .* for attribute “?role/i,
  /must not appear as a descendant of/i,
  /not allowed as child of element “?(?:ul|ol|dl|menu|table|thead|tbody|tfoot|tr|select|datalist|optgroup|fieldset|label|button|a|summary|details|figure|picture)\b/i,
  /is missing a required instance of child element/i,
  /stray end tag|unclosed element|seen, but there were open elements|no “?[a-z0-9]+”? element in scope/i,
  /“?img”? element must have an “?alt|element “?img”? must have an “?alt/i,
  /“?for”? attribute of the “?label/i,
  /empty heading/i,
  /“?lang”? attribute|appears to be written in/i,
  /must point to an element in the same document|must refer to/i,
  /accessible name/i,
];

/** W3C検査の結果を、アクセシビリティへの影響や誤検出の可能性で分類します。 */
export function classifyMessage(
  target: ValidatorTarget,
  message: Pick<ValidatorMessage, 'type' | 'message' | 'extract'>,
): MessageClass | undefined {
  const text = `${message.message}\n${message.extract ?? ''}`;
  const lower = text.toLowerCase();
  if (target === 'css') {
    if (VENDOR_PREFIX.test(text)) return 'vendor';
    if (
      MODERN_CSS_TOKENS.some((token) => lower.includes(token)) ||
      MODERN_CSS_UNIT.test(text) ||
      CSS_NESTING.test(message.extract ?? '')
    )
      return 'modern';
    return message.type === 'info' ? undefined : 'syntax';
  }
  if (MODERN_HTML_NAMES.some((name) => lower.includes(`“${name}”`))) return 'modern';
  if (A11Y_PATTERNS.some((pattern) => pattern.test(message.message))) return 'a11y';
  return message.type === 'info' ? undefined : 'syntax';
}
