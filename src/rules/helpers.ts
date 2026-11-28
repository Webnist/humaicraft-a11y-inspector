import type { AuditCategory, AuditResult, AuditSeverity } from '../types/audit';
import { uniqueSelector } from '../content/selector';
let serial = 0;
export const result = (
  el: Element,
  ruleId: string,
  category: AuditCategory,
  severity: AuditSeverity,
  title: string,
  description: string,
  extra: Partial<AuditResult> = {},
): AuditResult => ({
  id: `${ruleId}-${serial++}`,
  ruleId,
  category,
  severity,
  title,
  description,
  selector: uniqueSelector(el),
  html: el.outerHTML.slice(0, 1000),
  ...extra,
});

const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();

/** 支援技術から隠されている要素かどうか（名前計算の対象外とする）。 */
export const isHiddenFromAT = (el: Element): boolean => {
  if (el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('hidden')) return true;
  if (typeof getComputedStyle !== 'function') return false;
  const style = getComputedStyle(el);
  return style.display === 'none' || style.visibility === 'hidden';
};

const FORM_CONTROLS = new Set(['input', 'select', 'textarea']);

/** aria-labelledby・aria-label・titleなど、内容に依存しない明示的な名前だけを返します。 */
export const explicitName = (el: Element): string => {
  const labelledby = el.getAttribute('aria-labelledby');
  if (labelledby) {
    const name = normalize(
      labelledby
        .split(/\s+/)
        .map((id) => {
          const ref = document.getElementById(id);
          return ref ? contentText(ref, true) : '';
        })
        .join(' '),
    );
    if (name) return name;
  }
  return normalize(el.getAttribute('aria-label') ?? '');
};

/** 子孫のテキスト・画像のalt・SVGのtitleから名前を組み立てます。 */
function contentText(node: Node, includeHidden = false): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  if (!(node instanceof Element)) return '';
  if (!includeHidden && isHiddenFromAT(node)) return '';
  const label = node.getAttribute('aria-label')?.trim();
  if (label) return label;
  if (node.localName === 'img' || node.localName === 'area') return node.getAttribute('alt') ?? '';
  if (node.localName === 'input') return inputName(node as HTMLInputElement);
  if (node.localName === 'svg') {
    const title = node.querySelector(':scope > title')?.textContent;
    if (title?.trim()) return title;
  }
  if (FORM_CONTROLS.has(node.localName)) return '';
  return Array.from(node.childNodes)
    .map((child) => contentText(child, includeHidden))
    .join(' ');
}

function inputName(input: HTMLInputElement): string {
  const type = (input.getAttribute('type') ?? 'text').toLowerCase();
  if (type === 'image') return input.getAttribute('alt') ?? input.value ?? '';
  if (type === 'submit') return input.getAttribute('value') || '送信';
  if (type === 'reset') return input.getAttribute('value') || 'リセット';
  if (type === 'button') return input.getAttribute('value') ?? '';
  return '';
}

/**
 * accname仕様を簡略化したアクセシブルネーム算出。
 * aria-labelledby → aria-label → 要素固有の名前（alt・value・label要素）→ 子孫の内容 → title の順に評価します。
 */
export const accessibleName = (el: Element): string => {
  const explicit = explicitName(el);
  if (explicit) return explicit;
  if (el.localName === 'img' || el.localName === 'area')
    return normalize(el.getAttribute('alt') ?? '') || normalize(el.getAttribute('title') ?? '');
  if (FORM_CONTROLS.has(el.localName)) {
    const own = el.localName === 'input' ? normalize(inputName(el as HTMLInputElement)) : '';
    if (own) return own;
    const labels = (el as HTMLInputElement).labels;
    const labelText = labels
      ? normalize(
          Array.from(labels)
            .map((label) => contentText(label))
            .join(' '),
        )
      : '';
    return labelText || normalize(el.getAttribute('title') ?? '');
  }
  const content = Array.from(el.childNodes)
    .map((child) => contentText(child))
    .join(' ');
  return normalize(content) || normalize(el.getAttribute('title') ?? '');
};
