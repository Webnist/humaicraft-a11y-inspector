import { beforeEach, describe, expect, it } from 'vitest';
import { accessibleName, explicitName } from '../../src/rules/helpers';
import { inspectLinks, fragmentTargetExists } from '../../src/rules/links';
import { inspectForms } from '../../src/rules/forms';
import { inspectImages } from '../../src/rules/images';
import { inspectInteractive } from '../../src/rules/interactive';
import { inspectLandmarks } from '../../src/rules/landmarks';
import { inspectSections } from '../../src/rules/sections';
import { dedupeAgainstAxe } from '../../src/rules/dedupe';
import { sanitizeHtml } from '../../src/content/sanitizer';
import { auditToCsv, csvEscape, reportFileName } from '../../src/report/csv';
import { DEFAULT_SETTINGS } from '../../src/storage/settings';
import type { AuditResult, PageAudit } from '../../src/types/audit';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('アクセシブルネーム', () => {
  it('子孫画像のaltを名前に含める', () => {
    document.body.innerHTML = '<a href="/"><img src="logo.png" alt="ホーム"></a>';
    expect(accessibleName(document.querySelector('a')!)).toBe('ホーム');
  });
  it('submitボタンのvalueを名前にする', () => {
    document.body.innerHTML = '<input type="submit" value="送信する">';
    expect(accessibleName(document.querySelector('input')!)).toBe('送信する');
  });
  it('label要素から名前を取得する', () => {
    document.body.innerHTML = '<label for="q">検索語</label><input id="q">';
    expect(accessibleName(document.querySelector('input')!)).toBe('検索語');
  });
  it('aria-hiddenの子孫は名前に含めない', () => {
    document.body.innerHTML = '<button><span aria-hidden="true">★</span></button>';
    expect(accessibleName(document.querySelector('button')!)).toBe('');
  });
  it('selectの選択肢テキストを名前として扱わない', () => {
    document.body.innerHTML = '<select><option>東京</option></select>';
    expect(accessibleName(document.querySelector('select')!)).toBe('');
  });
  it('ランドマーク名は内容から算出しない', () => {
    document.body.innerHTML = '<nav><a href="/">トップ</a></nav>';
    expect(explicitName(document.querySelector('nav')!)).toBe('');
  });
});

describe('誤検出の抑制', () => {
  it('画像リンクを空のリンクとしない', () => {
    document.body.innerHTML = '<a href="/"><img src="a.png" alt="トップへ"></a>';
    expect(inspectLinks().some((r) => r.ruleId === 'link-empty')).toBe(false);
  });
  it('submit・resetボタンをラベル不足としない', () => {
    document.body.innerHTML = '<input type="submit" value="送信"><input type="reset">';
    expect(inspectForms().some((r) => r.ruleId === 'form-label-missing')).toBe(false);
  });
  it('label要素で包んだ入力をラベル不足としない', () => {
    document.body.innerHTML = '<label>氏名 <input type="text"></label>';
    expect(inspectForms()).toHaveLength(0);
  });
  it('不正なパーセントエンコードでも例外を投げない', () => {
    document.body.innerHTML = '<a href="#%E0%A4%A">壊れたリンク</a>';
    expect(() => inspectLinks()).not.toThrow();
    expect(inspectLinks().some((r) => r.ruleId === 'link-fragment-missing')).toBe(true);
  });
  it('#topとname属性のアンカーを有効なリンク先とみなす', () => {
    document.body.innerHTML = '<a name="old"></a>';
    expect(fragmentTargetExists('#top')).toBe(true);
    expect(fragmentTargetExists('#old')).toBe(true);
    expect(fragmentTargetExists('#none')).toBe(false);
  });
  it('名前付きリンク内のアイコンSVGを指摘しない', () => {
    document.body.innerHTML = '<a href="/"><svg></svg>ホーム</a>';
    expect(inspectImages().some((r) => r.ruleId === 'svg-name')).toBe(false);
  });
  it('href付きaにrole="button"があればフォーカス可能とみなす', () => {
    document.body.innerHTML = '<a href="#" role="button">開く</a>';
    expect(inspectInteractive().some((r) => r.ruleId === 'role-button-tabindex')).toBe(false);
  });
  it('aria-hidden内のtabindex=-1要素はフォーカス可能としない', () => {
    document.body.innerHTML = '<div aria-hidden="true"><button tabindex="-1">x</button></div>';
    expect(inspectInteractive().some((r) => r.ruleId === 'aria-hidden-focusable')).toBe(false);
  });
  it('複数navのうちリンクを含むだけのnavも名前不足として検出する', () => {
    document.body.innerHTML = '<nav><a href="/">A</a></nav><nav><a href="/b">B</a></nav>';
    expect(inspectLandmarks().results.filter((r) => r.ruleId === 'landmark-name')).toHaveLength(2);
  });
  it('空のarticleを構造タブに表示されるカテゴリで返す', () => {
    document.body.innerHTML = '<article></article>';
    const empty = inspectSections().find((r) => r.ruleId === 'article-empty');
    expect(empty?.category).not.toBe('accessibility');
    expect(empty?.category).not.toBe('html');
  });
});

describe('axe-coreとの重複除外', () => {
  const item = (ruleId: string, selector: string) =>
    ({
      id: ruleId,
      ruleId,
      category: 'image',
      severity: 'serious',
      title: '',
      description: '',
      selector,
    }) as AuditResult;
  it('同じ要素をaxeが指摘していれば独自ルールの結果を除く', () => {
    document.body.innerHTML = '<img id="a" src="a.png"><img id="b" src="b.png">';
    const hits = new Map([['image-alt', [document.getElementById('a')!]]]);
    const result = dedupeAgainstAxe(
      [item('image-alt-missing', '#a'), item('image-alt-missing', '#b')],
      hits,
    );
    expect(result.map((r) => r.selector)).toEqual(['#b']);
  });
  it('ページ単位のルールはaxeに同ルールがあれば除く', () => {
    const hits = new Map([['page-has-heading-one', [document.documentElement]]]);
    expect(dedupeAgainstAxe([item('heading-h1-missing', 'body')], hits)).toHaveLength(0);
    expect(dedupeAgainstAxe([item('heading-h1-missing', 'body')], new Map())).toHaveLength(1);
  });
  it('対応関係のないルールは残す', () => {
    expect(dedupeAgainstAxe([item('heading-level-skip', 'h3')], new Map())).toHaveLength(1);
  });
});

describe('サニタイズ', () => {
  it('meta要素のCSRFトークンを除去する', () => {
    const result = sanitizeHtml(
      '<html><head><meta name="csrf-token" content="SECRET123"><meta name="description" content="説明"></head><body></body></html>',
      DEFAULT_SETTINGS.sanitization,
    );
    expect(result.html).not.toContain('SECRET123');
    expect(result.html).toContain('説明');
  });
  it('LaravelのCSRFフィールドを除去する', () => {
    const result = sanitizeHtml(
      '<html><body><input type="hidden" name="_token" value="SECRET"></body></html>',
      { ...DEFAULT_SETTINGS.sanitization, hiddenFields: false },
    );
    expect(result.html).not.toContain('SECRET');
  });
});

describe('レポート出力', () => {
  const audit: PageAudit = {
    url: 'https://example.com/a',
    title: 'Example',
    checkedAt: '2026-11-28T06:30:00.000Z',
    axeVersion: '4.12.1',
    results: [],
    passes: 0,
    headings: [],
    landmarks: [],
    stylesheets: [],
    html: '',
    notices: [],
  };
  it('数式として解釈される値を無害化する', () => {
    expect(csvEscape('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
  });
  it('W3Cの結果もCSVへ含める', () => {
    const csv = auditToCsv(audit, [
      {
        target: 'dom',
        label: '現在のDOM',
        characters: 10,
        removed: 0,
        messages: [{ type: 'error', message: 'Stray end tag', firstLine: 3, firstColumn: 5 }],
      },
    ]);
    expect(csv.split('\r\n')).toHaveLength(2);
    expect(csv).toContain('Stray end tag');
    expect(csv).toContain('3:5');
  });
  it('ホスト名と日時を含むファイル名を作る', () => {
    expect(reportFileName(audit.url, audit.checkedAt, 'csv')).toMatch(
      /^wai-report_example\.com_\d{8}-\d{4}\.csv$/,
    );
    expect(reportFileName('not a url', 'invalid', 'json')).toBe('wai-report_page_unknown.json');
  });
});
