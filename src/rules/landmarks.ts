import type { AuditResult, LandmarkItem } from '../types/audit';
import { explicitName, result } from './helpers';
import { uniqueSelector } from '../content/selector';
export function inspectLandmarks(root: ParentNode = document): {
  results: AuditResult[];
  landmarks: LandmarkItem[];
} {
  const results: AuditResult[] = [];
  const mains = Array.from(root.querySelectorAll('main,[role="main"]'));
  if (!mains.length)
    results.push(
      result(
        document.body,
        'landmark-main-missing',
        'landmark',
        'serious',
        'mainランドマークがありません',
        '主要コンテンツをmainで示してください。',
      ),
    );
  mains
    .slice(1)
    .forEach((el) =>
      results.push(
        result(
          el,
          'landmark-main-multiple',
          'landmark',
          'serious',
          'mainが複数あります',
          'mainランドマークは通常1つにします。',
        ),
      ),
    );
  for (const selector of ['nav,[role="navigation"]', 'aside,[role="complementary"]']) {
    const els = Array.from(root.querySelectorAll(selector));
    if (els.length > 1)
      els
        .filter((el) => !explicitName(el))
        .forEach((el) =>
          results.push(
            result(
              el,
              'landmark-name',
              'landmark',
              'moderate',
              'ランドマークに名前がありません',
              '同種のランドマークにはaria-label等で固有名を付けてください。',
            ),
          ),
        );
  }
  const landmarks = Array.from(
    root.querySelectorAll(
      'header,footer,main,nav,aside,form,[role="banner"],[role="contentinfo"],[role="navigation"],[role="complementary"],[role="search"],[role="main"]',
    ),
  ).map((el) => ({
    role: el.getAttribute('role') || el.localName,
    name: explicitName(el),
    selector: uniqueSelector(el),
  }));
  return { results, landmarks };
}
