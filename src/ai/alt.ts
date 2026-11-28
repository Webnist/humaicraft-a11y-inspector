import type { ImageCandidate } from '../types/ai';
import type { AuditResult } from '../types/audit';
import { aiResult } from './results';

export const ALT_VERDICTS = ['ok', 'mismatch', 'insufficient', 'redundant', 'unclear'] as const;
export type AltVerdict = (typeof ALT_VERDICTS)[number];

export interface AltResponse {
  verdict: AltVerdict;
  reason: string;
  suggestion: string;
}

export const ALT_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: [...ALT_VERDICTS] },
    reason: { type: 'string' },
    suggestion: { type: 'string' },
  },
  required: ['verdict', 'reason', 'suggestion'],
  additionalProperties: false,
};

const ROLE_LABELS: Record<ImageCandidate['role'], string> = {
  link: 'リンクの中の画像（altがリンク先の説明になる）',
  button: 'ボタンの中の画像（altがボタンの機能の説明になる）',
  figure: 'figure内の画像',
  image: '本文中の画像',
};

export function altPromptText(candidate: ImageCandidate): string {
  return [
    '添付した画像のalt属性（代替テキスト）が適切か、WCAG 1.1.1の観点で判定してください。',
    `alt: ${candidate.alt ? `"${candidate.alt}"` : '""（空。装飾画像として読み上げられません）'}`,
    `画像の役割: ${ROLE_LABELS[candidate.role]}`,
    candidate.context,
    '',
    'verdictは次のいずれかです。',
    '- ok: altが画像の内容や目的を適切に伝えている。または装飾的な画像でaltが空なのが妥当',
    '- mismatch: altの内容が画像と合っていない',
    '- insufficient: 情報を持つ画像（文字を含む画像、グラフ、リンク先を表すロゴ等）なのにaltが空または不十分',
    '- redundant: 装飾的な画像なのに説明がある、または周辺のテキストと同じ内容を繰り返している',
    '- unclear: 判断できない',
    'reasonには判定理由を、suggestionにはokとunclear以外のとき推奨するalt（不要なら空文字）を日本語で書いてください。',
  ].join('\n');
}

const TITLES: Partial<Record<AltVerdict, string>> = {
  mismatch: 'altの内容が画像と合っていない可能性があります',
  insufficient: 'altが画像の情報を十分に伝えていない可能性があります',
  redundant: '装飾的な画像に説明が付いている可能性があります',
};

/** 問題の可能性がある判定だけを指摘に変換します（ok・unclearはnull）。 */
export function altResult(candidate: ImageCandidate, response: AltResponse): AuditResult | null {
  const verdict = ALT_VERDICTS.includes(response.verdict) ? response.verdict : 'unclear';
  const title = TITLES[verdict];
  if (!title) return null;
  const suggestion = (response.suggestion ?? '').trim().replace(/^["「]|["」]$/g, '');
  return aiResult(
    candidate,
    `ai-alt-${verdict}`,
    title,
    `現在のalt: ${candidate.alt ? `"${candidate.alt}"` : '（空）'}。${response.reason}`,
    {
      wcag: ['1.1.1'],
      // 装飾画像の指摘で改善案がなければ、空のaltを推奨します。
      fixExample: suggestion
        ? `alt="${suggestion}"`
        : verdict === 'redundant'
          ? 'alt=""'
          : undefined,
    },
  );
}
