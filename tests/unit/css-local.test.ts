import { describe, expect, it } from 'vitest';
import { buildCssBaseline, type CssBaselineData } from '../../src/baseline/build';
import {
  collectCssCandidates,
  endOfMonth,
  meetsTarget,
  resolveUsages,
  summarizeBaseline,
} from '../../src/baseline/usage';
import { validateCssLocally, type BrowserSupport } from '../../src/validator/local-css';

const noBrowser: BrowserSupport = { declaration: () => false, selector: () => true };

describe('ローカルCSS検査', () => {
  it('存在しないプロパティと正しくない値を行番号つきで指摘する', () => {
    const messages = validateCssLocally(
      'p {\n  colr: red;\n  color: 12px;\n  margin: 0;\n}',
      noBrowser,
    );
    expect(messages.map((message) => [message.type, message.firstLine])).toEqual([
      ['error', 2],
      ['error', 3],
    ]);
    expect(messages[0].message).toContain('colr');
    expect(messages[1].message).toContain('color');
    expect(messages[1].extract).toBe('セレクター: p\n3行目: color: 12px');
  });
  it('ブラウザが受け付ける宣言は誤りにしない', () => {
    const browser: BrowserSupport = {
      declaration: (property) => property === 'brand-new-property',
      selector: () => true,
    };
    expect(validateCssLocally('p { brand-new-property: auto; }', browser)).toEqual([]);
  });
  it('カスタムプロパティとvar()を含む値は検証しない', () => {
    expect(validateCssLocally(':root { --x: 1px } p { width: var(--x) }', noBrowser)).toEqual([]);
  });
  it('ブラウザが対応していないセレクターを警告する', () => {
    const browser: BrowserSupport = {
      declaration: () => true,
      selector: (selector) => !selector.includes(':unknown-state'),
    };
    const [message] = validateCssLocally('a:unknown-state { color: red }', browser);
    expect(message).toMatchObject({ type: 'warning' });
    expect(message.message).toContain('a:unknown-state');
  });
  it('構文エラーを指摘する', () => {
    // 「:」のない宣言（color red）は、css-treeが構文エラーとして報告します。
    const messages = validateCssLocally('p { color red; }', noBrowser);
    expect(messages.some((message) => message.message.startsWith('構文エラー'))).toBe(true);
  });
});

const data: CssBaselineData = buildCssBaseline({
  features: {
    grid: {
      kind: 'feature',
      name: 'Grid',
      status: {
        baseline: 'high',
        baseline_low_date: '2020-01-01',
        baseline_high_date: '2022-07-01',
      },
      compat_features: ['css.properties.display.grid', 'js.something'],
    },
    has: {
      kind: 'feature',
      name: ':has()',
      status: { baseline: 'low', baseline_low_date: '2023-12-19' },
      compat_features: ['css.selectors.has'],
    },
    'color-mix': {
      kind: 'feature',
      name: 'color-mix()',
      status: {
        baseline: 'low',
        baseline_low_date: '2023-05-09',
        by_compat_key: {
          'css.types.color.color-mix': {
            baseline: 'high',
            baseline_low_date: '≤2020-01-01',
            baseline_high_date: '2022-07-01',
          },
        },
      },
      compat_features: ['css.types.color.color-mix'],
    },
    anchor: {
      kind: 'feature',
      name: 'Anchor positioning',
      status: { baseline: false },
      compat_features: ['css.properties.anchor-name'],
    },
    old: { kind: 'moved', redirect_target: 'grid' },
  },
});

describe('Baseline', () => {
  it('web-featuresからCSSのキーだけを取り出し、キーごとの状態を優先する', () => {
    expect(Object.keys(data.keys).sort()).toEqual([
      'css.properties.anchor-name',
      'css.properties.display.grid',
      'css.selectors.has',
      'css.types.color.color-mix',
    ]);
    expect(data.keys['css.types.color.color-mix'].slice(1)).toEqual([
      2,
      '≤2020-01-01',
      '2022-07-01',
    ]);
    expect(data.keys['css.properties.anchor-name'][1]).toBe(0);
  });
  it('CSSから使っている機能を取り出し、データにあるものだけに対応づける', () => {
    const usages = resolveUsages(
      collectCssCandidates(
        '.a { display: grid; color: color-mix(in srgb, red, blue); anchor-name: --x }\n.b:has(img) { color: red }',
        'style.css',
      ),
      data,
    );
    expect(usages.map((usage) => usage.key).sort()).toEqual([
      'css.properties.anchor-name',
      'css.properties.display.grid',
      'css.selectors.has',
      'css.types.color.color-mix',
    ]);
    expect(usages.find((usage) => usage.key === 'css.selectors.has')).toMatchObject({
      source: 'style.css',
      line: 2,
      label: ':has()',
    });
  });
  it('基準（広く・新しく利用可能、年月指定）で判定する', () => {
    const has = data.keys['css.selectors.has'];
    expect(meetsTarget(has, { mode: 'high' })).toBe(false);
    expect(meetsTarget(has, { mode: 'low' })).toBe(true);
    expect(meetsTarget(has, { mode: 'date', month: '2023-11' })).toBe(false);
    expect(meetsTarget(has, { mode: 'date', month: '2023-12' })).toBe(true);
    expect(
      meetsTarget(data.keys['css.types.color.color-mix'], { mode: 'date', month: '2020-01' }),
    ).toBe(true);
    expect(meetsTarget(data.keys['css.properties.anchor-name'], { mode: 'low' })).toBe(false);
    expect(endOfMonth('2024-02')).toBe('2024-02-29');
  });
  it('機能ごとにまとめ、基準を満たさないもの・状態の低いものを先に並べる', () => {
    const usages = resolveUsages(
      collectCssCandidates(
        '.a { display: grid } .b { display: grid } .c:has(p) { anchor-name: --a }',
        'x',
      ),
      data,
    );
    const summaries = summarizeBaseline(usages, data, { mode: 'high' });
    expect(summaries.map((summary) => [summary.key, summary.meets, summary.usages.length])).toEqual(
      [
        ['css.properties.anchor-name', false, 1],
        ['css.selectors.has', false, 1],
        ['css.properties.display.grid', true, 2],
      ],
    );
  });
});
