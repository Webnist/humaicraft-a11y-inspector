import type { ValidatorMessage, ValidatorResponse } from '../types/validator';

/**
 * W3C CSS Validation Service（Jigsaw）
 * https://jigsaw.w3.org/css-validator/manual.html
 * 連続して送信するときは1秒以上の間隔をあけるよう求められています。
 */
export const CSS_VALIDATOR_ENDPOINT = 'https://jigsaw.w3.org/css-validator/validator';
export const CSS_VALIDATOR_ORIGIN = 'https://jigsaw.w3.org/*';
export const CSS_VALIDATOR_INTERVAL = 1000;

const clean = (value: unknown) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const clip = (value: string, length: number) =>
  value.length > length ? `${value.slice(0, length)}…` : value;

function normalizeItems(
  items: unknown,
  type: ValidatorMessage['type'],
  lines: string[],
): ValidatorMessage[] {
  if (!Array.isArray(items)) return [];
  return items
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    .map((item) => {
      const line = typeof item.line === 'number' && item.line > 0 ? item.line : undefined;
      const context = clean(item.context);
      const lineText = line ? clean(lines[line - 1]) : '';
      const extract = [
        context && `セレクター: ${clip(context, 200)}`,
        lineText && `${line}行目: ${clip(lineText, 200)}`,
      ]
        .filter(Boolean)
        .join('\n');
      return {
        type,
        message: clean(item.message) || clean(item.type) || '内容不明の指摘',
        firstLine: line,
        lastLine: line,
        extract: extract || undefined,
      };
    });
}

/** JigsawのJSON出力を、HTML検査と同じ形式に変換します。sourceは行の抜粋に使います。 */
export function normalizeCssValidatorResponse(value: unknown, source = ''): ValidatorResponse {
  const root =
    value && typeof value === 'object'
      ? (value as { cssvalidation?: unknown }).cssvalidation
      : null;
  if (!root || typeof root !== 'object') return { messages: [] };
  const { errors, warnings } = root as { errors?: unknown; warnings?: unknown };
  const lines = source.split(/\r\n|\r|\n/);
  const messages = [
    ...normalizeItems(errors, 'error', lines),
    ...normalizeItems(warnings, 'warning', lines),
  ];
  // 同じ行・同じ内容の指摘は1件にまとめます。
  return {
    messages: [
      ...new Map(
        messages.map((message) => [
          `${message.type}|${message.firstLine}|${message.message}`,
          message,
        ]),
      ).values(),
    ],
  };
}

export async function validateCss(text: string, signal?: AbortSignal): Promise<ValidatorResponse> {
  const body = new FormData();
  body.append('text', text);
  body.append('profile', 'css3svg');
  body.append('usermedium', 'all');
  body.append('warning', '1');
  // ベンダー拡張（-webkit-など）はエラーではなく警告として扱います。
  body.append('vextwarning', 'true');
  body.append('output', 'json');
  body.append('lang', 'ja');
  const response = await fetch(CSS_VALIDATOR_ENDPOINT, { method: 'POST', body, signal });
  if (!response.ok) throw new Error(`CSS Validator HTTP ${response.status}`);
  const raw = await response.text();
  try {
    return normalizeCssValidatorResponse(JSON.parse(raw), text);
  } catch {
    throw new Error('CSS Validatorの応答を解析できませんでした。');
  }
}

/** URLからCSSファイル名の表示名を作ります。 */
export function stylesheetLabel(href: string) {
  try {
    const url = new URL(href);
    return decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? '') || url.host;
  } catch {
    return href;
  }
}
