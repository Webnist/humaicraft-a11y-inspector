import { describe, expect, it } from 'vitest';
import { classifyMessage } from '../../src/validator/classify';

const html = (message: string, type: 'error' | 'warning' | 'info' = 'error') =>
  classifyMessage('dom', { type, message });
const css = (message: string, extract = '', type: 'error' | 'warning' | 'info' = 'error') =>
  classifyMessage('css', { type, message, extract });

describe('W3C検査の結果の分類', () => {
  it('アクセシビリティに影響しうるHTMLの指摘を分類する', () => {
    for (const message of [
      'Duplicate ID “main”.',
      'Element “div” not allowed as child of element “ul” in this context.',
      'The element “button” must not appear as a descendant of the “a” element.',
      'Attribute “aria-label” not allowed on element “span” at this point.',
      'Bad value “tab-list” for attribute “role” on element “div”.',
      'Stray end tag “div”.',
      'An “img” element must have an “alt” attribute, except under certain conditions.',
    ])
      expect(html(message), message).toBe('a11y');
  });
  it('入れ子の判定は要素名の前方一致で誤って分類しない', () => {
    expect(html('Element “p” not allowed as child of element “article” in this context.')).toBe(
      'syntax',
    );
  });
  it('新しいHTMLの属性は誤検出の可能性として分類する', () => {
    expect(html('Attribute “popover” not allowed on element “div” at this point.')).toBe('modern');
    expect(html('Element “search” not allowed as child of element “body” in this context.')).toBe(
      'modern',
    );
  });
  it('それ以外のHTMLのエラー・警告は文法のみ、情報は分類しない', () => {
    expect(html('The “type” attribute is unnecessary for JavaScript resources.', 'warning')).toBe(
      'syntax',
    );
    expect(html('Trailing slash on void elements has no effect.', 'info')).toBeUndefined();
  });
  it('新しいCSSの書き方とベンダー拡張を誤検出の可能性として分類する', () => {
    expect(css('プロパティ「container-type」は存在しません')).toBe('modern');
    expect(css('構文エラー', 'セレクター: .card:has(img)\n3行目: color: red')).toBe('modern');
    expect(css('値エラー', 'セレクター: h1\n5行目: font-size: 5cqi')).toBe('modern');
    expect(css('値エラー', 'セレクター: & .title\n8行目: color: red')).toBe('modern');
    expect(css('値エラー', 'セレクター: a\n2行目: color: oklch(60% 0.1 250)')).toBe('modern');
    expect(css('「-webkit-appearance」は未知のベンダー拡張です', '', 'warning')).toBe('vendor');
  });
  it('それ以外のCSSのエラーは文法のみに分類する', () => {
    expect(css('プロパティ「colr」は存在しません', 'セレクター: p\n1行目: colr: red')).toBe(
      'syntax',
    );
  });
});
