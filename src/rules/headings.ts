import type { AuditResult, HeadingItem } from '../types/audit';
import { result } from './helpers';
import { uniqueSelector } from '../content/selector';
export function inspectHeadings(root: ParentNode = document): {
  results: AuditResult[];
  outline: HeadingItem[];
} {
  const els = Array.from(root.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]'));
  const results: AuditResult[] = [];
  const h1 = els.filter((el) => el.localName === 'h1');
  if (!h1.length)
    results.push(
      result(
        document.body,
        'heading-h1-missing',
        'heading',
        'serious',
        'h1がありません',
        'ページの主題を示すh1を確認してください。',
        { wcag: ['1.3.1', '2.4.6'] },
      ),
    );
  if (h1.length > 1)
    h1.slice(1).forEach((el) =>
      results.push(
        result(
          el,
          'heading-h1-multiple',
          'heading',
          'review',
          'h1が複数あります',
          '複数のh1が文書構造として適切か確認してください。',
        ),
      ),
    );
  let previous = 0;
  const outline = els.map((el) => {
    const role = el.getAttribute('role') === 'heading';
    const raw = role ? Number(el.getAttribute('aria-level')) : Number(el.localName.slice(1));
    const level = raw || 2;
    const text = el.textContent?.trim() ?? '';
    if (role && !el.hasAttribute('aria-level'))
      results.push(
        result(
          el,
          'heading-aria-level',
          'heading',
          'serious',
          'aria-levelがありません',
          'role="heading"にはaria-levelが必要です。',
        ),
      );
    if (!text)
      results.push(
        result(
          el,
          'heading-empty',
          'heading',
          'serious',
          '空の見出しです',
          '見出しには内容を記述してください。',
        ),
      );
    if (previous && level > previous + 1)
      results.push(
        result(
          el,
          'heading-level-skip',
          'heading',
          'moderate',
          '見出しレベルが飛んでいます',
          `H${previous}の次がH${level}です。`,
          { wcag: ['1.3.1'] },
        ),
      );
    previous = level;
    return { level, text: text || '(空)', selector: uniqueSelector(el) };
  });
  return { results, outline };
}
