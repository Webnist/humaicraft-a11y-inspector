import type { AuditResult, AuditSeverity } from '../types/audit';

let serial = 0;

/** AI判定の結果を、既存の指摘カードで表示できる形にします。 */
export function aiResult(
  target: { selector: string; html: string },
  ruleId: string,
  title: string,
  description: string,
  options: { severity?: AuditSeverity; wcag?: string[]; fixExample?: string } = {},
): AuditResult {
  return {
    id: `${ruleId}-${serial++}`,
    ruleId,
    category: 'ai',
    severity: options.severity ?? 'review',
    title,
    description,
    wcag: options.wcag,
    selector: target.selector,
    html: target.html,
    fixExample: options.fixExample || undefined,
  };
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export const quote = (value: string) => `「${value.replace(/[「」]/g, '')}」`;
