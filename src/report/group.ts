import type { AuditResult, AuditSeverity } from '../types/audit';

/** 重大度の優先順（小さいほど重い） */
export const SEVERITY_RANK: Record<AuditSeverity, number> = {
  critical: 0,
  serious: 1,
  moderate: 2,
  minor: 3,
  review: 4,
  info: 5,
};

export interface ResultGroup {
  /** グループの識別子（ルールID） */
  key: string;
  title: string;
  /** グループ内で最も重い重大度 */
  severity: AuditSeverity;
  items: AuditResult[];
  /** 全件で説明文が同じならその説明文（グループに1回だけ表示します） */
  sharedDescription?: string;
}

/** 指摘をルールIDごとにまとめ、重大度の重い順・件数の多い順に並べます。 */
export function groupResults(results: AuditResult[]): ResultGroup[] {
  const groups = new Map<string, ResultGroup>();
  for (const result of results) {
    const group = groups.get(result.ruleId);
    if (!group) {
      groups.set(result.ruleId, {
        key: result.ruleId,
        title: result.title,
        severity: result.severity,
        items: [result],
      });
      continue;
    }
    group.items.push(result);
    if (SEVERITY_RANK[result.severity] < SEVERITY_RANK[group.severity])
      group.severity = result.severity;
  }
  return [...groups.values()]
    .map((group) => {
      const description = group.items[0].description;
      return group.items.every((item) => item.description === description)
        ? { ...group, sharedDescription: description }
        : group;
    })
    .sort(
      (a, b) =>
        SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.items.length - a.items.length,
    );
}

const TYPE_RANK = { error: 0, warning: 1, info: 2 } as const;

export interface MessageGroup<T> {
  key: string;
  type: keyof typeof TYPE_RANK;
  message: string;
  items: T[];
}

/** W3C検査の結果を、種別とメッセージが同じものごとにまとめます（エラー・警告・情報の順）。 */
export function groupMessages<T extends { message: { type: string; message: string } }>(
  entries: T[],
): MessageGroup<T>[] {
  const groups = new Map<string, MessageGroup<T>>();
  for (const entry of entries) {
    const type = (
      entry.message.type in TYPE_RANK ? entry.message.type : 'info'
    ) as keyof typeof TYPE_RANK;
    const key = `${type}|${entry.message.message}`;
    const group = groups.get(key);
    if (group) group.items.push(entry);
    else groups.set(key, { key, type, message: entry.message.message, items: [entry] });
  }
  return [...groups.values()].sort(
    (a, b) => TYPE_RANK[a.type] - TYPE_RANK[b.type] || b.items.length - a.items.length,
  );
}
