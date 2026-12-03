import { parse, walk, type CssNode, type WalkContext } from 'css-tree';
import type { HtmlUsage } from '../content/html-usage';
import type { BaselineData, BaselineLevel } from './build';

/** ページで使われている機能の候補（BCDのキーの候補と、表示名・場所） */
interface Candidate {
  keys: string[];
  /** 関数名（css.types.*の末尾で探します） */
  fn?: string;
  label: string;
  source: string;
  line?: number;
  /** 使われている箇所の数（HTMLは要素ごとに数えずに集計済みです） */
  count?: number;
  /** HTMLの要素のセレクター（ハイライト用） */
  selector?: string;
}

export interface BaselineUsage {
  key: string;
  label: string;
  source: string;
  line?: number;
  count?: number;
  selector?: string;
}

/** HTMLの使用状況の出どころの表示名 */
export const HTML_SOURCE = 'HTML（現在のDOM）';

/** ページの要素・属性・属性値を、BCDのキーの候補にします。 */
export function htmlCandidates(usages: HtmlUsage[]): Candidate[] {
  return usages.map(({ element, attribute, value, count, selector }) => {
    const base = { source: HTML_SOURCE, count, selector };
    if (!attribute) return { ...base, keys: [`html.elements.${element}`], label: `<${element}>` };
    if (!value)
      return {
        ...base,
        keys: [`html.elements.${element}.${attribute}`, `html.global_attributes.${attribute}`],
        label: `<${element} ${attribute}>`,
      };
    return {
      ...base,
      keys:
        element === 'input' && attribute === 'type'
          ? [`html.elements.input.type_${value}`]
          : [
              `html.elements.${element}.${attribute}.${value}`,
              `html.global_attributes.${attribute}.${value}`,
            ],
      label: `<${element} ${attribute}="${value}">`,
    };
  });
}

/** CSSから、使われているプロパティ・値のキーワード・セレクター・@規則・関数を取り出します。 */
export function collectCssCandidates(text: string, source: string): Candidate[] {
  const out: Candidate[] = [];
  let ast: CssNode;
  try {
    // 解析できない部分は読み飛ばします（構文エラーはローカルCSS検査で報告します）。
    ast = parse(text, { positions: true, onParseError: () => undefined });
  } catch {
    return out;
  }
  let property: string | undefined;
  walk(ast, {
    enter(this: WalkContext, node: CssNode) {
      const line = node.loc?.start.line;
      switch (node.type) {
        case 'Declaration':
          property = node.property.toLowerCase();
          if (!property.startsWith('--'))
            out.push({ keys: [`css.properties.${property}`], label: property, source, line });
          break;
        case 'Identifier':
          // 値のキーワード（例: display: grid の grid）。プロパティの値として登録されているものだけを数えます。
          if (property && this.declaration)
            out.push({
              keys: [`css.properties.${property}.${node.name.toLowerCase()}`],
              label: `${property}: ${node.name}`,
              source,
              line,
            });
          break;
        case 'Function':
          if (this.declaration)
            out.push({
              keys: [],
              fn: node.name.toLowerCase(),
              label: `${node.name}()`,
              source,
              line,
            });
          break;
        case 'PseudoClassSelector':
          out.push({
            keys: [`css.selectors.${node.name.toLowerCase()}`],
            label: `:${node.name}${node.children ? '()' : ''}`,
            source,
            line,
          });
          break;
        case 'PseudoElementSelector':
          out.push({
            keys: [`css.selectors.${node.name.toLowerCase()}`],
            label: `::${node.name}`,
            source,
            line,
          });
          break;
        case 'NestingSelector':
          out.push({ keys: ['css.selectors.nesting'], label: 'CSSのネスト（&）', source, line });
          break;
        case 'Atrule':
          if (!/^-(webkit|moz|ms|o)-/i.test(node.name))
            out.push({
              keys: [`css.at-rules.${node.name.toLowerCase()}`],
              label: `@${node.name}`,
              source,
              line,
            });
          break;
        case 'Rule':
          // 入れ子のルールの中ではプロパティを引き継がないようにします。
          property = undefined;
          break;
      }
    },
  });
  return out;
}

/** css.types.* の末尾（関数名）から、キーを引くための索引を作ります。 */
function functionIndex(data: BaselineData) {
  const index = new Map<string, string>();
  for (const key of Object.keys(data.keys)) {
    if (!key.startsWith('css.types.')) continue;
    const name = key.slice(key.lastIndexOf('.') + 1);
    const current = index.get(name);
    // 同じ名前なら、短い（より基本的な）キーを使います。
    if (!current || key.length < current.length) index.set(name, key);
  }
  return index;
}

/** 候補を、Baselineのデータにあるキーに対応づけます。データにないもの（一般的な値など）は除きます。 */
export function resolveUsages(candidates: Candidate[], data: BaselineData): BaselineUsage[] {
  const functions = functionIndex(data);
  const out: BaselineUsage[] = [];
  for (const candidate of candidates) {
    const key = candidate.fn
      ? functions.get(candidate.fn)
      : candidate.keys.find((value) => value in data.keys);
    if (!key) continue;
    const { label, source, line, count, selector } = candidate;
    out.push({
      key,
      label,
      source,
      ...(line ? { line } : {}),
      ...(count ? { count } : {}),
      ...(selector ? { selector } : {}),
    });
  }
  return out;
}

export type BaselineTarget =
  | { mode: 'high' }
  | { mode: 'low' }
  /** 年月（YYYY-MM）の時点で、主要ブラウザのすべてが対応済み（新しく利用可能）だったか */
  | { mode: 'date'; month: string };

export const LEVEL_LABELS: Record<BaselineLevel, string> = {
  2: '広く利用可能',
  1: '新しく利用可能',
  0: '限定的',
};

/** 日付の「≤2020-01-01」（この日以前）の記号を外します。 */
const plainDate = (date: string) => date.replace(/^≤/, '');

/** 年月の最終日（YYYY-MM-DD）。 */
export function endOfMonth(month: string) {
  const [year, value] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, value, 0)).getUTCDate();
  return `${month}-${String(last).padStart(2, '0')}`;
}

export function meetsTarget(
  [, level, low]: BaselineData['keys'][string],
  target: BaselineTarget,
): boolean {
  if (target.mode === 'high') return level === 2;
  if (target.mode === 'low') return level >= 1;
  return !!low && /^\d{4}-\d{2}$/.test(target.month) && plainDate(low) <= endOfMonth(target.month);
}

export interface BaselineFeatureSummary {
  key: string;
  feature: string;
  featureId: string;
  level: BaselineLevel;
  low: string;
  high: string;
  meets: boolean;
  /** HTMLかCSSか */
  kind: 'html' | 'css';
  /** 使われている箇所の合計 */
  total: number;
  usages: BaselineUsage[];
}

/** 使われている機能を、BCDのキーごとにまとめて基準と照らし合わせます。基準を満たさないもの・状態の低いもの順。 */
export function summarizeBaseline(
  usages: BaselineUsage[],
  data: BaselineData,
  target: BaselineTarget,
): BaselineFeatureSummary[] {
  const byKey = new Map<string, BaselineFeatureSummary>();
  for (const usage of usages) {
    const entry = data.keys[usage.key];
    if (!entry) continue;
    const existing = byKey.get(usage.key);
    if (existing) {
      existing.usages.push(usage);
      existing.total += usage.count ?? 1;
      continue;
    }
    const [featureIndex, level, low, high] = entry;
    const [featureId, feature] = data.features[featureIndex];
    byKey.set(usage.key, {
      key: usage.key,
      feature,
      featureId,
      level,
      low,
      high,
      meets: meetsTarget(entry, target),
      kind: usage.key.startsWith('html.') ? 'html' : 'css',
      total: usage.count ?? 1,
      usages: [usage],
    });
  }
  return [...byKey.values()].sort(
    (a, b) => Number(a.meets) - Number(b.meets) || a.level - b.level || b.total - a.total,
  );
}
