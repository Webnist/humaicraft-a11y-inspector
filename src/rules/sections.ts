import type { AuditResult } from '../types/audit';
import { result } from './helpers';
export function inspectSections(root: ParentNode = document): AuditResult[] {
  const out: AuditResult[] = [];
  root.querySelectorAll('section,article').forEach((el) => {
    if (!el.querySelector('h1,h2,h3,h4,h5,h6,[role="heading"]'))
      out.push(
        result(
          el,
          `${el.localName}-heading`,
          'heading',
          'review',
          `${el.localName}に見出しがありません`,
          '内容を説明する見出しが必要か確認してください。',
        ),
      );
    if (el.localName === 'article' && !el.textContent?.trim())
      out.push(
        result(
          el,
          'article-empty',
          'heading',
          'moderate',
          'articleが空です',
          '空の要素を削除してください。',
        ),
      );
  });
  return out;
}
