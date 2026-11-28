import type { AuditResult } from '../types/audit';
import { accessibleName, isHiddenFromAT, result } from './helpers';

const VAGUE_LINK_TEXT =
  /^(こちら|ここ|詳細|詳しく|詳しくはこちら|もっと見る|続きを読む|more|click here|read more)$/iu;

/** ページ内リンクの参照先が存在するか。不正なエスケープでも例外を投げません。 */
export function fragmentTargetExists(href: string): boolean {
  const raw = href.slice(1);
  let fragment = raw;
  try {
    fragment = decodeURIComponent(raw);
  } catch {
    // 不正なパーセントエンコードは元の文字列のまま照合します。
  }
  // HTML仕様では「#top」は該当IDがなくても文書先頭を指します。
  if (fragment.toLowerCase() === 'top') return true;
  return !!(
    document.getElementById(fragment) ||
    document.getElementById(raw) ||
    document.getElementsByName(fragment).length
  );
}

export function inspectLinks(root: ParentNode = document): AuditResult[] {
  const out: AuditResult[] = [];
  const byName = new Map<string, { hrefs: Set<string>; links: Element[] }>();
  root.querySelectorAll('a').forEach((link) => {
    if (isHiddenFromAT(link)) return;
    const name = accessibleName(link);
    const hasHref = link.hasAttribute('href');
    const href = link.getAttribute('href')?.trim() ?? '';
    if (!name && hasHref)
      out.push(
        result(
          link,
          'link-empty',
          'link',
          'serious',
          '空のリンクです',
          'リンクの目的が分かる名前を指定してください。',
          { wcag: ['2.4.4', '4.1.2'] },
        ),
      );
    if (!hasHref && (link.hasAttribute('onclick') || link.getAttribute('role') === 'button'))
      out.push(
        result(
          link,
          'link-href-missing',
          'link',
          'review',
          'リンクにhrefがありません',
          '操作ならbuttonを使用してください。',
        ),
      );
    if (href === '#' || href.toLowerCase().startsWith('javascript:'))
      out.push(
        result(
          link,
          'link-href-suspicious',
          'link',
          'review',
          'リンク先を確認してください',
          `href="${href}"が適切か確認してください。`,
        ),
      );
    if (VAGUE_LINK_TEXT.test(name))
      out.push(
        result(
          link,
          'link-text-vague',
          'link',
          'review',
          'リンク文言が曖昧です',
          'リンクだけを読んでも目的が分かる文言か確認してください。',
          { wcag: ['2.4.4'] },
        ),
      );
    if (href.startsWith('#') && href.length > 1 && !fragmentTargetExists(href))
      out.push(
        result(
          link,
          'link-fragment-missing',
          'link',
          'moderate',
          'ページ内リンク先がありません',
          '参照先IDを確認してください。',
        ),
      );
    if (link.querySelector('button,input,select,textarea,a'))
      out.push(
        result(
          link,
          'link-nested-interactive',
          'interactive',
          'serious',
          'リンク内に操作要素があります',
          '操作要素を入れ子にしないでください。',
        ),
      );
    if (name && hasHref) {
      const entry = byName.get(name) ?? { hrefs: new Set<string>(), links: [] };
      entry.hrefs.add(href);
      entry.links.push(link);
      byName.set(name, entry);
    }
  });
  byName.forEach(({ hrefs, links }) => {
    if (hrefs.size > 1)
      links.forEach((link) =>
        out.push(
          result(
            link,
            'link-same-text-different-url',
            'link',
            'review',
            '同じ文言でリンク先が異なります',
            '文脈で区別できるか確認してください。',
          ),
        ),
      );
  });
  return out;
}
