export const SEVERITY_LABELS = {
  critical: '重大',
  serious: '深刻',
  moderate: '中程度',
  minor: '軽微',
  review: '要確認',
  info: '情報',
} as const;
export const RESTRICTED_URL =
  /^(chrome|chrome-extension|devtools|view-source):|^https:\/\/chromewebstore\.google\.com\//;

export function unsupportedPageReason(url: string | undefined): string | undefined {
  if (!url) return undefined;
  if (RESTRICTED_URL.test(url)) return 'Chromeの内部ページまたはChrome Web Storeは検査できません。';
  try {
    const parsed = new URL(url);
    if (parsed.pathname.toLowerCase().endsWith('.pdf'))
      return 'ChromeのPDFビューアは検査できません。';
  } catch {
    return 'ページURLを解析できません。';
  }
  return undefined;
}

export function permissionPattern(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'file:') return 'file:///*';
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return `${parsed.origin}/*`;
  } catch {
    return undefined;
  }
  return undefined;
}
