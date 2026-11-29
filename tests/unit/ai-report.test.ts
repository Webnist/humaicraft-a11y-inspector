import { describe, expect, it } from 'vitest';
import {
  criterionIds,
  criterionPromptText,
  groupFindings,
  overallPromptText,
  reportToMarkdown,
  summarizeByCriterion,
  WCAG_CRITERIA,
} from '../../src/ai/report';
import type { ManualDraft } from '../../src/ai/manual';
import type { AuditResult } from '../../src/types/audit';

const finding = (
  title: string,
  severity: AuditResult['severity'],
  wcag?: string[],
): AuditResult => ({
  id: title,
  ruleId: title,
  category: 'accessibility',
  severity,
  title,
  description: '',
  wcag,
});

describe('達成基準ごとの集計', () => {
  it('axe-coreのタグと「1.1.1」形式の両方を達成基準番号にする', () => {
    expect(criterionIds(['wcag2a', 'wcag111', 'wcag1410', 'wcag21aa', '2.4.4', 'wcag111'])).toEqual(
      ['1.1.1', '1.4.10', '2.4.4'],
    );
  });
  it('WCAG 2.2のA・AAの達成基準を55件持つ', () => {
    expect(WCAG_CRITERIA).toHaveLength(55);
    expect(WCAG_CRITERIA.some((criterion) => criterion.id === '4.1.1')).toBe(false);
  });
  it('重大度が確定した指摘は不適合の可能性、要確認だけなら要確認にする', () => {
    const { detected, undetected } = summarizeByCriterion([
      finding('画像にaltがありません', 'critical', ['wcag111']),
      finding('リンクの目的が分かりにくい', 'review', ['2.4.4']),
      finding('ランドマーク外の内容', 'moderate', []),
    ]);
    expect(detected.map((summary) => [summary.id, summary.verdict])).toEqual([
      ['1.1.1', '不適合の可能性'],
      ['other', '不適合の可能性'],
      ['2.4.4', '要確認'],
    ]);
    expect(undetected).toHaveLength(53);
  });
  it('手動確認の下書きの不合格を達成基準に反映し、合格は根拠にしない', () => {
    const drafts: ManualDraft[] = [
      {
        item: '色だけで情報を伝えていない',
        status: '不合格',
        summary: '赤字だけの必須表示',
        details: [],
      },
      { item: 'リンクだけを読んでも目的が分かる', status: '合格', summary: '', details: [] },
    ];
    const { detected } = summarizeByCriterion([], drafts);
    expect(detected).toHaveLength(1);
    expect(detected[0]).toMatchObject({ id: '1.4.1', verdict: '不適合の可能性' });
  });
  it('同じタイトルの指摘を件数付きでまとめる', () => {
    expect(
      groupFindings([finding('a', 'minor'), finding('b', 'serious'), finding('a', 'critical')]),
    ).toEqual([
      { title: 'a', severity: 'critical', count: 2 },
      { title: 'b', severity: 'serious', count: 1 },
    ]);
  });
});

describe('AI総合検査のプロンプトとレポート', () => {
  const { detected, undetected } = summarizeByCriterion([
    finding('画像にaltがありません', 'critical', ['wcag111']),
    finding('画像にaltがありません', 'critical', ['wcag111']),
  ]);
  it('達成基準の名称と指摘の件数を質問文に含める', () => {
    const prompt = criterionPromptText(detected[0]);
    expect(prompt).toContain('1.1.1「非テキストコンテンツ」（レベルA）');
    expect(prompt).toContain('- [重大] 画像にaltがありません ×2');
  });
  it('全体の質問文に検出なしの件数を含める', () => {
    expect(overallPromptText({ title: 't', url: 'https://example.com' }, detected, 54)).toContain(
      '自動では問題が見つからなかった達成基準: 54件',
    );
  });
  it('Markdownにまとめ、表の区切り文字をエスケープする', () => {
    detected[0].summary = 'ロゴ|画像が読まれません';
    const markdown = reportToMarkdown({
      url: 'https://example.com',
      title: '例',
      createdAt: '2026-11-29T00:00:00.000Z',
      overall: { summary: '全体として…', priorities: ['altを付ける'] },
      detected,
      undetected: undetected.map(({ id, name, level }) => ({ id, name, level })),
      drafts: [],
      notes: [],
    });
    expect(markdown).toContain('# アクセシビリティAI総合検査: 例');
    expect(markdown).toContain('1. altを付ける');
    expect(markdown).toContain(
      '| 1.1.1 非テキストコンテンツ（A） | 不適合の可能性 | 2件 | ロゴ\\|画像が読まれません |',
    );
    expect(markdown).toContain('- 4.1.3 ステータスメッセージ（AA）');
  });
});
