import type { AuditResult } from '../types/audit';

/**
 * 独自ルールとaxe-coreで同じ観点を検査しているもの。
 * page: ページ単位の指摘（axe側で同ルールが1件でもあれば重複とみなす）
 * element: 要素単位の指摘（axe側で同じ要素が指摘されていれば重複とみなす）
 */
export const AXE_EQUIVALENTS: Record<string, { axe: string[]; scope: 'page' | 'element' }> = {
  'heading-h1-missing': { axe: ['page-has-heading-one'], scope: 'page' },
  'landmark-main-missing': { axe: ['landmark-one-main'], scope: 'page' },
  'image-alt-missing': { axe: ['image-alt'], scope: 'element' },
  'form-label-missing': { axe: ['label', 'select-name'], scope: 'element' },
  'button-empty': { axe: ['button-name'], scope: 'element' },
  'link-empty': { axe: ['link-name'], scope: 'element' },
  'tabindex-positive': { axe: ['tabindex'], scope: 'element' },
  'aria-hidden-focusable': { axe: ['aria-hidden-focus'], scope: 'element' },
  'link-nested-interactive': { axe: ['nested-interactive'], scope: 'element' },
  'svg-name': { axe: ['svg-img-alt'], scope: 'element' },
};

/** axe-coreが既に指摘している項目を独自ルールの結果から取り除きます。 */
export function dedupeAgainstAxe(
  custom: AuditResult[],
  axeHits: Map<string, Element[]>,
  resolve: (selector: string) => Element | null = (selector) => {
    try {
      return document.querySelector(selector);
    } catch {
      return null;
    }
  },
): AuditResult[] {
  return custom.filter((item) => {
    const equivalent = AXE_EQUIVALENTS[item.ruleId];
    if (!equivalent) return true;
    const hits = equivalent.axe.flatMap((rule) => axeHits.get(rule) ?? []);
    if (equivalent.scope === 'page') return !equivalent.axe.some((rule) => axeHits.has(rule));
    if (!item.selector || !hits.length) return true;
    const element = resolve(item.selector);
    return !element || !hits.includes(element);
  });
}
