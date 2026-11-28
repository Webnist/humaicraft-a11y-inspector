import type { AuditResult } from '../types/audit';
import { accessibleName, isHiddenFromAT, result } from './helpers';
export function inspectImages(root: ParentNode = document): AuditResult[] {
  const out: AuditResult[] = [];
  root.querySelectorAll('img').forEach((img) => {
    if (!img.hasAttribute('alt'))
      out.push(
        result(
          img,
          'image-alt-missing',
          'image',
          'serious',
          '画像にalt属性がありません',
          '意味のある代替テキスト、または装飾画像なら空のaltを指定してください。',
          { wcag: ['1.1.1'] },
        ),
      );
    else if (!img.alt) {
      const parent = img.closest('a,button');
      out.push(
        result(
          img,
          'image-alt-empty',
          'image',
          parent && !accessibleName(parent) ? 'serious' : 'review',
          'altが空です',
          '装飾画像として適切か確認してください。',
        ),
      );
    } else if (/(^https?:|\.(jpe?g|png|gif|webp|svg)$|^(image|banner)[-_]?\d*)/i.test(img.alt))
      out.push(
        result(
          img,
          'image-alt-suspicious',
          'image',
          'review',
          'altが説明的でない可能性があります',
          'ファイル名やURLではなく画像の目的を説明してください。',
        ),
      );
    if (!img.hasAttribute('width') || !img.hasAttribute('height'))
      out.push(
        result(
          img,
          'image-dimensions',
          'performance',
          'minor',
          '画像の寸法指定がありません',
          'widthとheightでレイアウト領域を確保してください。',
        ),
      );
  });
  root.querySelectorAll('svg').forEach((svg) => {
    if (isHiddenFromAT(svg) || ['presentation', 'none'].includes(svg.getAttribute('role') ?? ''))
      return;
    // 名前を持つリンク・ボタン内のアイコンSVGは装飾として扱えるため除外します。
    const control = svg.parentElement?.closest('a,button,[role="button"],[role="link"]');
    if (control && accessibleName(control)) return;
    if (svg.parentElement?.closest('svg')) return;
    if (!accessibleName(svg))
      out.push(
        result(
          svg,
          'svg-name',
          'image',
          'review',
          'SVGにアクセシブルネームがありません',
          '意味のある画像か装飾かを確認してください。',
        ),
      );
  });
  return out;
}
