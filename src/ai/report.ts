import type { AuditResult, AuditSeverity } from '../types/audit';
import type { ManualDraft } from './manual';
import type { LighthouseFinding, LighthouseSummary } from '../lighthouse/normalize';
import { SEVERITY_RANK } from '../report/group';

/** WCAG 2.2 レベルA・AAの達成基準（4.1.1は2.2で削除）。名称はW3C日本語訳・JIS X 8341-3に準拠。 */
export const WCAG_CRITERIA: { id: string; name: string; level: 'A' | 'AA' }[] = [
  { id: '1.1.1', name: '非テキストコンテンツ', level: 'A' },
  { id: '1.2.1', name: '音声のみ及び映像のみ（収録済）', level: 'A' },
  { id: '1.2.2', name: 'キャプション（収録済）', level: 'A' },
  { id: '1.2.3', name: '音声解説、又はメディアに対する代替（収録済）', level: 'A' },
  { id: '1.2.4', name: 'キャプション（ライブ）', level: 'AA' },
  { id: '1.2.5', name: '音声解説（収録済）', level: 'AA' },
  { id: '1.3.1', name: '情報及び関係性', level: 'A' },
  { id: '1.3.2', name: '意味のある順序', level: 'A' },
  { id: '1.3.3', name: '感覚的な特徴', level: 'A' },
  { id: '1.3.4', name: '表示の向き', level: 'AA' },
  { id: '1.3.5', name: '入力目的の特定', level: 'AA' },
  { id: '1.4.1', name: '色の使用', level: 'A' },
  { id: '1.4.2', name: '音声の制御', level: 'A' },
  { id: '1.4.3', name: 'コントラスト（最低限）', level: 'AA' },
  { id: '1.4.4', name: 'テキストのサイズ変更', level: 'AA' },
  { id: '1.4.5', name: '文字画像', level: 'AA' },
  { id: '1.4.10', name: 'リフロー', level: 'AA' },
  { id: '1.4.11', name: '非テキストのコントラスト', level: 'AA' },
  { id: '1.4.12', name: 'テキストの間隔', level: 'AA' },
  { id: '1.4.13', name: 'ホバー又はフォーカスで表示されるコンテンツ', level: 'AA' },
  { id: '2.1.1', name: 'キーボード', level: 'A' },
  { id: '2.1.2', name: 'キーボードトラップなし', level: 'A' },
  { id: '2.1.4', name: '文字キーのショートカット', level: 'A' },
  { id: '2.2.1', name: 'タイミング調整可能', level: 'A' },
  { id: '2.2.2', name: '一時停止、停止、非表示', level: 'A' },
  { id: '2.3.1', name: '3回の閃光、又は閾値以下', level: 'A' },
  { id: '2.4.1', name: 'ブロックスキップ', level: 'A' },
  { id: '2.4.2', name: 'ページタイトル', level: 'A' },
  { id: '2.4.3', name: 'フォーカス順序', level: 'A' },
  { id: '2.4.4', name: 'リンクの目的（コンテキスト内）', level: 'A' },
  { id: '2.4.5', name: '複数の手段', level: 'AA' },
  { id: '2.4.6', name: '見出し及びラベル', level: 'AA' },
  { id: '2.4.7', name: 'フォーカスの可視化', level: 'AA' },
  { id: '2.4.11', name: 'フォーカスの非隠蔽（最低限）', level: 'AA' },
  { id: '2.5.1', name: 'ポインタのジェスチャ', level: 'A' },
  { id: '2.5.2', name: 'ポインタのキャンセル', level: 'A' },
  { id: '2.5.3', name: 'ラベルを含む名前（name）', level: 'A' },
  { id: '2.5.4', name: '動きによる起動', level: 'A' },
  { id: '2.5.7', name: 'ドラッグ動作', level: 'AA' },
  { id: '2.5.8', name: 'ターゲットのサイズ（最低限）', level: 'AA' },
  { id: '3.1.1', name: 'ページの言語', level: 'A' },
  { id: '3.1.2', name: '一部分の言語', level: 'AA' },
  { id: '3.2.1', name: 'フォーカス時', level: 'A' },
  { id: '3.2.2', name: '入力時', level: 'A' },
  { id: '3.2.3', name: '一貫したナビゲーション', level: 'AA' },
  { id: '3.2.4', name: '一貫した識別性', level: 'AA' },
  { id: '3.2.6', name: '一貫したヘルプ', level: 'A' },
  { id: '3.3.1', name: 'エラーの特定', level: 'A' },
  { id: '3.3.2', name: 'ラベル又は説明', level: 'A' },
  { id: '3.3.3', name: 'エラー修正の提案', level: 'AA' },
  { id: '3.3.4', name: 'エラー回避（法的、金融、データ）', level: 'AA' },
  { id: '3.3.7', name: '冗長な入力', level: 'A' },
  { id: '3.3.8', name: 'アクセシブルな認証（最低限）', level: 'AA' },
  { id: '4.1.2', name: '名前（name）・役割（role）及び値（value）', level: 'A' },
  { id: '4.1.3', name: 'ステータスメッセージ', level: 'AA' },
];

/** 手動確認の下書き項目と達成基準の対応。 */
const DRAFT_CRITERIA: Record<string, string[]> = {
  リンクだけを読んでも目的が分かる: ['2.4.4'],
  エラーメッセージが具体的: ['3.3.1', '3.3.3'],
  読み上げ順が視覚的な順序と一致する: ['1.3.2'],
  色だけで情報を伝えていない: ['1.4.1'],
};

export const OTHER_CRITERION = 'other';

/** axe-coreのタグ（wcag111、wcag1410など）と「1.1.1」形式の両方を達成基準番号にします。 */
export function criterionIds(wcag: string[] | undefined): string[] {
  const ids = (wcag ?? []).flatMap((tag) => {
    if (/^\d+\.\d+\.\d+$/.test(tag)) return [tag];
    const match = tag.match(/^wcag(\d)(\d)(\d+)$/);
    return match ? [`${match[1]}.${match[2]}.${match[3]}`] : [];
  });
  return [...new Set(ids)];
}

export type CriterionVerdict = '不適合の可能性' | '要確認' | '自動検出なし';

export interface CriterionSummary {
  id: string;
  name: string;
  level: 'A' | 'AA' | '';
  verdict: CriterionVerdict;
  findings: AuditResult[];
  drafts: ManualDraft[];
  /** 優先度の目安（重大度の重み付き合計） */
  score: number;
  /** AIによる所見（利用者への影響） */
  summary?: string;
  /** AIによる対応方針 */
  action?: string;
}

const WEIGHT: Record<AuditSeverity, number> = {
  critical: 8,
  serious: 4,
  moderate: 2,
  minor: 1,
  review: 1,
  info: 0,
};
const CONFIRMED = new Set<AuditSeverity>(['critical', 'serious', 'moderate', 'minor']);

/**
 * 指摘と手動確認の下書きを達成基準ごとにまとめ、判定候補を付けます。
 * 重大度が確定している指摘か、下書きの「不合格」があれば「不適合の可能性」、
 * 要確認の指摘だけなら「要確認」とします。AAAやベストプラクティスは「その他」にまとめます。
 */
export function summarizeByCriterion(results: AuditResult[], drafts: ManualDraft[] = []) {
  const byId = new Map<string, CriterionSummary>(
    WCAG_CRITERIA.map((criterion) => [
      criterion.id,
      { ...criterion, verdict: '自動検出なし', findings: [], drafts: [], score: 0 },
    ]),
  );
  const other: CriterionSummary = {
    id: OTHER_CRITERION,
    name: 'その他（AAA・ベストプラクティス等）',
    level: '',
    verdict: '自動検出なし',
    findings: [],
    drafts: [],
    score: 0,
  };
  for (const result of results) {
    const targets = criterionIds(result.wcag)
      .map((id) => byId.get(id))
      .filter((summary): summary is CriterionSummary => !!summary);
    for (const summary of targets.length ? targets : [other]) {
      summary.findings.push(result);
      summary.score += WEIGHT[result.severity];
    }
  }
  for (const draft of drafts)
    for (const id of DRAFT_CRITERIA[draft.item] ?? []) {
      const summary = byId.get(id);
      if (!summary || draft.status === '合格' || draft.status === '対象外') continue;
      summary.drafts.push(draft);
      summary.score += draft.status === '不合格' ? 4 : 1;
    }
  const all = [...byId.values(), other];
  for (const summary of all) {
    const failed =
      summary.findings.some((result) => CONFIRMED.has(result.severity)) ||
      summary.drafts.some((draft) => draft.status === '不合格');
    summary.verdict = failed
      ? '不適合の可能性'
      : summary.findings.length || summary.drafts.length
        ? '要確認'
        : '自動検出なし';
  }
  const detected = all
    .filter((summary) => summary.verdict !== '自動検出なし')
    .sort(
      (a, b) =>
        Number(b.verdict === '不適合の可能性') - Number(a.verdict === '不適合の可能性') ||
        b.score - a.score,
    );
  const undetected = all.filter(
    (summary) => summary.verdict === '自動検出なし' && summary.id !== OTHER_CRITERION,
  );
  return { detected, undetected };
}

/** 同じタイトルの指摘をまとめた一覧（AIへの入力・レポート用）。 */
export function groupFindings(findings: AuditResult[]) {
  const groups = new Map<string, { title: string; severity: AuditSeverity; count: number }>();
  for (const result of findings) {
    const key = result.title;
    const group = groups.get(key);
    if (group) {
      group.count++;
      if (WEIGHT[result.severity] > WEIGHT[group.severity]) group.severity = result.severity;
    } else groups.set(key, { title: result.title, severity: result.severity, count: 1 });
  }
  return [...groups.values()].sort(
    (a, b) => WEIGHT[b.severity] - WEIGHT[a.severity] || b.count - a.count,
  );
}

const SEVERITY_NAMES: Record<AuditSeverity, string> = {
  critical: '重大',
  serious: '深刻',
  moderate: '中程度',
  minor: '軽微',
  review: '要確認',
  info: '情報',
};

export const CRITERION_SCHEMA = {
  type: 'object',
  properties: { summary: { type: 'string' }, action: { type: 'string' } },
  required: ['summary', 'action'],
  additionalProperties: false,
};
export interface CriterionResponse {
  summary: string;
  action: string;
}

export function criterionPromptText(summary: CriterionSummary): string {
  const label = summary.level
    ? `WCAG 2.2 達成基準 ${summary.id}「${summary.name}」（レベル${summary.level}）`
    : summary.name;
  return [
    `${label}について、自動検査とAI確認で次の指摘候補が見つかりました（[重大度] 内容 ×件数）。`,
    ...groupFindings(summary.findings)
      .slice(0, 8)
      .map((group) => `- [${SEVERITY_NAMES[group.severity]}] ${group.title} ×${group.count}`),
    ...summary.drafts.map((draft) => `- [手動確認の下書き: ${draft.status}] ${draft.summary}`),
    '',
    'summaryには、障害のある利用者がどんな場面で困るかを1〜2文で書いてください。',
    'actionには、制作者が優先して行うべき対応を具体的に1〜2文で書いてください。',
    '指摘候補には誤検出が含まれる可能性があるため、断定せず「〜の可能性があります」と書いてください。',
  ].join('\n');
}

export const OVERALL_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    priorities: { type: 'array', items: { type: 'string' } },
  },
  required: ['summary', 'priorities'],
  additionalProperties: false,
};
export interface OverallResponse {
  summary: string;
  priorities: string[];
}

export function overallPromptText(
  page: { title: string; url: string },
  detected: CriterionSummary[],
  undetectedCount: number,
  lighthouse?: LighthouseOverview,
): string {
  const lighthouseLines = lighthouse
    ? [
        `Lighthouseのスコア（参考、100点満点）: ${scoreText(lighthouse)}`,
        ...lighthouse.issues
          .slice(0, 5)
          .map((issue) => `- Lighthouse・${issue.category}: ${issue.title}`),
      ]
    : [];
  return [
    `Webページ「${page.title}」（${page.url}）のアクセシビリティ検査結果を、WCAG 2.2の達成基準ごとにまとめたものです。`,
    ...detected
      .slice(0, 15)
      .map(
        (summary) =>
          `- ${summary.level ? `${summary.id} ${summary.name}` : summary.name}: ${summary.verdict}（指摘候補${summary.findings.length}件）${summary.summary ? ` ${summary.summary}` : ''}`,
      ),
    `自動では問題が見つからなかった達成基準: ${undetectedCount}件（人による確認が必要）`,
    ...lighthouseLines,
    '',
    'summaryには、このページ全体のアクセシビリティの状況を、制作チーム向けに3〜4文で書いてください。',
    'prioritiesには、最初に取り組むべき対応を重要な順に3件まで、それぞれ1文で書いてください。',
    '自動検査とAIの推測に基づくため、断定せず、最終判断は人が行う前提で書いてください。',
    ...(lighthouse
      ? [
          'Lighthouseのパフォーマンス・SEOなどは参考情報です。アクセシビリティへの影響があるものだけ触れてください。',
        ]
      : []),
  ].join('\n');
}

/** AI総合検査に含めるLighthouseの概要（スコアと、WCAG以外のカテゴリの主な改善項目） */
export interface LighthouseOverview {
  source: 'psi' | 'json';
  url: string;
  formFactor: string;
  fetchedAt: string;
  categories: { title: string; score: number | null }[];
  /** パフォーマンス・ベストプラクティス・SEOの改善項目（アクセシビリティは達成基準ごとの集計に含めます） */
  issues: { category: string; title: string; severity: AuditResult['severity']; count: number }[];
}

/** Lighthouseのアクセシビリティの指摘に、axe-coreのルール情報からWCAGのタグを付けます。 */
export function lighthouseAccessibilityResults(
  findings: LighthouseFinding[],
  ruleTags: Record<string, string[]>,
): AuditResult[] {
  return findings
    .filter((finding) => finding.lighthouseCategory === 'accessibility')
    .map((finding) => ({ ...finding, wcag: ruleTags[finding.auditId] ?? [] }));
}

const LIGHTHOUSE_ISSUE_LIMIT = 15;

export function lighthouseOverview(
  summary: LighthouseSummary,
  findings: LighthouseFinding[],
): LighthouseOverview {
  const titles = new Map(summary.categories.map((category) => [category.id, category.title]));
  const issues = new Map<string, LighthouseOverview['issues'][number]>();
  for (const finding of findings) {
    if (finding.lighthouseCategory === 'accessibility') continue;
    const issue = issues.get(finding.auditId);
    if (issue) issue.count += 1;
    else
      issues.set(finding.auditId, {
        category: titles.get(finding.lighthouseCategory) ?? finding.lighthouseCategory,
        // 指摘のタイトルにはカテゴリ名が付いているため、表では外します。
        title: finding.title.replace(/（[^（）]*）$/, ''),
        severity: finding.severity,
        count: 1,
      });
  }
  return {
    source: summary.source,
    url: summary.url,
    formFactor: summary.formFactor,
    fetchedAt: summary.fetchedAt,
    categories: summary.categories.map(({ title, score }) => ({ title, score })),
    issues: [...issues.values()]
      .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
      .slice(0, LIGHTHOUSE_ISSUE_LIMIT),
  };
}

const scoreText = (overview: LighthouseOverview) =>
  overview.categories.map((category) => `${category.title} ${category.score ?? '–'}`).join('、');

export interface AiAuditReport {
  url: string;
  title: string;
  createdAt: string;
  overall?: OverallResponse;
  detected: CriterionSummary[];
  undetected: { id: string; name: string; level: string }[];
  drafts: ManualDraft[];
  notes: string[];
  lighthouse?: LighthouseOverview;
  /** 判定に使ったAIの名前 */
  ai?: string;
}

const cell = (value: string) => value.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const criterionLabel = (summary: { id: string; name: string; level: string }) =>
  summary.level ? `${summary.id} ${summary.name}（${summary.level}）` : summary.name;

/** AI総合検査の結果をMarkdownにします（共有・コーディングAIへの入力用）。 */
export function reportToMarkdown(report: AiAuditReport): string {
  const lines = [
    `# アクセシビリティAI総合検査: ${report.title || '(タイトルなし)'}`,
    '',
    `- URL: ${report.url}`,
    `- 検査日時: ${new Date(report.createdAt).toLocaleString('ja-JP')}`,
    `- 判定: 自動検査（axe-core・独自ルール）と${report.ai ?? 'Chrome組み込みAI（Gemini Nano）'}による推測です。WCAG適合を保証するものではなく、最終判断は人が行ってください。`,
    ...report.notes.map((note) => `- 注記: ${note}`),
    '',
  ];
  if (report.overall) {
    lines.push('## 全体の所見', '', report.overall.summary, '');
    if (report.overall.priorities.length)
      lines.push(
        '## 優先して取り組む対応',
        '',
        ...report.overall.priorities.map((item, i) => `${i + 1}. ${item}`),
        '',
      );
  }
  lines.push(
    '## 達成基準ごとの判定候補',
    '',
    '| 達成基準 | 判定候補 | 指摘候補 | 所見 | 対応方針 |',
    '| --- | --- | --- | --- | --- |',
    ...report.detected.map(
      (summary) =>
        `| ${cell(criterionLabel(summary))} | ${summary.verdict} | ${summary.findings.length}件 | ${cell(summary.summary ?? '')} | ${cell(summary.action ?? '')} |`,
    ),
    '',
  );
  for (const summary of report.detected) {
    lines.push(`### ${criterionLabel(summary)}`, '');
    for (const group of groupFindings(summary.findings).slice(0, 10))
      lines.push(`- [${SEVERITY_NAMES[group.severity]}] ${group.title} ×${group.count}`);
    for (const draft of summary.drafts)
      lines.push(`- [手動確認の下書き: ${draft.status}] ${draft.summary}`);
    lines.push('');
  }
  if (report.lighthouse) {
    const lighthouse = report.lighthouse;
    lines.push(
      '## Lighthouse（参考）',
      '',
      `- 取得元: ${lighthouse.source === 'psi' ? 'PageSpeed Insights' : 'Lighthouse JSONの読み込み'}${lighthouse.formFactor ? `（${lighthouse.formFactor === 'mobile' ? 'モバイル' : lighthouse.formFactor === 'desktop' ? 'デスクトップ' : lighthouse.formFactor}）` : ''}`,
      `- 実行日時: ${new Date(lighthouse.fetchedAt).toLocaleString('ja-JP')}`,
      `- URL: ${lighthouse.url}`,
      '- アクセシビリティの監査は、達成基準ごとの判定候補に含めています（axe-coreと重複する指摘を除く）。',
      '',
      '| カテゴリ | スコア |',
      '| --- | --- |',
      ...lighthouse.categories.map(
        (category) => `| ${cell(category.title)} | ${category.score ?? '–'} |`,
      ),
      '',
    );
    if (lighthouse.issues.length)
      lines.push(
        '### パフォーマンス・ベストプラクティス・SEOの主な改善項目',
        '',
        ...lighthouse.issues.map(
          (issue) =>
            `- [${SEVERITY_NAMES[issue.severity]}] ${issue.category}: ${issue.title}${issue.count > 1 ? ` ×${issue.count}` : ''}`,
        ),
        '',
      );
  }
  lines.push(
    '## 自動では問題が見つからなかった達成基準',
    '',
    '問題がないことを意味しません。キーボード操作・読み上げソフト・拡大表示などで人が確認してください。',
    '',
    ...report.undetected.map((summary) => `- ${criterionLabel(summary)}`),
    '',
  );
  return lines.join('\n');
}
