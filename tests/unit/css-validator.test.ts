import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeCssValidatorResponse,
  stylesheetLabel,
  validateCss,
} from '../../src/validator/css';
import { collectInlineStyles, collectStylesheetLinks } from '../../src/content/collectors';
import { translateTexts } from '../../src/ai/translate';
import { auditToCsv } from '../../src/report/csv';

const source = ['a {', '  colr: red;', '}', '.b { -webkit-appearance: none; }'].join('\n');
const response = {
  cssvalidation: {
    validity: false,
    errors: [
      {
        source: 'file://localhost/TextArea',
        context: ' a ',
        line: 2,
        type: 'noexistence',
        message: 'プロパティ “colr” は存在しません\n ',
      },
      { line: 2, context: 'a', message: 'プロパティ “colr” は存在しません' },
    ],
    warnings: [
      {
        line: 4,
        level: 0,
        message: '-webkit-appearance は不明なベンダー拡張です',
        type: 'vendor-extension',
      },
    ],
    result: { errorcount: 2, warningcount: 1 },
  },
};

beforeEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});
afterEach(() => vi.unstubAllGlobals());

describe('W3C CSS検査', () => {
  it('Jigsawの応答をエラーと警告に変換し、該当行を抜粋する', () => {
    const { messages } = normalizeCssValidatorResponse(response, source);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({
      type: 'error',
      message: 'プロパティ “colr” は存在しません',
      firstLine: 2,
      extract: 'セレクター: a\n2行目: colr: red;',
    });
    expect(messages[1]).toMatchObject({ type: 'warning', firstLine: 4 });
  });
  it('想定外の応答では空の結果を返す', () => {
    expect(normalizeCssValidatorResponse(null).messages).toEqual([]);
    expect(normalizeCssValidatorResponse({ messages: [] }).messages).toEqual([]);
  });
  it('CSSをフォーム形式で送信し、JSONで受け取る', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(response)));
    vi.stubGlobal('fetch', fetchMock);
    const result = await validateCss(source);
    expect(result.messages).toHaveLength(2);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://jigsaw.w3.org/css-validator/validator');
    const body = init.body as FormData;
    expect(body.get('text')).toBe(source);
    expect(body.get('output')).toBe('json');
    expect(body.get('lang')).toBe('ja');
  });
  it('HTTPエラーを例外にする', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 503 })),
    );
    await expect(validateCss(source)).rejects.toThrow('503');
  });
  it('CSSのURLからファイル名を表示名にする', () => {
    expect(stylesheetLabel('https://example.com/assets/main.css?v=1')).toBe('main.css');
    expect(stylesheetLabel('https://example.com/')).toBe('example.com');
  });
  it('外部CSSのURLとstyle要素の記述を集める', () => {
    document.head.innerHTML = `
      <link rel="stylesheet" href="https://cdn.example.com/a.css">
      <link rel="preload" href="https://cdn.example.com/b.css">
      <style>p { color: red }</style>
      <style id="__wai_inspector_style__">.x{}</style>
      <style>   </style>`;
    expect(collectStylesheetLinks()).toEqual(['https://cdn.example.com/a.css']);
    expect(collectInlineStyles()).toEqual([{ label: '<style> 1', text: 'p { color: red }' }]);
  });
  it('日本語で返る指摘は機械翻訳しない', async () => {
    const calls: string[] = [];
    await translateTexts(
      ['プロパティ “colr” は存在しません', 'Parse Error'],
      async (text) => {
        calls.push(text);
        return text;
      },
      new Map(),
    );
    expect(calls).toEqual(['Parse Error']);
  });
  it('CSVではCSSの結果をcss分類で出力する', () => {
    const csv = auditToCsv(
      {
        url: 'https://example.com',
        title: 't',
        checkedAt: '2026-11-28T00:00:00.000Z',
        axeVersion: '',
        results: [],
        passes: 0,
        headings: [],
        landmarks: [],
        stylesheets: [],
        html: '',
        notices: [],
      },
      [
        {
          target: 'css',
          label: 'CSS: main.css',
          characters: 10,
          removed: 0,
          messages: [{ type: 'error', message: 'Parse Error', firstLine: 3 }],
        },
      ],
    );
    expect(csv).toContain('"W3C (CSS: main.css)","css","error"');
  });
});
