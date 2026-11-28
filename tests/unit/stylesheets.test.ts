import { beforeEach, describe, expect, it } from 'vitest';
import {
  animates,
  focusBase,
  inspectStylesheets,
  removesOutline,
  splitSelectorList,
} from '../../src/rules/stylesheets';

function setup(css: string, body = '<button>保存</button><a href="/">リンク</a>') {
  document.head.innerHTML = `<style>${css}</style>`;
  document.body.innerHTML = body;
  return inspectStylesheets();
}
const ids = (css: string, body?: string) => setup(css, body).results.map((r) => r.ruleId);

beforeEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

describe('フォーカス表示の削除', () => {
  it('代わりの表示がないoutline: noneを検出する', () => {
    const { results } = setup('button:focus { outline: none; }');
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      ruleId: 'css-focus-outline-removed',
      category: 'css',
      severity: 'serious',
    });
    expect(results[0].html).toContain('outline');
  });
  it('outline: 0 と outline-width: 0 も検出する', () => {
    expect(ids('a:focus { outline: 0; }')).toContain('css-focus-outline-removed');
    expect(ids('a:focus { outline-width: 0; }')).toContain('css-focus-outline-removed');
  });
  it(':focus-visibleで表示を補っていれば指摘しない', () => {
    expect(
      ids('button:focus { outline: none; } button:focus-visible { outline: 2px solid blue; }'),
    ).toHaveLength(0);
  });
  it(':focus:not(:focus-visible) の推奨パターンは指摘しない', () => {
    expect(ids('a:focus:not(:focus-visible) { outline: none; }')).toHaveLength(0);
  });
  it('同じルールでbox-shadowを指定していれば指摘しない', () => {
    expect(ids('a:focus { outline: 0; box-shadow: 0 0 0 3px #155eef; }')).toHaveLength(0);
  });
  it('border: none は代わりの表示とみなさない', () => {
    expect(ids('a:focus { outline: none; border: none; }')).toContain('css-focus-outline-removed');
  });
  it('ページに一致する要素がなければ要確認にする', () => {
    const { results } = setup('.missing:focus { outline: none; }');
    expect(results[0]?.severity).toBe('review');
    expect(results[0]?.selector).toBeUndefined();
  });
  it('@media内のルールも検査する', () => {
    expect(ids('@media screen { button:focus { outline: none; } }')).toContain(
      'css-focus-outline-removed',
    );
  });
});

describe('prefers-reduced-motion', () => {
  const spinning =
    '@keyframes spin { to { transform: rotate(1turn); } } .spin { animation: spin 1s infinite; }';
  it('対応のないアニメーションを検出する', () => {
    expect(ids(spinning, '<div class="spin"></div>')).toContain('css-reduced-motion-missing');
  });
  it('prefers-reduced-motionの指定があれば指摘しない', () => {
    expect(
      ids(
        `${spinning} @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }`,
        '<div class="spin"></div>',
      ),
    ).toHaveLength(0);
  });
  it('ページで使われていないアニメーションは対象外にする', () => {
    expect(ids(spinning, '<div></div>')).toHaveLength(0);
  });
  it('短いトランジションは対象外にする', () => {
    expect(ids('a { transition: color 0.2s ease; }')).toHaveLength(0);
    expect(ids('a { transition: transform 800ms ease; }')).toContain('css-reduced-motion-missing');
  });
});

describe('補助関数', () => {
  it('括弧内のカンマを無視してセレクターを分割する', () => {
    expect(splitSelectorList('a:is(.x, .y):focus, button:focus')).toEqual([
      'a:is(.x, .y):focus',
      'button:focus',
    ]);
  });
  it('フォーカス擬似クラスを除いた対象セレクターを求める', () => {
    expect(focusBase('button:focus-visible')).toBe('button');
    expect(focusBase(':focus')).toBe('*');
    expect(focusBase('.menu:focus-within a:focus')).toBe('.menu:focus-within a');
  });
  it('outlineの削除とアニメーションを判定する', () => {
    expect(removesOutline(new Map([['outline', '2px solid red']]))).toBe(false);
    expect(removesOutline(new Map([['outline-style', 'none']]))).toBe(true);
    expect(animates(new Map([['animation', 'none']]))).toBe(false);
    expect(animates(new Map([['animation-name', 'fade']]))).toBe(true);
  });
});
