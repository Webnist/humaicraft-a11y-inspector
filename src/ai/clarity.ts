import type { HeadingCandidate, LinkCandidate } from '../types/ai';
import type { AuditResult } from '../types/audit';
import { aiResult, quote } from './results';

export interface ClarityItem {
  index: number;
  verdict: string;
  reason: string;
  suggestion: string;
}
export interface ClarityResponse {
  items: ClarityItem[];
}

export const itemsSchema = (verdicts: string[]) => ({
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          verdict: { type: 'string', enum: verdicts },
          reason: { type: 'string' },
          suggestion: { type: 'string' },
        },
        required: ['index', 'verdict', 'reason', 'suggestion'],
        additionalProperties: false,
      },
    },
  },
  required: ['items'],
  additionalProperties: false,
});

export const LINK_SCHEMA = itemsSchema(['clear', 'unclear']);
export const HEADING_SCHEMA = itemsSchema(['descriptive', 'vague']);

export function linkPromptText(batch: LinkCandidate[]): string {
  return [
    'WCAG 2.4.4（リンクの目的）の観点で、次の各リンクの目的が「リンクテキスト」と「周辺の文」から分かるか判定してください。',
    'スクリーンリーダー利用者はリンクだけを一覧で読むことがあります。「こちら」「詳細」のように単独では目的が分からないものや、リンク先と内容が合わないものはunclearです。',
    '',
    ...batch.map(
      (link, i) =>
        `${i + 1}. リンクテキスト: ${quote(link.name)} / リンク先: ${link.href} / 周辺の文: ${link.context || '(なし)'}`,
    ),
    '',
    'すべての番号について、indexに番号、verdictにclearかunclear、reasonに理由、suggestionにunclearの場合の改善したリンクテキスト（clearなら空文字）を日本語で返してください。',
  ].join('\n');
}

export function headingPromptText(batch: HeadingCandidate[]): string {
  return [
    'WCAG 2.4.6（見出し及びラベル）の観点で、次の各見出しが直後の内容を適切に説明しているか判定してください。',
    '内容と無関係な見出し、「お知らせ」「その他」のように抽象的すぎて区別できない見出しはvagueです。直後の内容が不明な場合は見出し単体で判断してください。',
    '',
    ...batch.map(
      (heading, i) =>
        `${i + 1}. H${heading.level}: ${quote(heading.text)} / 直後の内容: ${heading.following || '(不明)'}`,
    ),
    '',
    'すべての番号について、indexに番号、verdictにdescriptiveかvague、reasonに理由、suggestionにvagueの場合の改善した見出し（descriptiveなら空文字）を日本語で返してください。',
  ].join('\n');
}

export const itemFor = (response: ClarityResponse, index: number) =>
  response.items?.find((item) => Number(item.index) === index + 1);

export function linkResults(batch: LinkCandidate[], response: ClarityResponse): AuditResult[] {
  return batch.flatMap((link, i) => {
    const item = itemFor(response, i);
    if (item?.verdict !== 'unclear') return [];
    return [
      aiResult(
        link,
        'ai-link-unclear',
        `リンクの目的が分かりにくい可能性があります: ${quote(link.name)}`,
        item.reason,
        { wcag: ['2.4.4'], fixExample: item.suggestion?.trim() },
      ),
    ];
  });
}

export function headingResults(
  batch: HeadingCandidate[],
  response: ClarityResponse,
): AuditResult[] {
  return batch.flatMap((heading, i) => {
    const item = itemFor(response, i);
    if (item?.verdict !== 'vague') return [];
    return [
      aiResult(
        heading,
        'ai-heading-vague',
        `見出しが内容を十分に説明していない可能性があります: ${quote(heading.text)}`,
        item.reason,
        { wcag: ['2.4.6'], fixExample: item.suggestion?.trim() },
      ),
    ];
  });
}
