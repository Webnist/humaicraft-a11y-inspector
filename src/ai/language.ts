import type { LanguageCollection } from '../types/ai';
import type { AuditResult } from '../types/audit';
import type { LanguageDetectionResult } from './types';
import { aiResult } from './results';

export const baseLanguage = (tag: string) => tag.trim().toLowerCase().split(/[-_]/)[0] ?? '';

export function languageName(code: string) {
  try {
    return new Intl.DisplayNames(['ja'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** 判定を誤りやすい組み合わせ（漢字だけの日本語は中国語と判定されやすい）。 */
const AMBIGUOUS = new Set(['ja|zh', 'zh|ja']);

function mismatch(declared: string, detected: LanguageDetectionResult | undefined, min: number) {
  if (!declared || !detected || detected.detectedLanguage === 'und') return false;
  if (detected.confidence < min) return false;
  const a = baseLanguage(declared);
  const b = baseLanguage(detected.detectedLanguage);
  return a !== b && !AMBIGUOUS.has(`${a}|${b}`);
}

const percent = (value: number) => `${Math.round(value * 100)}%`;

/**
 * lang属性の指定と、Language Detector APIで判定した本文の言語を比較します。
 * 3.1.1: ページ全体の言語、3.1.2: 一部分の言語
 */
export async function evaluateLanguage(
  collection: LanguageCollection,
  detect: (text: string) => Promise<LanguageDetectionResult[]>,
  options: { pageConfidence?: number; blockConfidence?: number; maxResults?: number } = {},
): Promise<AuditResult[]> {
  const { pageConfidence = 0.7, blockConfidence = 0.85, maxResults = 30 } = options;
  const out: AuditResult[] = [];
  const pageBase = baseLanguage(collection.pageLang);
  if (collection.pageLang && collection.pageSample.length >= 50) {
    const [top] = await detect(collection.pageSample);
    if (top && mismatch(collection.pageLang, top, pageConfidence))
      out.push(
        aiResult(
          { selector: 'html', html: `<html lang="${collection.pageLang}">` },
          'ai-lang-page-mismatch',
          'ページの言語指定が本文の言語と異なる可能性があります',
          `html要素はlang="${collection.pageLang}"ですが、本文は${languageName(top.detectedLanguage)}と判定されました（確信度${percent(top.confidence)}）。読み上げソフトが誤った言語の発音で読み上げます。`,
          {
            severity: 'serious',
            wcag: ['3.1.1'],
            fixExample: `<html lang="${top.detectedLanguage}">`,
          },
        ),
      );
  }
  for (const block of collection.blocks) {
    if (out.length >= maxResults) break;
    const [top] = await detect(block.text);
    if (!top || !mismatch(block.lang, top, blockConfidence)) continue;
    // 個別の指定がなく、ページ全体の判定で指摘済みの言語なら重複させません。
    if (baseLanguage(block.lang) === pageBase && out[0]?.ruleId === 'ai-lang-page-mismatch')
      continue;
    out.push(
      aiResult(
        block,
        'ai-lang-part-mismatch',
        `${languageName(top.detectedLanguage)}の部分に言語指定がない可能性があります`,
        `この部分はlang="${block.lang}"として扱われますが、${languageName(top.detectedLanguage)}と判定されました（確信度${percent(top.confidence)}）。外国語の部分にはlang属性を指定してください。`,
        {
          severity: 'moderate',
          wcag: ['3.1.2'],
          fixExample: `lang="${top.detectedLanguage}"`,
        },
      ),
    );
  }
  return out;
}
