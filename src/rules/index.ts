import type { AuditResult } from '../types/audit';
import { inspectHeadings } from './headings';
import { inspectLandmarks } from './landmarks';
import { inspectImages } from './images';
import { inspectLinks } from './links';
import { inspectForms } from './forms';
import { inspectInteractive } from './interactive';
import { inspectSections } from './sections';
import { inspectStylesheets } from './stylesheets';
import { inspectStructure } from './structure';
export function runRules() {
  const headings = inspectHeadings();
  const landmarks = inspectLandmarks();
  const stylesheets = inspectStylesheets();
  const results: AuditResult[] = [
    ...headings.results,
    ...landmarks.results,
    ...inspectImages(),
    ...inspectLinks(),
    ...inspectForms(),
    ...inspectInteractive(),
    ...inspectSections(),
    ...inspectStructure(),
    ...stylesheets.results,
  ];
  const unique = [
    ...new Map(
      results.map((item) => [`${item.ruleId}|${item.selector}|${item.html}`, item]),
    ).values(),
  ];
  return {
    results: unique,
    headings: headings.outline,
    landmarks: landmarks.landmarks,
    notices: stylesheets.notices,
  };
}
