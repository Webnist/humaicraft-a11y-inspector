import type { ReadingItem } from '../types/ai';
import type { AuditResult } from '../types/audit';

export interface ReadingOrderJump {
  /** 直前に読み上げる行 */
  from: number;
  /** 見た目では前にあるのに後から読み上げる行 */
  to: number;
  direction: 'up' | 'left';
}

const measurable = (item: ReadingItem) => item.width > 1 && item.height > 1 && !item.pinned;

/**
 * 1.3.2 意味のある順序: 読み上げ順（DOM順）で次の行が、見た目では明らかに前（同じ列の上、同じ行の左）にある箇所。
 * 段組みで次の列へ移る場合（横方向に重ならない）は対象外です。
 */
export function readingOrderJumps(items: ReadingItem[], gap = 40): ReadingOrderJump[] {
  const visible = items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => measurable(item));
  const out: ReadingOrderJump[] = [];
  for (let i = 1; i < visible.length; i++) {
    const { item: prev, index: from } = visible[i - 1];
    const { item: next, index: to } = visible[i];
    const horizontal =
      Math.min(prev.left + prev.width, next.left + next.width) - Math.max(prev.left, next.left);
    const vertical =
      Math.min(prev.top + prev.height, next.top + next.height) - Math.max(prev.top, next.top);
    if (next.top + next.height < prev.top - gap && horizontal > 0)
      out.push({ from, to, direction: 'up' });
    else if (
      vertical > Math.min(prev.height, next.height) / 2 &&
      next.left + next.width < prev.left - gap
    )
      out.push({ from, to, direction: 'left' });
  }
  return out;
}

let serial = 0;
const clip = (value: string) => (value.length > 40 ? `${value.slice(0, 40)}…` : value);

export function readingOrderResults(items: ReadingItem[], max = 10): AuditResult[] {
  return readingOrderJumps(items)
    .slice(0, max)
    .map(({ from, to, direction }) => ({
      id: `reading-order-jump-${serial++}`,
      ruleId: 'reading-order-jump',
      category: 'manual',
      severity: 'review',
      title: '読み上げ順と見た目の順序が食い違っている可能性があります',
      description:
        `「${clip(items[from].speech)}」の次に「${clip(items[to].speech)}」を読み上げますが、後者は画面上で${direction === 'up' ? '上' : '左'}にあります。` +
        'CSS（order、position、flex-direction: row-reverse等）で表示位置を入れ替えていないか確認し、意味のある順序ならDOMの順序も合わせてください。',
      wcag: ['1.3.2', '2.4.3'],
      selector: items[to].selector,
      html: items[to].html,
    }));
}

/** 読み上げ文の一覧をテキストにします（コピー・AIへの入力用）。 */
export const readingTranscript = (items: ReadingItem[]) =>
  items.map((item, index) => `${index + 1}. ${item.speech}`).join('\n');
