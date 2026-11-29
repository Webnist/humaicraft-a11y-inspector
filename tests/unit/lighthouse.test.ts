import { describe, expect, it } from 'vitest';
import {
  cleanDescription,
  extractLhr,
  normalizeLighthouse,
  sameDocumentUrl,
  scoreRating,
} from '../../src/lighthouse/normalize';
import { buildPsiUrl, psiUnsupportedReason } from '../../src/lighthouse/psi';

const lhr = {
  lighthouseVersion: '12.8.0',
  requestedUrl: 'https://example.com/',
  finalDisplayedUrl: 'https://example.com/',
  fetchTime: '2026-11-29T00:00:00.000Z',
  configSettings: { formFactor: 'mobile' },
  runWarnings: ['ページの読み込みが遅すぎました。'],
  categories: {
    performance: {
      title: 'パフォーマンス',
      score: 0.42,
      auditRefs: [
        { id: 'largest-contentful-paint', group: 'metrics' },
        { id: 'render-blocking-resources' },
      ],
    },
    accessibility: {
      title: 'ユーザー補助',
      score: 0.9,
      auditRefs: [{ id: 'image-alt' }, { id: 'color-contrast' }, { id: 'manual-check' }],
    },
    seo: { title: 'SEO', score: null, auditRefs: [{ id: 'document-title' }] },
  },
  audits: {
    'largest-contentful-paint': { title: 'LCP', score: 0.3, displayValue: '4.5 秒' },
    'render-blocking-resources': {
      title: 'レンダリングを妨げるリソースの除外',
      score: 0.6,
      scoreDisplayMode: 'metricSavings',
      displayValue: '削減できる時間: 300 ms',
      description: '詳細は[こちら](https://developer.chrome.com/docs/lighthouse/x)をご覧ください。',
      details: { items: [{ url: 'https://example.com/style.css' }, { url: 'data:abc' }] },
    },
    'image-alt': {
      title: '画像要素に [alt] 属性が指定されていません',
      score: 0,
      scoreDisplayMode: 'binary',
      description: '`alt` を指定します。',
      details: {
        items: [{ node: { type: 'node', selector: 'main > img', snippet: '<img src="a.png">' } }],
      },
    },
    'color-contrast': { title: 'コントラスト', score: 1, scoreDisplayMode: 'binary' },
    'manual-check': { title: '手動', score: null, scoreDisplayMode: 'manual' },
    'document-title': { title: 'タイトル', score: 0, scoreDisplayMode: 'notApplicable' },
  },
};

describe('Lighthouseの結果の変換', () => {
  const summary = normalizeLighthouse(lhr, 'json');
  it('カテゴリのスコアを0〜100にし、計測できないものはnullにする', () => {
    expect(summary.categories).toEqual([
      { id: 'performance', title: 'パフォーマンス', score: 42 },
      { id: 'accessibility', title: 'ユーザー補助', score: 90 },
      { id: 'seo', title: 'SEO', score: null },
    ]);
    expect(summary).toMatchObject({
      url: 'https://example.com/',
      formFactor: 'mobile',
      lighthouseVersion: '12.8.0',
      warnings: ['ページの読み込みが遅すぎました。'],
    });
  });
  it('指標（metrics）は指摘ではなく指標として扱う', () => {
    expect(summary.metrics).toEqual([
      { id: 'largest-contentful-paint', title: 'LCP', displayValue: '4.5 秒', score: 0.3 },
    ]);
    expect(summary.findings.some((f) => f.auditId === 'largest-contentful-paint')).toBe(false);
  });
  it('合格・手動・対象外の監査は指摘にしない', () => {
    expect([...new Set(summary.findings.map((f) => f.auditId))]).toEqual([
      'render-blocking-resources',
      'image-alt',
    ]);
  });
  it('対象要素のセレクターとHTML、リソースのURLを取り出す', () => {
    const image = summary.findings.find((f) => f.auditId === 'image-alt')!;
    expect(image).toMatchObject({
      ruleId: 'lighthouse-image-alt',
      category: 'lighthouse',
      lighthouseCategory: 'accessibility',
      severity: 'serious',
      selector: 'main > img',
      html: '<img src="a.png">',
      title: '画像要素に [alt] 属性が指定されていません（ユーザー補助）',
      description: 'alt を指定します。',
    });
    const resources = summary.findings.filter((f) => f.auditId === 'render-blocking-resources');
    expect(resources).toHaveLength(1);
    expect(resources[0]).toMatchObject({
      severity: 'moderate',
      html: 'https://example.com/style.css',
      description: '詳細はこちらをご覧ください。（削減できる時間: 300 ms）',
      documentationUrl: 'https://developer.chrome.com/docs/lighthouse/x',
    });
  });
  it('PageSpeed Insightsの応答とユーザーフローからも結果を取り出す', () => {
    expect(extractLhr({ lighthouseResult: lhr })).toBe(lhr);
    expect(extractLhr({ steps: [{ lhr: { a: 1 } }, { lhr }] })).toBe(lhr);
    expect(() => extractLhr({ foo: 1 })).toThrow('LighthouseのJSONではありません');
    expect(() => extractLhr('text')).toThrow();
  });
  it('説明文のMarkdownリンクとコードを文字にする', () => {
    expect(cleanDescription('[詳細](https://a.example/) と `code`')).toEqual({
      text: '詳細 と code',
      url: 'https://a.example/',
    });
  });
  it('スコアの評価とURLの比較', () => {
    expect([scoreRating(95), scoreRating(50), scoreRating(49), scoreRating(null)]).toEqual([
      'good',
      'average',
      'poor',
      'none',
    ]);
    expect(sameDocumentUrl('https://example.com/a/#top', 'https://example.com/a')).toBe(true);
    expect(sameDocumentUrl('https://example.com/a', 'https://example.com/b')).toBe(false);
  });
});

describe('PageSpeed Insights API', () => {
  it('4カテゴリ・日本語・戦略・APIキーを指定したURLを作る', () => {
    const url = new URL(buildPsiUrl('https://example.com/?q=1', 'desktop', ' KEY '));
    expect(url.searchParams.get('url')).toBe('https://example.com/?q=1');
    expect(url.searchParams.get('strategy')).toBe('desktop');
    expect(url.searchParams.get('locale')).toBe('ja');
    expect(url.searchParams.getAll('category')).toEqual([
      'PERFORMANCE',
      'ACCESSIBILITY',
      'BEST_PRACTICES',
      'SEO',
    ]);
    expect(url.searchParams.get('key')).toBe('KEY');
    expect(new URL(buildPsiUrl('https://example.com/', 'mobile')).searchParams.has('key')).toBe(
      false,
    );
  });
  it('ローカル環境やhttp以外のページは対象外にする', () => {
    for (const url of [
      'http://localhost:3000/',
      'http://127.0.0.1/',
      'http://192.168.1.10/',
      'http://172.20.0.1/',
      'https://site.test/',
      'https://app.local/',
      'file:///index.html',
    ])
      expect(psiUnsupportedReason(url), url).toBeTruthy();
    expect(psiUnsupportedReason('https://example.com/')).toBeUndefined();
    expect(psiUnsupportedReason('http://172.32.0.1/')).toBeUndefined();
  });
});
