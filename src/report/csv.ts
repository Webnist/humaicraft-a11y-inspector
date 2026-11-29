import type { AuditResult, PageAudit } from '../types/audit';
import type { ValidatorRun } from '../types/validator';

/** Excelで日本語が文字化けしないよう、CSVの先頭に付けるUTF-8 BOM。 */
export const UTF8_BOM = '﻿';

export const csvEscape = (value: unknown) => {
  let text = String(value ?? '');
  // 表計算ソフトで数式として解釈されないようにします（CSVインジェクション対策）。
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
};

const HEADER = [
  'URL',
  'Page Title',
  'Source',
  'Category',
  'Severity',
  'Rule ID',
  'Title',
  'Description',
  'WCAG',
  'Selector',
  'HTML',
  'Checked At',
];

const SOURCE_LABELS: Partial<Record<AuditResult['category'], string>> = {
  accessibility: 'axe-core',
  ai: 'Gemini Nano（AI推測）',
  lighthouse: 'Lighthouse',
};

export function auditToCsv(
  audit: PageAudit,
  validator: ValidatorRun[] = [],
  extra: AuditResult[] = [],
) {
  const rows = [
    HEADER,
    ...[...audit.results, ...extra].map((r) => [
      audit.url,
      audit.title,
      SOURCE_LABELS[r.category] ?? '独自ルール',
      r.category,
      r.severity,
      r.ruleId,
      r.title,
      r.description,
      r.wcag?.join(' / ') ?? '',
      r.selector ?? '',
      r.html ?? '',
      audit.checkedAt,
    ]),
    ...validator.flatMap((run) =>
      run.messages.map((m) => [
        audit.url,
        audit.title,
        `W3C (${run.label})`,
        run.target === 'css' ? 'css' : 'html',
        m.type,
        '',
        m.message,
        m.explanation ?? '',
        '',
        m.firstLine !== undefined ? `${m.firstLine}:${m.firstColumn ?? ''}` : '',
        m.extract ?? '',
        audit.checkedAt,
      ]),
    ),
  ];
  return rows.map((row) => row.map(csvEscape).join(',')).join('\r\n');
}

/** 例: wai-report_example.com_20261128-1530.csv */
export function reportFileName(url: string, checkedAt: string, extension: string) {
  let host = 'page';
  try {
    host = new URL(url).hostname || 'local-file';
  } catch {
    // 解析できないURLは既定名を使います。
  }
  const date = new Date(checkedAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = Number.isNaN(date.getTime())
    ? 'unknown'
    : `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
  return `wai-report_${host.replace(/[^a-z0-9.-]/gi, '_')}_${stamp}.${extension}`;
}
