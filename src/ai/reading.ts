import type { ReadingItem } from '../types/ai';
import type { AuditResult } from '../types/audit';
import { aiResult, quote } from './results';

export const READING_PROBLEMS = ['unclear', 'redundant', 'noise', 'context', 'other'] as const;
export type ReadingProblem = (typeof READING_PROBLEMS)[number];

export interface ReadingResponse {
  items: { index: number; problem: ReadingProblem; reason: string; suggestion: string }[];
}

export const READING_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          problem: { type: 'string', enum: [...READING_PROBLEMS] },
          reason: { type: 'string' },
          suggestion: { type: 'string' },
        },
        required: ['index', 'problem', 'reason', 'suggestion'],
        additionalProperties: false,
      },
    },
  },
  required: ['items'],
  additionalProperties: false,
};

/** 読み上げ文の一覧の一部（番号はページ全体での通し番号）を確認する質問文。 */
export function readingPromptText(batch: { number: number; speech: string }[]): string {
  return [
    '次はWebページをスクリーンリーダーで読み上げたときの内容を、上から順に1行ずつ書いたものです（番号. 読み上げ文）。',
    '目の見えない利用者が耳で聞いたときに、内容や操作の目的が分からない・紛らわしい行だけを選んでください。問題がなければitemsは空にしてください。',
    'problemの種類:',
    '- unclear: 名前がない、ファイル名が読まれる、「画像」「ボタン」「こちら」「詳細」だけで目的が分からない',
    '- redundant: 「画像 ロゴ画像」のように同じ言葉を繰り返す、直前の行と同じ内容を重複して読む',
    '- noise: 「★★★」「｜」「→」のような記号・装飾文字や、意味のない文字列を読む',
    '- context: 前後の行がないと意味が分からない、見出しと続く内容が合わない',
    '- other: 上記以外で、聞いて理解しにくいもの',
    'suggestionには、代わりにどう読み上げられるとよいかを日本語で書いてください。',
    '',
    ...batch.map((line) => `${line.number}. ${line.speech}`),
  ].join('\n');
}

const TITLES: Record<ReadingProblem, { title: string; wcag: string[] }> = {
  unclear: {
    title: '読み上げで内容や目的が分からない可能性があります',
    wcag: ['1.1.1', '2.4.4', '4.1.2'],
  },
  redundant: { title: '読み上げが重複している可能性があります', wcag: ['1.1.1'] },
  noise: { title: '意味のない文字が読み上げられる可能性があります', wcag: ['1.1.1', '1.3.1'] },
  context: { title: '前後がないと意味が分からない可能性があります', wcag: ['1.3.1', '2.4.6'] },
  other: { title: '読み上げが分かりにくい可能性があります', wcag: [] },
};

/** AIの応答を指摘に変換します。番号は通し番号で、範囲外の番号は無視します。 */
export function readingResults(items: ReadingItem[], response: ReadingResponse): AuditResult[] {
  return (response.items ?? []).flatMap((entry) => {
    const item = items[Number(entry.index) - 1];
    const meta = TITLES[entry.problem] ?? TITLES.other;
    if (!item) return [];
    return [
      aiResult(
        item,
        `ai-reading-${entry.problem in TITLES ? entry.problem : 'other'}`,
        meta.title,
        `${quote(item.speech)}: ${entry.reason}`,
        {
          wcag: meta.wcag.length ? meta.wcag : undefined,
          fixExample: entry.suggestion?.trim(),
        },
      ),
    ];
  });
}
