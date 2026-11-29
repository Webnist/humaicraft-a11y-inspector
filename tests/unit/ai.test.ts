import { beforeEach, describe, expect, it } from 'vitest';
import {
  collectHeadings,
  collectImages,
  collectLanguageBlocks,
  collectLinks,
} from '../../src/content/collectors';
import { altPromptText, altResult } from '../../src/ai/alt';
import {
  headingPromptText,
  headingResults,
  linkPromptText,
  linkResults,
} from '../../src/ai/clarity';
import { baseLanguage, evaluateLanguage } from '../../src/ai/language';
import {
  applyTranslations,
  pendingTexts,
  translateTexts,
  translateWithAi,
  translationPromptText,
} from '../../src/ai/translate';
import { hasBuiltInAI, nanoPromptJson, parseJson } from '../../src/ai/runtime';
import { chunk } from '../../src/ai/results';
import type { LanguageModelSession } from '../../src/ai/types';
import type { ImageCandidate } from '../../src/types/ai';
import { auditToCsv } from '../../src/report/csv';

beforeEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('lang');
});

describe('ページからの収集', () => {
  it('alt属性を持つ画像を役割と周辺テキストつきで集める', () => {
    document.body.innerHTML =
      '<p>新製品を発表しました。<a href="/p"><img src="/a.png" alt="製品写真"></a></p><img src="/b.png"><img src="/c.png" alt="" hidden>';
    const images = collectImages();
    expect(images).toHaveLength(1);
    expect(images[0]).toMatchObject({ alt: '製品写真', role: 'link' });
    expect(images[0].context).toContain('新製品');
    expect(images[0].src).toMatch(/\/a\.png$/);
  });
  it('リンクを名前とリンク先の組で重複なく集める', () => {
    document.body.innerHTML =
      '<p>資料は<a href="/doc">こちら</a></p><a href="/doc">こちら</a><a href="/x"></a>';
    const links = collectLinks();
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ name: 'こちら', href: '/doc' });
    expect(links[0].context).toContain('資料は');
  });
  it('見出しと直後の内容を集める', () => {
    document.body.innerHTML = '<h2>お知らせ</h2><p>営業時間が変わります。</p><h2>次</h2>';
    const [first] = collectHeadings();
    expect(first).toMatchObject({ level: 2, text: 'お知らせ' });
    expect(first.following).toBe('営業時間が変わります。');
  });
  it('段落ごとに継承されたlang属性と本文を集める', () => {
    document.documentElement.setAttribute('lang', 'ja');
    document.body.innerHTML =
      '<p>これは日本語の段落です。三十文字以上になるように少し長めに書いています。</p><div lang="en"><p>This paragraph is written in English and is long enough.</p></div><p>短い</p>';
    const data = collectLanguageBlocks();
    expect(data.pageLang).toBe('ja');
    expect(data.blocks.map((b) => b.lang)).toEqual(['ja', 'en']);
  });
});

describe('altの判定', () => {
  const candidate: ImageCandidate = {
    selector: '#logo',
    html: '<img id="logo">',
    src: 'https://example.com/logo.png',
    alt: '画像',
    role: 'link',
    context: '周辺のテキスト: (なし)',
    width: 100,
    height: 40,
  };
  it('プロンプトにaltと役割を含める', () => {
    const text = altPromptText(candidate);
    expect(text).toContain('"画像"');
    expect(text).toContain('リンクの中の画像');
  });
  it('問題のある判定だけを指摘にする', () => {
    expect(altResult(candidate, { verdict: 'ok', reason: '', suggestion: '' })).toBeNull();
    expect(altResult(candidate, { verdict: 'unclear', reason: '', suggestion: '' })).toBeNull();
    const result = altResult(candidate, {
      verdict: 'insufficient',
      reason: 'ロゴの社名が伝わりません。',
      suggestion: '「株式会社サンプル」',
    });
    expect(result).toMatchObject({
      ruleId: 'ai-alt-insufficient',
      category: 'ai',
      severity: 'review',
      selector: '#logo',
      fixExample: 'alt="株式会社サンプル"',
    });
  });
  it('装飾画像の指摘で改善案がなければ空のaltを勧める', () => {
    const result = altResult(candidate, {
      verdict: 'redundant',
      reason: '装飾です',
      suggestion: '',
    });
    expect(result?.fixExample).toBe('alt=""');
  });
});

describe('リンク・見出しの判定', () => {
  const links = [
    { selector: '#a', html: '', name: 'こちら', href: '/doc', context: '資料はこちら' },
    { selector: '#b', html: '', name: '会社概要', href: '/about', context: '' },
  ];
  it('番号付きでプロンプトを作る', () => {
    const text = linkPromptText(links);
    expect(text).toContain('1. リンクテキスト: 「こちら」');
    expect(text).toContain('2. リンクテキスト: 「会社概要」');
  });
  it('unclearと判定されたリンクだけを指摘にする', () => {
    const results = linkResults(links, {
      items: [
        {
          index: 1,
          verdict: 'unclear',
          reason: '目的が分かりません',
          suggestion: '資料をダウンロード',
        },
        { index: 2, verdict: 'clear', reason: '', suggestion: '' },
      ],
    });
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ selector: '#a', fixExample: '資料をダウンロード' });
  });
  it('vagueと判定された見出しだけを指摘にする', () => {
    const headings = [{ selector: 'h2', html: '', level: 2, text: 'その他', following: '' }];
    expect(headingPromptText(headings)).toContain('H2: 「その他」');
    expect(
      headingResults(headings, {
        items: [{ index: 1, verdict: 'vague', reason: '抽象的', suggestion: '' }],
      }),
    ).toHaveLength(1);
    expect(headingResults(headings, { items: [] })).toHaveLength(0);
  });
});

describe('言語の判定', () => {
  const collection = (blocks: { text: string; lang: string }[], pageLang = 'ja') => ({
    pageLang,
    pageSample: 'あ'.repeat(60),
    blocks: blocks.map((b, i) => ({ selector: `#p${i}`, html: '', ...b })),
  });
  const detector = (map: Record<string, string>) => async (text: string) => [
    { detectedLanguage: map[text] ?? 'ja', confidence: 0.95 },
  ];
  it('lang未指定の英語の段落を指摘する', async () => {
    const english = 'This sentence is clearly written in English.';
    const results = await evaluateLanguage(
      collection([{ text: english, lang: 'ja' }]),
      detector({ [english]: 'en' }),
    );
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ ruleId: 'ai-lang-part-mismatch', fixExample: 'lang="en"' });
  });
  it('lang属性が合っていれば指摘しない', async () => {
    const english = 'This sentence is clearly written in English.';
    expect(
      await evaluateLanguage(
        collection([{ text: english, lang: 'en-US' }]),
        detector({ [english]: 'en' }),
      ),
    ).toHaveLength(0);
  });
  it('漢字だけで中国語と判定されやすい組み合わせは指摘しない', async () => {
    const kanji = '東京都港区芝公園四丁目二番八号株式会社本社所在地案内図及交通手段一覧';
    expect(
      await evaluateLanguage(
        collection([{ text: kanji, lang: 'ja' }]),
        detector({ [kanji]: 'zh' }),
      ),
    ).toHaveLength(0);
  });
  it('ページ全体の言語指定の誤りを指摘する', async () => {
    const results = await evaluateLanguage(collection([], 'en'), async () => [
      { detectedLanguage: 'ja', confidence: 0.99 },
    ]);
    expect(results[0]).toMatchObject({ ruleId: 'ai-lang-page-mismatch', severity: 'serious' });
  });
  it('確信度が低い判定は指摘しない', async () => {
    const results = await evaluateLanguage(collection([], 'en'), async () => [
      { detectedLanguage: 'ja', confidence: 0.3 },
    ]);
    expect(results).toHaveLength(0);
  });
  it('言語タグの主要部分を比較する', () => {
    expect(baseLanguage('en-US')).toBe('en');
    expect(baseLanguage('zh_Hant')).toBe('zh');
  });
});

describe('翻訳', () => {
  it('英字を含む未翻訳の文言だけを一度ずつ翻訳する', async () => {
    const cache = new Map([['Done already', '翻訳済み']]);
    const calls: string[] = [];
    const count = await translateTexts(
      [
        'Images must have alternate text',
        'Images must have alternate text',
        '日本語だけ',
        'Done already',
      ],
      async (text) => {
        calls.push(text);
        return `訳:${text}`;
      },
      cache,
    );
    expect(count).toBe(1);
    expect(calls).toEqual(['Images must have alternate text']);
    expect(cache.get('Images must have alternate text')).toBe('訳:Images must have alternate text');
  });
});

describe('AI実行の共通処理', () => {
  it('コードフェンス付きの応答からJSONを取り出す', () => {
    expect(parseJson<{ a: number }>('結果です\n```json\n{"a": 1}\n```')).toEqual({ a: 1 });
    expect(() => parseJson('JSONなし')).toThrow();
  });
  it('質問ごとにセッションを複製して破棄する', async () => {
    let destroyed = 0;
    const clone: LanguageModelSession = {
      prompt: async () => '{"verdict":"ok"}',
      clone: async () => clone,
      destroy: () => destroyed++,
    };
    const base = { ...clone, clone: async () => clone };
    expect(await nanoPromptJson(base, 'q', {})).toEqual({ verdict: 'ok' });
    expect(destroyed).toBe(1);
  });
  it('jsdomでは組み込みAIを利用できないと判定する', () => {
    expect(hasBuiltInAI()).toBe(false);
  });
  it('配列を指定の件数ごとに分割する', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
  it('AIの指摘をCSVへ含める', () => {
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
      [],
      [
        {
          id: 'x',
          ruleId: 'ai-alt-mismatch',
          category: 'ai',
          severity: 'review',
          title: 'altの内容が画像と合っていない可能性があります',
          description: '',
        },
      ],
    );
    expect(csv).toContain('AI（推測）');
  });
});

describe('AIでの翻訳（Translator APIがない環境）', () => {
  it('英字を含み、日本語を含まない未翻訳の文字列だけを重複なく対象にする', () => {
    const cache = new Map([['Done', '完了']]);
    expect(
      pendingTexts([' Missing alt ', 'Missing alt', '日本語の指摘 abc', '123', 'Done'], cache),
    ).toEqual(['Missing alt']);
  });
  it('番号付きの一覧と件数を質問文に含める', () => {
    const prompt = translationPromptText(['Duplicate ID “a”.', 'Stray end tag “div”.']);
    expect(prompt).toContain('2件の訳文');
    expect(prompt).toContain('1. Duplicate ID “a”.');
    expect(prompt).toContain('2. Stray end tag “div”.');
  });
  it('応答の件数が一致するときだけ反映し、空の訳文は使わない', () => {
    const cache = new Map<string, string>();
    expect(applyTranslations(['a b', 'c d'], { translations: ['訳1'] }, cache)).toBe(0);
    expect(applyTranslations(['a b', 'c d'], { translations: ['訳1', ' '] }, cache)).toBe(1);
    expect(cache).toEqual(new Map([['a b', '訳1']]));
    expect(applyTranslations(['e f'], { translations: 'x' }, cache)).toBe(0);
  });
  it('指定の件数ごとにまとめて翻訳し、進捗を知らせる', async () => {
    const cache = new Map<string, string>();
    const batches: string[][] = [];
    const progress: number[] = [];
    const done = await translateWithAi(
      ['aa 1', 'bb 2', 'cc 3'],
      async (batch) => {
        batches.push(batch);
        return { translations: batch.map((text) => `訳:${text}`) };
      },
      cache,
      { batchSize: 2, onProgress: (count) => progress.push(count) },
    );
    expect(done).toBe(3);
    expect(batches).toEqual([['aa 1', 'bb 2'], ['cc 3']]);
    expect(progress).toEqual([2, 3]);
    expect(cache.get('cc 3')).toBe('訳:cc 3');
  });
});
