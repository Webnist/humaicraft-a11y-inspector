import type { AuditResult } from '../types/audit';
import { accessibleName, explicitName, isHiddenFromAT, result } from './helpers';
const refs = (el: Element, attr: string) => {
  const value = el.getAttribute(attr);
  return value?.split(/\s+/).filter((id) => id && !document.getElementById(id)) ?? [];
};
export function inspectForms(root: ParentNode = document): AuditResult[] {
  const out: AuditResult[] = [];
  root.querySelectorAll('input:not([type="hidden"]),select,textarea').forEach((control) => {
    if (isHiddenFromAT(control)) return;
    const labels = (control as HTMLInputElement).labels;
    const labelled = !!labels?.length;
    if (!accessibleName(control))
      out.push(
        result(
          control,
          'form-label-missing',
          'form',
          'serious',
          'フォーム要素にラベルがありません',
          'labelまたは適切なアクセシブルネームを関連付けてください。',
          { wcag: ['1.3.1', '3.3.2', '4.1.2'] },
        ),
      );
    if (control.hasAttribute('placeholder') && !labelled && !explicitName(control))
      out.push(
        result(
          control,
          'form-placeholder-only',
          'form',
          'moderate',
          'placeholderだけに依存しています',
          '常時表示されるlabelを用意してください。',
        ),
      );
    for (const attr of ['aria-labelledby', 'aria-describedby'])
      if (refs(control, attr).length)
        out.push(
          result(
            control,
            'aria-reference-missing',
            'form',
            'serious',
            `${attr}の参照先がありません`,
            '存在する要素IDを指定してください。',
          ),
        );
  });
  root.querySelectorAll<HTMLLabelElement>('label[for]').forEach((label) => {
    if (!document.getElementById(label.htmlFor))
      out.push(
        result(
          label,
          'label-for-missing',
          'form',
          'serious',
          'labelの参照先がありません',
          'forと入力要素のidを一致させてください。',
        ),
      );
  });
  root.querySelectorAll('fieldset').forEach((fs) => {
    if (!fs.querySelector(':scope > legend'))
      out.push(
        result(
          fs,
          'fieldset-legend',
          'form',
          'moderate',
          'fieldsetにlegendがありません',
          'グループ名をlegendで示してください。',
        ),
      );
  });
  root
    .querySelectorAll('form button:not([type])')
    .forEach((button) =>
      out.push(
        result(
          button,
          'button-type',
          'form',
          'minor',
          'buttonのtypeがありません',
          '意図しない送信を防ぐためtypeを指定してください。',
        ),
      ),
    );
  return out;
}
