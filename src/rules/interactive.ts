import type { AuditResult } from '../types/audit';
import { accessibleName, isHiddenFromAT, result } from './helpers';
export function inspectInteractive(root: ParentNode = document): AuditResult[] {
  const out: AuditResult[] = [];
  root.querySelectorAll('[tabindex]').forEach((el) => {
    const value = Number(el.getAttribute('tabindex'));
    if (value > 0)
      out.push(
        result(
          el,
          'tabindex-positive',
          'interactive',
          'moderate',
          '正のtabindexです',
          'DOM順と自然なフォーカス順を使用してください。',
        ),
      );
  });
  root.querySelectorAll('[role="button"]').forEach((el) => {
    const nativelyFocusable =
      ['button', 'input', 'select', 'textarea'].includes(el.localName) ||
      (el.localName === 'a' && el.hasAttribute('href'));
    if (!el.hasAttribute('tabindex') && !nativelyFocusable)
      out.push(
        result(
          el,
          'role-button-tabindex',
          'interactive',
          'serious',
          'role="button"がフォーカスできません',
          'button要素を使うかtabindexとキーボード操作を実装してください。',
        ),
      );
  });
  root.querySelectorAll('[aria-hidden="true"]').forEach((el) => {
    const focusable = Array.from(
      el.querySelectorAll('a[href],button,input,select,textarea,[tabindex]'),
    ).some(
      (child) =>
        child.getAttribute('tabindex') !== '-1' &&
        !child.hasAttribute('disabled') &&
        !(child.localName === 'input' && child.getAttribute('type') === 'hidden'),
    );
    if (focusable)
      out.push(
        result(
          el,
          'aria-hidden-focusable',
          'interactive',
          'serious',
          'aria-hidden内にフォーカス可能要素があります',
          'フォーカス対象をaria-hiddenの外へ移してください。',
        ),
      );
  });
  root.querySelectorAll('button').forEach((el) => {
    if (!isHiddenFromAT(el) && !accessibleName(el))
      out.push(
        result(
          el,
          'button-empty',
          'interactive',
          'serious',
          '空のボタンです',
          'ボタンの目的が分かる名前を指定してください。',
        ),
      );
  });
  return out;
}
