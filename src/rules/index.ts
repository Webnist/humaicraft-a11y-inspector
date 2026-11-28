import type { AuditResult } from '../types/audit';
import { inspectHeadings } from './headings';
import { inspectLandmarks } from './landmarks';
import { inspectImages } from './images';
import { inspectLinks } from './links';
import { inspectForms } from './forms';
import { inspectInteractive } from './interactive';
import { inspectSections } from './sections';
export function runRules() {
  const headings = inspectHeadings();
  const landmarks = inspectLandmarks();
  const results: AuditResult[] = [
    ...headings.results,
    ...landmarks.results,
    ...inspectImages(),
    ...inspectLinks(),
    ...inspectForms(),
    ...inspectInteractive(),
    ...inspectSections(),
  ];
  const unique = [
    ...new Map(results.map((item) => [`${item.ruleId}|${item.selector}`, item])).values(),
  ];
  return { results: unique, headings: headings.outline, landmarks: landmarks.landmarks };
}
