export type AuditSeverity = 'critical' | 'serious' | 'moderate' | 'minor' | 'review' | 'info';
export type AuditCategory =
  | 'accessibility'
  | 'html'
  | 'heading'
  | 'landmark'
  | 'image'
  | 'link'
  | 'form'
  | 'interactive'
  | 'css'
  | 'ai'
  | 'performance'
  | 'manual'
  | 'lighthouse';
export interface AuditResult {
  id: string;
  ruleId: string;
  category: AuditCategory;
  severity: AuditSeverity;
  title: string;
  description: string;
  help?: string;
  wcag?: string[];
  selector?: string;
  html?: string;
  elementIndex?: number;
  fixExample?: string;
  documentationUrl?: string;
}
export interface HeadingItem {
  level: number;
  text: string;
  selector: string;
}
export interface LandmarkItem {
  role: string;
  name: string;
  selector: string;
}
export interface PageAudit {
  url: string;
  title: string;
  checkedAt: string;
  axeVersion: string;
  results: AuditResult[];
  passes: number;
  headings: HeadingItem[];
  landmarks: LandmarkItem[];
  /** 外部CSSのURL（W3C CSS検査で取得します） */
  stylesheets: string[];
  html: string;
  notices: string[];
}
