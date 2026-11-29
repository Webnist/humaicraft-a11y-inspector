import type { AuditResult, AuditSeverity } from '../types/audit';

/** Lighthouseの指摘（どのカテゴリの監査かを保持します） */
export interface LighthouseFinding extends AuditResult {
  /** Lighthouseの監査ID（アクセシビリティではaxe-coreのルールIDと同じ） */
  auditId: string;
  /** 監査が属するカテゴリID（performance・accessibility・best-practices・seo） */
  lighthouseCategory: string;
}

export interface LighthouseCategoryScore {
  id: string;
  title: string;
  /** 0〜100（計測できなかった場合はnull） */
  score: number | null;
}

export interface LighthouseMetric {
  id: string;
  title: string;
  displayValue: string;
  score: number | null;
}

export interface LighthouseSummary {
  source: 'psi' | 'json';
  url: string;
  fetchedAt: string;
  /** mobile・desktop */
  formFactor: string;
  lighthouseVersion: string;
  categories: LighthouseCategoryScore[];
  metrics: LighthouseMetric[];
  findings: LighthouseFinding[];
  /** 実行時の警告（Lighthouseのrunウォーニング） */
  warnings: string[];
}

/** 1つの監査につき表示する対象の上限 */
const MAX_ITEMS = 10;
/** これ未満のスコアの監査を指摘として扱います（Lighthouseのレポートで合格扱いになるのは0.9以上）。 */
const PASS_SCORE = 0.9;
const SKIPPED_MODES = new Set(['notApplicable', 'informative', 'manual', 'error']);

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown) => (typeof value === 'string' ? value : '');

/** 説明文のMarkdownリンクを文字だけにし、最初のURLを解説リンクとして取り出します。 */
export function cleanDescription(markdown: string) {
  let url: string | undefined;
  const text = markdown
    .replace(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, (_, label: string, href: string) => {
      url ??= href;
      return label;
    })
    .replace(/`([^`]*)`/g, '$1')
    .trim();
  return { text, url };
}

/** PageSpeed Insights APIの応答、Lighthouseの結果（LHR）、ユーザーフローの結果からLHRを取り出します。 */
export function extractLhr(value: unknown): Json {
  if (!isObject(value)) throw new Error('LighthouseのJSONではありません。');
  if (isObject(value.lighthouseResult)) return value.lighthouseResult;
  if (Array.isArray(value.steps)) {
    // ユーザーフローは最後のステップの結果を使います。
    const last = [...value.steps].reverse().find((step) => isObject(step) && isObject(step.lhr));
    if (last) return (last as Json).lhr as Json;
  }
  if (isObject(value.categories) && isObject(value.audits)) return value;
  throw new Error(
    'LighthouseのJSONではありません。DevToolsのLighthouseで「Save as JSON」したファイルか、CLIの --output=json の出力を選んでください。',
  );
}

function severityOf(score: number): AuditSeverity {
  return score < 0.5 ? 'serious' : 'moderate';
}

/** 監査の詳細（details.items）から、対象要素またはリソースを取り出します。 */
function targetsOf(details: unknown): { selector?: string; html?: string; label?: string }[] {
  if (!isObject(details) || !Array.isArray(details.items)) return [];
  const targets: { selector?: string; html?: string; label?: string }[] = [];
  for (const item of details.items) {
    if (!isObject(item)) continue;
    const node = isObject(item.node) ? item.node : item.type === 'node' ? item : undefined;
    if (node) {
      targets.push({
        selector: str(node.selector) || undefined,
        html: str(node.snippet) || undefined,
        label: str(node.nodeLabel) || undefined,
      });
    } else if (typeof item.url === 'string' && /^https?:/.test(item.url)) {
      targets.push({ html: item.url });
    }
    if (targets.length >= MAX_ITEMS) break;
  }
  return targets;
}

/** Lighthouseの結果を、スコア・指標・指摘に変換します。 */
export function normalizeLighthouse(value: unknown, source: 'psi' | 'json'): LighthouseSummary {
  const lhr = extractLhr(value);
  const categories = lhr.categories as Json;
  const audits = lhr.audits as Json;
  const categoryOf = new Map<string, { id: string; title: string }>();
  const metricIds: string[] = [];
  const scores: LighthouseCategoryScore[] = [];
  for (const id of ['performance', 'accessibility', 'best-practices', 'seo']) {
    const category = categories[id];
    if (!isObject(category)) continue;
    const title = str(category.title) || id;
    scores.push({
      id,
      title,
      score: typeof category.score === 'number' ? Math.round(category.score * 100) : null,
    });
    for (const ref of Array.isArray(category.auditRefs) ? category.auditRefs : []) {
      if (!isObject(ref) || typeof ref.id !== 'string') continue;
      if (ref.group === 'metrics') metricIds.push(ref.id);
      else if (!categoryOf.has(ref.id)) categoryOf.set(ref.id, { id, title });
    }
  }
  if (!scores.length) throw new Error('Lighthouseの結果にカテゴリのスコアがありません。');

  const metrics: LighthouseMetric[] = metricIds.flatMap((id) => {
    const audit = audits[id];
    if (!isObject(audit)) return [];
    return [
      {
        id,
        title: str(audit.title) || id,
        displayValue: str(audit.displayValue),
        score: typeof audit.score === 'number' ? audit.score : null,
      },
    ];
  });

  const findings: LighthouseFinding[] = [];
  for (const [id, category] of categoryOf) {
    const audit = audits[id];
    if (!isObject(audit) || typeof audit.score !== 'number' || audit.score >= PASS_SCORE) continue;
    if (SKIPPED_MODES.has(str(audit.scoreDisplayMode))) continue;
    const { text, url } = cleanDescription(str(audit.description));
    const displayValue = str(audit.displayValue);
    const base = {
      ruleId: `lighthouse-${id}`,
      auditId: id,
      lighthouseCategory: category.id,
      category: 'lighthouse' as const,
      severity: severityOf(audit.score),
      title: `${str(audit.title) || id}（${category.title}）`,
      description: displayValue ? `${text}（${displayValue}）` : text,
      documentationUrl: url,
    };
    const targets = targetsOf(audit.details);
    if (!targets.length) findings.push({ ...base, id: base.ruleId });
    targets.forEach((target, index) =>
      findings.push({
        ...base,
        id: `${base.ruleId}-${index}`,
        selector: target.selector,
        html: target.html,
      }),
    );
  }

  const configSettings = isObject(lhr.configSettings) ? lhr.configSettings : {};
  return {
    source,
    url: str(lhr.finalDisplayedUrl) || str(lhr.finalUrl) || str(lhr.requestedUrl),
    fetchedAt: str(lhr.fetchTime) || new Date().toISOString(),
    formFactor: str(configSettings.formFactor),
    lighthouseVersion: str(lhr.lighthouseVersion),
    categories: scores,
    metrics,
    findings,
    warnings: (Array.isArray(lhr.runWarnings) ? lhr.runWarnings : []).filter(
      (warning): warning is string => typeof warning === 'string',
    ),
  };
}

/** スコアの評価（Lighthouseと同じ区切り: 90以上・50以上・50未満） */
export function scoreRating(score: number | null): 'good' | 'average' | 'poor' | 'none' {
  if (score === null) return 'none';
  return score >= 90 ? 'good' : score >= 50 ? 'average' : 'poor';
}

/** URLを比較用に正規化します（ハッシュと末尾のスラッシュを無視）。 */
export function sameDocumentUrl(a: string, b: string) {
  const normalize = (value: string) => {
    try {
      const url = new URL(value);
      url.hash = '';
      return url.href.replace(/\/$/, '');
    } catch {
      return value;
    }
  };
  return normalize(a) === normalize(b);
}
