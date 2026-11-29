/**
 * 英語の検査メッセージを日本語に翻訳し、結果をキャッシュします。
 * Translator APIが使えればそれを使い、使えなければ設定したAIでまとめて翻訳します。
 * 同じ文言は一度だけ翻訳します。
 */
/** 翻訳が必要な文字列（英字を含み、日本語を含まず、未翻訳のもの）を重複なく返します。 */
export function pendingTexts(texts: string[], cache: Map<string, string>): string[] {
  return [...new Set(texts.map((text) => text.trim()))].filter(
    // 英字を含まない文字列や、日本語を含む文字列（日本語で返るCSS Validatorの指摘等）は翻訳しません。
    (text) =>
      text &&
      /[A-Za-z]{2,}/.test(text) &&
      !/[\u3040-\u30ff\u4e00-\u9fff]/.test(text) &&
      !cache.has(text),
  );
}

export async function translateTexts(
  texts: string[],
  translate: (text: string) => Promise<string>,
  cache: Map<string, string>,
  options: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<number> {
  const pending = pendingTexts(texts, cache);
  let done = 0;
  for (const text of pending) {
    if (options.signal?.aborted) break;
    cache.set(text, await translate(text));
    // `onProgress?.(++done)` と書くと、未指定時に引数の評価ごと省略されて数えられません。
    done += 1;
    options.onProgress?.(done, pending.length);
  }
  return done;
}

/** AIでまとめて翻訳するときの応答の形 */
export const TRANSLATION_SCHEMA = {
  type: 'object',
  properties: { translations: { type: 'array', items: { type: 'string' } } },
  required: ['translations'],
  additionalProperties: false,
};
export interface TranslationResponse {
  translations?: unknown;
}

export function translationPromptText(texts: string[]): string {
  return [
    'Webページの検査ツール（W3C Validator・axe-core）が出した英語のメッセージです。',
    'Web制作者が読む前提で、自然な日本語に翻訳してください。',
    '要素名・属性名・属性値・CSSのプロパティ名・コード・引用符で囲まれた語は、原文のまま残してください。',
    `translationsには、番号の順に${texts.length}件の訳文だけを入れてください（番号は付けない）。`,
    '',
    ...texts.map((text, index) => `${index + 1}. ${text}`),
  ].join('\n');
}

/** AIの応答を、件数が一致する場合だけキャッシュに反映します。反映した件数を返します。 */
export function applyTranslations(
  texts: string[],
  response: TranslationResponse,
  cache: Map<string, string>,
): number {
  const list = response.translations;
  if (!Array.isArray(list) || list.length !== texts.length) return 0;
  let count = 0;
  texts.forEach((text, index) => {
    const translated = list[index];
    if (typeof translated !== 'string' || !translated.trim()) return;
    cache.set(text, translated.trim());
    count += 1;
  });
  return count;
}

/** Translator APIが使えない環境で、設定したAIを使ってまとめて翻訳します。 */
export async function translateWithAi(
  texts: string[],
  ask: (batch: string[]) => Promise<TranslationResponse>,
  cache: Map<string, string>,
  options: {
    batchSize?: number;
    onProgress?: (done: number, total: number) => void;
    signal?: AbortSignal;
  } = {},
): Promise<number> {
  const pending = pendingTexts(texts, cache);
  const size = options.batchSize ?? 20;
  let done = 0;
  for (let start = 0; start < pending.length; start += size) {
    options.signal?.throwIfAborted();
    const batch = pending.slice(start, start + size);
    done += applyTranslations(batch, await ask(batch), cache);
    options.onProgress?.(Math.min(start + size, pending.length), pending.length);
  }
  return done;
}
