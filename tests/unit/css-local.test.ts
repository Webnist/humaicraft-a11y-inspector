import { describe, expect, it } from 'vitest';
import { buildBaseline, type BaselineData } from '../../src/baseline/build';
import { collectHtmlUsage } from '../../src/content/html-usage';
import {
  collectCssCandidates,
  endOfMonth,
  htmlCandidates,
  meetsTarget,
  resolveUsages,
  summarizeBaseline,
} from '../../src/baseline/usage';
import { validateCssLocally, type BrowserSupport } from '../../src/validator/local-css';
import { cssContext, formatCss, isMinifiedCss } from '../../src/validator/format-css';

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

const data: BaselineData = buildBaseline({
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
    dialog: {
      kind: 'feature',
      name: '<dialog>',
      status: {
        baseline: 'high',
        baseline_low_date: '2022-03-14',
        baseline_high_date: '2024-09-14',
      },
      compat_features: ['html.elements.dialog', 'html.elements.dialog.closedby'],
    },
    popover: {
      kind: 'feature',
      name: 'Popover',
      status: { baseline: 'low', baseline_low_date: '2024-04-16' },
      compat_features: ['html.global_attributes.popover'],
    },
    'input-date': {
      kind: 'feature',
      name: 'Date input',
      status: {
        baseline: 'high',
        baseline_low_date: '2021-04-26',
        baseline_high_date: '2023-10-26',
      },
      compat_features: ['html.elements.input.type_date'],
    },
    old: { kind: 'moved', redirect_target: 'grid' },
  },
});

describe('Baseline', () => {
  it('web-featuresからHTML・CSSのキーだけを取り出し、キーごとの状態を優先する', () => {
    expect(Object.keys(data.keys).sort()).toEqual([
      'css.properties.anchor-name',
      'css.properties.display.grid',
      'css.selectors.has',
      'css.types.color.color-mix',
      'html.elements.dialog',
      'html.elements.dialog.closedby',
      'html.elements.input.type_date',
      'html.global_attributes.popover',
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

describe('Baseline（HTML）', () => {
  it('現在のDOMの要素・属性・属性値を数え、拡張機能が注入した要素とカスタム要素は除く', () => {
    document.body.innerHTML = `
      <dialog closedby="any"></dialog><dialog></dialog>
      <div popover="auto" class="x" data-a="1" aria-label="a"></div>
      <input type="date"><my-element></my-element>
      <div id="__wai_inspector_overlay__"></div>`;
    const usages = collectHtmlUsage(document);
    const find = (element: string, attribute?: string, value?: string) =>
      usages.find(
        (usage) =>
          usage.element === element && usage.attribute === attribute && usage.value === value,
      );
    expect(find('dialog')?.count).toBe(2);
    expect(find('dialog', 'closedby')?.count).toBe(1);
    expect(find('div', 'popover', 'auto')).toBeTruthy();
    expect(find('input', 'type', 'date')?.selector).toBeTruthy();
    expect(usages.some((usage) => usage.element === 'my-element')).toBe(false);
    expect(
      usages.some((usage) => /^(class|data-a|aria-label|id)$/.test(usage.attribute ?? '')),
    ).toBe(false);
    expect(find('div')?.count).toBe(1);
  });
  it('要素・属性（要素ごと・グローバル）・input typeをキーに対応づけ、箇所を合計する', () => {
    const usages = resolveUsages(
      htmlCandidates([
        { element: 'dialog', count: 2, selector: 'dialog' },
        { element: 'dialog', attribute: 'closedby', count: 1, selector: 'dialog' },
        { element: 'div', attribute: 'popover', count: 3, selector: 'div' },
        { element: 'input', attribute: 'type', value: 'date', count: 1, selector: 'input' },
        { element: 'span', count: 9, selector: 'span' },
      ]),
      data,
    );
    expect(usages.map((usage) => [usage.key, usage.label])).toEqual([
      ['html.elements.dialog', '<dialog>'],
      ['html.elements.dialog.closedby', '<dialog closedby>'],
      ['html.global_attributes.popover', '<div popover>'],
      ['html.elements.input.type_date', '<input type="date">'],
    ]);
    const summaries = summarizeBaseline(usages, data, { mode: 'high' });
    expect(summaries[0]).toMatchObject({
      key: 'html.global_attributes.popover',
      kind: 'html',
      meets: false,
      total: 3,
    });
  });
});

describe('CSSの整形', () => {
  it('minifyされたCSSだけを対象にする', () => {
    expect(isMinifiedCss('a{color:red}')).toBe(false);
    expect(isMinifiedCss('.a{color:red}'.repeat(200))).toBe(true);
    expect(isMinifiedCss('.a { color: red }\n'.repeat(200))).toBe(false);
  });
  it('1宣言1行に整形し、文字列・url()・コメントは変えない', () => {
    const css =
      '@media (min-width:1px){.a{color:red;background:url(data:image/png;base64,AA==)}}' +
      '/* a{b;c} */.b::before{content:"{;}"}';
    expect(formatCss(css)).toBe(
      [
        '@media (min-width:1px) {',
        '  .a {',
        '    color:red;',
        '    background:url(data:image/png;base64,AA==)',
        '  }',
        '}',
        '/* a{b;c} */.b::before {',
        '  content:"{;}"',
        '}',
        '',
      ].join('\n'),
    );
  });
  it('指定した行の前後を行番号つきで取り出す', () => {
    const text = ['a', 'b', 'c', 'd', 'e'].join('\n');
    expect(cssContext(text, 3, 1)).toBe(['  2 | b', '> 3 | c', '  4 | d'].join('\n'));
  });
});
