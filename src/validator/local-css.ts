import { generate, lexer, parse, walk, type CssNode, type Declaration } from 'css-tree';
import type { ValidatorMessage } from '../types/validator';

/** ブラウザが受け付けるかの判定（CSS.supports）。テストでは差し替えます。 */
export interface BrowserSupport {
  declaration: (property: string, value: string) => boolean;
  selector: (selector: string) => boolean;
}

export const browserSupport: BrowserSupport = {
  declaration: (property, value) => {
    try {
      return CSS.supports(property, value);
    } catch {
      return false;
    }
  },
  selector: (selector) => {
    try {
      return CSS.supports(`selector(${selector})`);
    } catch {
      // selector()に対応していない古いブラウザでは判定しません。
      return true;
    }
  },
};

const MAX_MESSAGES = 300;

/** 抜粋の書式はW3C CSS検査の結果（normalizeCssValidatorResponse）に合わせます。 */
const extractOf = (selector: string | undefined, line: number | undefined, code: string) =>
  [selector ? `セレクター: ${selector}` : '', `${line ?? '-'}行目: ${code}`]
    .filter(Boolean)
    .join('\n');

/**
 * CSSを拡張機能の中で検査します（外部へは送信しません）。
 * css-treeで構文エラーとプロパティ・値の誤りを見つけ、ブラウザ（CSS.supports）が受け付ける宣言は誤りから外します。
 * 仕様データがまだ対応していない新しい書き方の誤検出を、ブラウザの判定で減らすためです。
 */
export function validateCssLocally(
  text: string,
  support: BrowserSupport = browserSupport,
): ValidatorMessage[] {
  const messages: ValidatorMessage[] = [];
  const seen = new Set<string>();
  const push = (message: ValidatorMessage) => {
    const key = `${message.firstLine}|${message.message}`;
    if (seen.has(key) || messages.length >= MAX_MESSAGES) return;
    seen.add(key);
    messages.push(message);
  };
  let ast: CssNode;
  try {
    ast = parse(text, {
      positions: true,
      onParseError: (error) =>
        push({
          type: 'error',
          message: `構文エラー: ${error.message}`,
          firstLine: error.line,
          firstColumn: error.column,
          extract: extractOf(undefined, error.line, error.sourceFragment(0).trim().slice(0, 200)),
        }),
    });
  } catch (error) {
    return [
      {
        type: 'error',
        message: `CSSを解析できませんでした: ${error instanceof Error ? error.message : String(error)}`,
      },
    ];
  }

  let selector: string | undefined;
  walk(ast, {
    enter(node: CssNode) {
      if (node.type === 'Rule') {
        selector = node.prelude.type === 'Raw' ? node.prelude.value : generate(node.prelude);
        if (node.prelude.type === 'SelectorList')
          node.prelude.children.forEach((item) => {
            const single = generate(item);
            // 「&」で始まる入れ子のセレクターは、単体ではブラウザが判定できないため対象外です。
            if (single.includes('&') || support.selector(single)) return;
            push({
              type: 'warning',
              message: `このブラウザが対応していないセレクターです: ${single}`,
              firstLine: node.loc?.start.line,
              firstColumn: node.loc?.start.column,
              extract: extractOf(single, node.loc?.start.line, single),
            });
          });
        return;
      }
      if (node.type !== 'Declaration') return;
      checkDeclaration(node, selector, support, push);
    },
  });
  return messages;
}

function checkDeclaration(
  node: Declaration,
  selector: string | undefined,
  support: BrowserSupport,
  push: (message: ValidatorMessage) => void,
) {
  const property = node.property;
  // カスタムプロパティ（--name）と、var()を含む値は、使われる場所が決まるまで検証できません。
  if (property.startsWith('--')) return;
  const value = node.value.type === 'Raw' ? node.value.value.trim() : generate(node.value);
  if (/\bvar\(|\benv\(|\battr\(/i.test(value)) return;
  const line = node.loc?.start.line;
  const column = node.loc?.start.column;
  const extract = extractOf(selector, line, `${property}: ${value}`);
  const vendor = /^-(webkit|moz|ms|o)-/i.test(property);
  const unknown = !!lexer.checkPropertyName(property);
  if (!unknown && !lexer.matchDeclaration(node).error) return;
  // css-treeの仕様データにない新しい書き方でも、ブラウザが受け付けるなら誤りとしません。
  if (support.declaration(property, value)) return;
  if (unknown)
    push({
      type: vendor ? 'warning' : 'error',
      message: vendor
        ? `ベンダー拡張のプロパティ「${property}」は、このブラウザでは使えません`
        : `プロパティ「${property}」は存在しないか、このブラウザでは使えません`,
      firstLine: line,
      firstColumn: column,
      extract,
    });
  else
    push({
      type: 'error',
      message: `プロパティ「${property}」の値「${value.slice(0, 80)}」が正しくありません`,
      firstLine: line,
      firstColumn: column,
      extract,
    });
}
