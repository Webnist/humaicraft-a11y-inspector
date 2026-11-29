import type { AuditResult } from '../types/audit';
import { uniqueSelector } from '../content/selector';

/** スタイルシートを走査して得た1件のスタイルルール。 */
interface CollectedRule {
  selectorText: string;
  declarations: Map<string, string>;
  cssText: string;
  source: string;
}

interface CollectedSheets {
  rules: CollectedRule[];
  hasReducedMotionQuery: boolean;
  unreadable: number;
}

type RuleLike = CSSRule & {
  selectorText?: string;
  style?: CSSStyleDeclaration;
  cssRules?: CSSRuleList;
  styleSheet?: CSSStyleSheet | null;
  media?: MediaList;
  conditionText?: string;
};

const OWN_STYLE = /^__wai_/;
let serial = 0;

/** CSSStyleDeclarationを「プロパティ名→値」に変換します（ブラウザ差異に備えcssTextも併用）。 */
export function declarationsOf(style: CSSStyleDeclaration): Map<string, string> {
  const map = new Map<string, string>();
  for (let i = 0; i < style.length; i++) {
    const name = style[i];
    map.set(name, style.getPropertyValue(name).trim());
  }
  for (const part of style.cssText.split(';')) {
    const index = part.indexOf(':');
    if (index < 0) continue;
    const name = part.slice(0, index).trim().toLowerCase();
    const value = part
      .slice(index + 1)
      .replace(/!important/i, '')
      .trim();
    if (name && !map.has(name)) map.set(name, value);
  }
  return map;
}

/** 括弧内のカンマを無視してセレクターリストを分割します。 */
export function splitSelectorList(selectorText: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of selectorText) {
    if (char === '(') depth++;
    if (char === ')') depth = Math.max(0, depth - 1);
    if (char === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function sheetLabel(sheet: CSSStyleSheet): string {
  if (sheet.href) return sheet.href;
  const owner = sheet.ownerNode;
  return owner instanceof Element ? `<${owner.localName}>（インライン）` : 'スタイルシート';
}

export function collectStylesheets(doc: Document = document): CollectedSheets {
  const collected: CollectedSheets = { rules: [], hasReducedMotionQuery: false, unreadable: 0 };
  const visited = new Set<CSSStyleSheet>();

  const walk = (rules: CSSRuleList, source: string) => {
    for (const rule of Array.from(rules) as RuleLike[]) {
      const condition = rule.media?.mediaText ?? rule.conditionText ?? '';
      if (/prefers-reduced-motion/i.test(condition)) collected.hasReducedMotionQuery = true;
      if (rule.styleSheet) visitSheet(rule.styleSheet);
      if (rule.selectorText !== undefined && rule.style)
        collected.rules.push({
          selectorText: rule.selectorText,
          declarations: declarationsOf(rule.style),
          cssText: rule.cssText,
          source,
        });
      // @media・@supports・@layer・@container・CSSネストなどの入れ子ルール
      if (rule.cssRules?.length) walk(rule.cssRules, source);
    }
  };

  const visitSheet = (sheet: CSSStyleSheet) => {
    if (visited.has(sheet)) return;
    visited.add(sheet);
    const owner = sheet.ownerNode;
    if (owner instanceof Element && OWN_STYLE.test(owner.id)) return;
    if (/prefers-reduced-motion/i.test(sheet.media?.mediaText ?? ''))
      collected.hasReducedMotionQuery = true;
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      // CORSヘッダーのないクロスオリジンのスタイルシートは読み取れません。
      collected.unreadable++;
      return;
    }
    walk(rules, sheetLabel(sheet));
  };

  for (const sheet of Array.from(doc.styleSheets)) visitSheet(sheet);
  for (const sheet of doc.adoptedStyleSheets ?? []) visitSheet(sheet);
  return collected;
}

const ZERO = /^0([a-z%]*)?$/i;

/** outlineを消しているか（outline: none / 0 / outline-style: none / outline-width: 0）。 */
export function removesOutline(d: Map<string, string>): boolean {
  const outline = d.get('outline') ?? '';
  return (
    /(^|\s)none(\s|$)/i.test(outline) ||
    /^0([a-z%]*)?(\s|$)/i.test(outline) ||
    d.get('outline-style') === 'none' ||
    ZERO.test(d.get('outline-width') ?? '')
  );
}

const NO_EFFECT =
  /^(none|hidden|initial|unset|inherit|revert|transparent|currentcolor|0|0px|rgba\(0,\s*0,\s*0,\s*0\))$/i;
// 「border: none」「background: none」は複数の個別プロパティに展開されるため、
// 見た目を変えうるプロパティ（色・線種・影など）だけを代わりの表示として扱います。
const INDICATOR_PROPERTIES = [
  /^box-shadow$/,
  /^border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color|-style)?$/,
  /^background(-color|-image)?$/,
  /^color$/,
  /^text-decoration(-line|-color)?$/,
  /^filter$/,
];

/** フォーカスを示す視覚的な変化（outline以外も含む）を指定しているか。 */
export function providesIndicator(d: Map<string, string>): boolean {
  const outlineStyle = d.get('outline-style');
  const hasOutline =
    (d.has('outline') || (outlineStyle !== undefined && outlineStyle !== 'none')) &&
    !removesOutline(d);
  if (hasOutline) return true;
  return Array.from(d).some(([name, value]) => {
    if (!value || NO_EFFECT.test(value)) return false;
    if (!INDICATOR_PROPERTIES.some((pattern) => pattern.test(name))) return false;
    // borderの省略形で線種がnone・hiddenなら線は表示されません。
    if (/^border/.test(name) && /(^|\s)(none|hidden)(\s|$)/i.test(value)) return false;
    return true;
  });
}

const FOCUS_PSEUDO = /:focus(-visible)?(?![-\w])/g;
const NOT_FOCUS_VISIBLE = /:not\(\s*:focus-visible\s*\)/;

/** :focus・:focus-visibleを取り除いた「どの要素のフォーカス表示か」を表すセレクター。 */
export function focusBase(selector: string): string {
  const base = selector.replace(FOCUS_PSEUDO, '').trim();
  return base === '' || base === '*' ? '*' : base;
}

const DYNAMIC_PSEUDO =
  /::?(before|after|marker|placeholder|selection|first-line|first-letter|backdrop|file-selector-button)\b|:(hover|active|focus-visible|focus-within|focus|visited|target)(?![-\w])/g;

/** セレクターに一致する最初の要素（動的擬似クラス・擬似要素を除いて照合）。 */
export function firstMatch(selector: string, doc: Document = document): Element | null {
  const plain = selector.replace(DYNAMIC_PSEUDO, '').trim() || '*';
  try {
    return doc.querySelector(plain);
  } catch {
    return null;
  }
}

function cssResult(
  ruleId: string,
  severity: AuditResult['severity'],
  title: string,
  description: string,
  cssText: string,
  element: Element | null,
  wcag: string[],
): AuditResult {
  return {
    id: `${ruleId}-${serial++}`,
    ruleId,
    category: 'css',
    severity,
    title,
    description,
    wcag,
    selector: element ? uniqueSelector(element) : undefined,
    html: cssText.slice(0, 1000),
  };
}

/** フォーカス表示を消し、代わりの表示も指定していないスタイルルールを検出します。 */
export function inspectFocusStyles(collected: CollectedSheets, doc: Document = document) {
  const out: AuditResult[] = [];
  const focusRules = collected.rules.flatMap((rule) =>
    splitSelectorList(rule.selectorText)
      .filter((selector) => /:focus(-visible)?(?![-\w])/.test(selector))
      .map((selector) => ({ rule, selector, base: focusBase(selector) })),
  );
  // :focus-visibleなど別のルールで表示を補っているセレクター
  const indicated = new Set(
    focusRules
      .filter(
        ({ rule, selector }) =>
          !NOT_FOCUS_VISIBLE.test(selector) && providesIndicator(rule.declarations),
      )
      .map(({ base }) => base),
  );
  const reported = new Set<string>();
  for (const { rule, selector, base } of focusRules) {
    if (!removesOutline(rule.declarations)) continue;
    // :focus:not(:focus-visible) はマウス操作時だけ消す推奨パターン
    if (NOT_FOCUS_VISIBLE.test(selector)) continue;
    if (providesIndicator(rule.declarations) || indicated.has(base)) continue;
    const key = `${rule.source}|${selector}`;
    if (reported.has(key)) continue;
    reported.add(key);
    const element = firstMatch(base, doc);
    out.push(
      cssResult(
        'css-focus-outline-removed',
        element ? 'serious' : 'review',
        'フォーカス表示を消しています',
        `「${selector}」でoutlineを消していますが、box-shadowや枠線などの代わりの表示が見つかりません。キーボード操作時に現在位置が分からなくなります。` +
          `代わりの表示を指定するか、「:focus:not(:focus-visible)」で消す対象をマウス操作時に限定してください。` +
          `${element ? '' : '（現在のページに一致する要素はありません）'} 定義元: ${rule.source}`,
        rule.cssText,
        element,
        ['2.4.7', '2.4.11'],
      ),
    );
  }
  return out;
}

const durations = (value: string) =>
  Array.from(value.matchAll(/(\d*\.?\d+)(ms|s)\b/g)).map(([, n, unit]) =>
    unit === 'ms' ? Number(n) / 1000 : Number(n),
  );

/** アニメーション・長いトランジションを指定しているか。 */
export function animates(d: Map<string, string>): boolean {
  const name = d.get('animation-name') ?? '';
  if (name && name !== 'none') return true;
  const animation = d.get('animation') ?? '';
  if (animation && !/^none(\s|$)/i.test(animation) && !/^(initial|unset|inherit)$/i.test(animation))
    return true;
  const transition = d.get('transition-duration') ?? d.get('transition') ?? '';
  return durations(transition).some((seconds) => seconds > 0.5);
}

/** アニメーションがあるのにprefers-reduced-motionへの対応がないページを検出します。 */
export function inspectReducedMotion(collected: CollectedSheets, doc: Document = document) {
  if (collected.hasReducedMotionQuery) return [];
  const animated = collected.rules
    .filter((rule) => animates(rule.declarations))
    .map((rule) => ({ rule, element: firstMatch(rule.selectorText, doc) }))
    // 使われていないCSSを除外し、ページ内の要素に一致するルールだけを対象にします。
    .filter(({ element }) => element);
  if (!animated.length) return [];
  const examples = animated
    .slice(0, 3)
    .map(({ rule }) => rule.selectorText)
    .join('、');
  return [
    cssResult(
      'css-reduced-motion-missing',
      'review',
      'アニメーションが「視差効果を減らす」設定に対応していません',
      `アニメーションまたは長いトランジションを指定したルールが${animated.length}件ありますが、@media (prefers-reduced-motion: reduce)の指定が見つかりません（例: ${examples}）。` +
        'OSで動きを減らす設定をしている利用者向けに、アニメーションを止めるか控えめにしてください。5秒を超えて自動で動くものは停止手段も必要です。' +
        (collected.unreadable
          ? '（読み取れないクロスオリジンのスタイルシートに対応が書かれている可能性があります）'
          : ''),
      animated[0].rule.cssText,
      animated[0].element,
      ['2.2.2', '2.3.3'],
    ),
  ];
}

const VIEWPORT_UNIT = /\d(?:[sld]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max))\b/i;
const SCALABLE_UNIT = /\d(?:r?em|px|pt|%|ex|ch|rlh|lh)\b/i;

/**
 * 画面・コンテナの幅だけで決まる文字サイズか（例: font-size: 3vw）。
 * ブラウザの拡大では文字が大きくならないため、200%まで拡大できません（WCAG F94）。
 * clamp(1rem, 2vw, 2rem)やcalc(1rem + 1vw)のようにrem等を組み合わせた指定は対象外です。
 */
export function viewportOnlyFontSize(d: Map<string, string>): string | undefined {
  for (const value of [d.get('font-size'), d.get('font')]) {
    if (value && VIEWPORT_UNIT.test(value) && !SCALABLE_UNIT.test(value.replace(/\/[^\s]+/, '')))
      return value;
  }
  return undefined;
}

/** 1.4.4: 画面幅の単位だけで指定した文字サイズを検出します（ページ内の要素に一致するものだけ）。 */
export function inspectFontSizes(collected: CollectedSheets, doc: Document = document) {
  const out: AuditResult[] = [];
  for (const rule of collected.rules) {
    if (out.length >= 10) break;
    const value = viewportOnlyFontSize(rule.declarations);
    if (!value) continue;
    const element = firstMatch(rule.selectorText, doc);
    if (!element) continue;
    out.push(
      cssResult(
        'css-font-size-viewport',
        'serious',
        '文字サイズが画面幅だけで決まり、拡大しても大きくなりません',
        `「${rule.selectorText}」の文字サイズ（${value}）は画面やコンテナの幅だけで決まるため、ブラウザで拡大しても文字が200%まで大きくなりません。` +
          `clamp(1rem, 2vw + 0.5rem, 3rem)のようにremを組み合わせてください。定義元: ${rule.source}`,
        rule.cssText,
        element,
        ['1.4.4'],
      ),
    );
  }
  return out;
}

export function inspectStylesheets(doc: Document = document) {
  const collected = collectStylesheets(doc);
  return {
    results: [
      ...inspectFocusStyles(collected, doc),
      ...inspectReducedMotion(collected, doc),
      ...inspectFontSizes(collected, doc),
    ],
    notices: collected.unreadable
      ? [
          `クロスオリジンのスタイルシート${collected.unreadable}件はブラウザの制限で読み取れないため、CSSルールの検査対象外です。`,
        ]
      : [],
  };
}
