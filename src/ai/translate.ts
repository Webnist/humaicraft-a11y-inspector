/**
 * 英語の検査メッセージをTranslator APIで日本語に翻訳し、結果をキャッシュします。
 * 同じ文言は一度だけ翻訳します。
 */
export async function translateTexts(
  texts: string[],
  translate: (text: string) => Promise<string>,
  cache: Map<string, string>,
  options: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<number> {
  const pending = [...new Set(texts.map((text) => text.trim()))].filter(
    // 英字を含まない文字列や、日本語を含む文字列（日本語で返るCSS Validatorの指摘等）は翻訳しません。
    (text) =>
      text &&
      /[A-Za-z]{2,}/.test(text) &&
      !/[\u3040-\u30ff\u4e00-\u9fff]/.test(text) &&
      !cache.has(text),
  );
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
