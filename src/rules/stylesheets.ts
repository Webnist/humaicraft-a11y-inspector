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

/** 絶対値の長さをpxに換算します（rem・emは既定の16pxで換算）。換算できなければundefined。 */
export function lengthToPx(value: string): number | undefined {
  const match = value.trim().match(/^(-?\d*\.?\d+)(px|pt|rem|em)$/i);
  if (!match) return undefined;
  const number = parseFloat(match[1]);
  const unit = match[2].toLowerCase();
  return unit === 'px' ? number : unit === 'pt' ? (number * 4) / 3 : number * 16;
}

/** 値に含まれる関数（clamp・minなど）の引数を、括弧の入れ子を考慮して取り出します。 */
export function functionArgs(value: string, name: string): string[][] {
  const out: string[][] = [];
  const pattern = new RegExp(`\\b${name}\\(`, 'gi');
  let found: RegExpExecArray | null;
  while ((found = pattern.exec(value))) {
    const args: string[] = [];
    let depth = 0;
    let current = '';
    for (let i = found.index + found[0].length; i < value.length; i++) {
      const char = value[i];
      if (char === '(') depth += 1;
      if (char === ')' && depth-- === 0) break;
      if (char === ',' && depth === 0) {
        args.push(current.trim());
        current = '';
      } else current += char;
    }
    args.push(current.trim());
    out.push(args);
  }
  return out;
}

/**
 * 画面幅で変わる文字サイズに、200%まで届かない上限が付いているか（例: clamp(16px, 2vw, 20px)、min(4vw, 24px)）。
 * 拡大すると画面幅（CSS px）が狭くなるため、上限・画面幅の値で頭打ちになり200%まで大きくなりません。
 */
export function cappedFontSize(d: Map<string, string>): string | undefined {
  for (const value of [d.get('font-size'), d.get('font')]) {
    if (!value || !VIEWPORT_UNIT.test(value)) continue;
    for (const [min, preferred, max] of functionArgs(value, 'clamp')) {
      if (!preferred || !VIEWPORT_UNIT.test(preferred)) continue;
      const low = lengthToPx(min ?? '');
      const high = lengthToPx(max ?? '');
      if (low && high && high < low * 2) return value;
    }
    for (const args of functionArgs(value, 'min'))
      // min(4vw, 24px): 小さな画面幅では画面幅だけで決まり、拡大すると文字が小さくなります。
      if (args.some((arg) => VIEWPORT_UNIT.test(arg)) && args.every((arg) => !/r?em\b/i.test(arg)))
        return value;
  }
  return undefined;
}

/** -webkit-text-size-adjust: none（スマートフォン等の文字サイズ調整を無効にする指定） */
export function disablesTextSizeAdjust(d: Map<string, string>): string | undefined {
  for (const name of ['-webkit-text-size-adjust', 'text-size-adjust', '-moz-text-size-adjust']) {
    const value = d.get(name);
    if (value && /^none$/i.test(value.trim())) return `${name}: ${value}`;
  }
  return undefined;
}

const ROOT_SELECTOR = /^(html|:root)$/i;
const ABSOLUTE_LENGTH = /^-?\d*\.?\d+(px|pt)$/i;

/** html・:rootの文字サイズを絶対値で指定しているか（利用者の文字サイズ設定を無視します）。 */
export function absoluteRootFontSize(selectorText: string, d: Map<string, string>) {
  const value = d.get('font-size');
  if (!value || !ABSOLUTE_LENGTH.test(value.trim())) return undefined;
  return splitSelectorList(selectorText).some((selector) => ROOT_SELECTOR.test(selector.trim()))
    ? value
    : undefined;
}

/**
 * 高さを絶対値で固定し、はみ出した内容を隠しているか（拡大すると文字が切れます）。
 * 1px以下（視覚的に隠すためのスタイル）は対象外です。
 */
export function fixedHeightClip(d: Map<string, string>): string | undefined {
  const overflow = ['overflow', 'overflow-y', 'overflow-block']
    .map((name) => d.get(name) ?? '')
    .some((value) => /\b(hidden|clip)\b/i.test(value));
  if (!overflow) return undefined;
  for (const name of ['height', 'max-height', 'block-size', 'max-block-size']) {
    const value = d.get(name)?.trim();
    if (!value || !ABSOLUTE_LENGTH.test(value)) continue;
    if ((lengthToPx(value) ?? 0) > 1) return `${name}: ${value}`;
  }
  return undefined;
}

/** 1.4.4: 拡大・文字サイズの変更に関わるCSSの指定を検出します。 */
export function inspectTextScaling(collected: CollectedSheets, doc: Document = document) {
  const out: AuditResult[] = [];
  const counts = { capped: 0, adjust: 0, root: 0, height: 0 };
  let absoluteFontRules = 0;
  let absoluteLineHeightRules = 0;
  const examples: string[] = [];
  for (const rule of collected.rules) {
    const d = rule.declarations;
    const fontSize = d.get('font-size')?.trim() ?? '';
    const lineHeight = d.get('line-height')?.trim() ?? '';
    if (ABSOLUTE_LENGTH.test(fontSize)) {
      absoluteFontRules += 1;
      if (examples.length < 5) examples.push(`${rule.selectorText} { font-size: ${fontSize} }`);
    }
    if (ABSOLUTE_LENGTH.test(lineHeight)) absoluteLineHeightRules += 1;

    const capped = cappedFontSize(d);
    if (capped && counts.capped < 10) {
      const element = firstMatch(rule.selectorText, doc);
      if (element) {
        counts.capped += 1;
        out.push(
          cssResult(
            'css-font-size-capped',
            'serious',
            '画面幅で変わる文字サイズの上限が低く、200%まで大きくなりません',
            `「${rule.selectorText}」の文字サイズ（${capped}）は画面幅で変わり、上限が下限の2倍未満、または画面幅だけで決まる範囲があります。` +
              `ブラウザで拡大すると画面幅（CSS px）が狭くなるため、文字が200%まで大きくならない可能性があります。上限を下限の2倍以上にするか、remを加えてください（例: clamp(1rem, 1rem + 1vw, 2.5rem)）。定義元: ${rule.source}`,
            rule.cssText,
            element,
            ['1.4.4'],
          ),
        );
      }
    }

    const adjust = disablesTextSizeAdjust(d);
    if (adjust && counts.adjust < 5) {
      counts.adjust += 1;
      out.push(
        cssResult(
          'css-text-size-adjust-none',
          'review',
          '文字サイズの自動調整を無効にしています',
          `「${rule.selectorText}」の「${adjust}」は、スマートフォンのブラウザなどで利用者が文字サイズを大きくする設定を効かなくする場合があります。` +
            `指定を削除するか「100%」にしてください。定義元: ${rule.source}`,
          rule.cssText,
          firstMatch(rule.selectorText, doc),
          ['1.4.4'],
        ),
      );
    }

    const root = absoluteRootFontSize(rule.selectorText, d);
    if (root && counts.root < 3) {
      counts.root += 1;
      out.push(
        cssResult(
          'css-root-font-size-absolute',
          'review',
          '基準の文字サイズを絶対値で指定しています',
          `「${rule.selectorText}」の文字サイズ（${root}）が絶対値のため、利用者がブラウザで設定した文字サイズ（既定の文字サイズ）が反映されません。` +
            `ブラウザの拡大では大きくなりますが、文字サイズの設定を使う人のために「100%」や「62.5%」などの相対値にしてください。定義元: ${rule.source}`,
          rule.cssText,
          firstMatch(rule.selectorText, doc),
          ['1.4.4'],
        ),
      );
    }

    const height = fixedHeightClip(d);
    if (height && counts.height < 10) {
      const element = firstMatch(rule.selectorText, doc);
      if (element?.textContent?.trim()) {
        counts.height += 1;
        out.push(
          cssResult(
            'css-fixed-height-clip',
            'review',
            '高さを固定して、はみ出した内容を隠しています',
            `「${rule.selectorText}」は高さ（${height}）を固定し、はみ出した内容を隠しています。文字を大きくすると内容が切れて読めなくなる可能性があります。` +
              `min-heightにするか、高さをremで指定してください。「文字サイズ200%」「拡大200%」で実際に確認できます。定義元: ${rule.source}`,
            rule.cssText,
            element,
            ['1.4.4'],
          ),
        );
      }
    }
  }
  if (absoluteFontRules || absoluteLineHeightRules)
    out.push(
      cssResult(
        'css-absolute-font-units',
        'info',
        '文字サイズ・行の高さを絶対値（px・pt）で指定しています',
        `文字サイズの絶対値指定が${absoluteFontRules}件、行の高さの絶対値指定が${absoluteLineHeightRules}件あります。` +
          'ブラウザの拡大では大きくなるためWCAG 1.4.4の不適合ではありませんが、ブラウザの文字サイズ設定を使う人には反映されません。remやem（行の高さは単位なしの数値）での指定をおすすめします。' +
          (examples.length ? ` 例: ${examples.join(' / ')}` : ''),
        examples.join('\n'),
        null,
        // ベストプラクティスのため、達成基準には紐付けません（AI総合検査では「その他」に分類）。
        [],
      ),
    );
  return out;
}

export function inspectStylesheets(doc: Document = document) {
  const collected = collectStylesheets(doc);
  return {
    results: [
      ...inspectFocusStyles(collected, doc),
      ...inspectReducedMotion(collected, doc),
      ...inspectFontSizes(collected, doc),
      ...inspectTextScaling(collected, doc),
    ],
    notices: collected.unreadable
      ? [
          `クロスオリジンのスタイルシート${collected.unreadable}件はブラウザの制限で読み取れないため、CSSルールの検査対象外です。`,
        ]
      : [],
  };
}
