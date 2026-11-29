import { beforeEach, describe, expect, it } from 'vitest';
import { collectReadingOrder } from '../../src/content/reading';
import { collectErrorMessages } from '../../src/content/collectors';
import { readingOrderJumps, readingOrderResults, readingTranscript } from '../../src/reading/order';
import { readingPromptText, readingResults } from '../../src/ai/reading';
import {
  colorDraft,
  draftMemo,
  errorDraft,
  linkDraft,
  readingOrderDraft,
} from '../../src/ai/manual';
import type { ReadingItem } from '../../src/types/ai';
import type { AuditResult } from '../../src/types/audit';

beforeEach(() => {
  document.body.innerHTML = '';
});

const speeches = (html: string) => {
  document.body.innerHTML = html;
  return collectReadingOrder().map((item) => item.speech);
};

describe('読み上げ内容の作成', () => {
  it('見出し・リンク・ボタン・画像を役割付きで読み上げる', () => {
    expect(
      speeches(
        '<h2>お知らせ</h2><a href="/news">一覧を見る</a><button aria-expanded="false">メニュー</button><img src="/logo.png" alt="会社ロゴ">',
      ),
    ).toEqual([
      '見出しレベル2 お知らせ',
      'リンク 一覧を見る',
      'ボタン メニュー 折りたたみ',
      '画像 会社ロゴ',
    ]);
  });
  it('段落内のリンクの前後を別の行として読み上げる', () => {
    expect(speeches('<p>詳しくは<a href="/a">こちら</a>をご覧ください。</p>')).toEqual([
      '詳しくは',
      'リンク こちら',
      'をご覧ください。',
    ]);
  });
  it('装飾画像と隠れた要素は読み上げず、altのない画像はファイル名を読む', () => {
    const items = (() => {
      document.body.innerHTML =
        '<img src="/deco.png" alt=""><div aria-hidden="true">隠れた文</div><img src="/images/photo_01.jpg"><button></button>';
      return collectReadingOrder();
    })();
    expect(items.map((item) => item.speech)).toEqual([
      '画像（代替テキストなし: photo_01.jpg）',
      'ボタン （名前なし）',
    ]);
    expect(items.every((item) => item.unnamed)).toBe(true);
  });
  it('フォーム部品の種類・状態・必須を読み上げる', () => {
    expect(
      speeches(
        '<label for="n">氏名</label><input id="n" required><label><input type="checkbox" checked> 同意する</label>',
      ),
    ).toEqual(['氏名', '氏名 編集 必須', 'チェックボックス 同意する チェックあり', '同意する']);
  });
  it('リストの項目数とランドマークを読み上げる', () => {
    expect(
      speeches('<nav aria-label="メイン"><ul><li>ホーム</li><li>会社概要</li></ul></nav>'),
    ).toEqual(['ナビゲーション ランドマーク メイン', 'リスト 2項目', 'ホーム', '会社概要']);
  });
  it('番号付きのテキストにする', () => {
    document.body.innerHTML = '<h1>タイトル</h1><p>本文</p>';
    expect(readingTranscript(collectReadingOrder())).toBe('1. 見出しレベル1 タイトル\n2. 本文');
  });
});

const item = (speech: string, top: number, left: number, extra: Partial<ReadingItem> = {}) => ({
  selector: `#${speech}`,
  html: '',
  kind: 'text',
  speech,
  top,
  left,
  width: 200,
  height: 30,
  ...extra,
});

describe('読み上げ順と見た目の順序', () => {
  it('同じ列で上に戻る箇所を検出する', () => {
    const jumps = readingOrderJumps([item('a', 100, 0), item('b', 300, 0), item('c', 0, 0)]);
    expect(jumps).toEqual([{ from: 1, to: 2, direction: 'up' }]);
  });
  it('段組みで隣の列へ移る場合と固定表示の要素は対象外にする', () => {
    expect(readingOrderJumps([item('a', 500, 0), item('b', 0, 400)])).toEqual([]);
    expect(readingOrderJumps([item('a', 500, 0), item('b', 0, 0, { pinned: true })])).toEqual([]);
  });
  it('同じ行で左へ戻る箇所を検出する', () => {
    expect(readingOrderJumps([item('a', 0, 400), item('b', 0, 0)])).toEqual([
      { from: 0, to: 1, direction: 'left' },
    ]);
  });
  it('食い違いを要確認の指摘にする', () => {
    const [result] = readingOrderResults([item('a', 300, 0), item('b', 0, 0)]);
    expect(result).toMatchObject({
      ruleId: 'reading-order-jump',
      selector: '#b',
      wcag: ['1.3.2', '2.4.3'],
    });
  });
});

describe('読み上げ内容のAI確認', () => {
  const items = [item('ロゴ', 0, 0), item('★★★', 0, 0)];
  it('通し番号付きの質問文を作る', () => {
    expect(readingPromptText([{ number: 26, speech: '画像 画像' }])).toContain('26. 画像 画像');
  });
  it('応答を指摘に変換し、範囲外の番号は無視する', () => {
    const results = readingResults(items, {
      items: [
        { index: 2, problem: 'noise', reason: '記号の羅列です', suggestion: '装飾として隠す' },
        { index: 9, problem: 'unclear', reason: '', suggestion: '' },
      ],
    });
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      ruleId: 'ai-reading-noise',
      category: 'ai',
      selector: '#★★★',
      fixExample: '装飾として隠す',
    });
  });
});

describe('手動確認の下書き', () => {
  const unclear = {
    title: 'リンクの目的が分かりにくい可能性があります: 「こちら」',
    selector: '#a',
  } as AuditResult;
  it('リンクの判定候補を作る', () => {
    expect(linkDraft(0, [])).toMatchObject({ status: '対象外' });
    expect(linkDraft(5, [])).toMatchObject({ status: '合格' });
    expect(linkDraft(5, [unclear])).toMatchObject({
      status: '不合格',
      details: ['「こちら」'],
      selector: '#a',
    });
  });
  it('エラーメッセージがなければ表示してから再実行するよう案内する', () => {
    expect(errorDraft([], [])).toMatchObject({ status: '要確認' });
  });
  it('具体的でないエラーメッセージを不合格候補にする', () => {
    const error = { selector: '#e', html: '', text: '入力エラーがあります', field: 'メール' };
    const draft = errorDraft(
      [error],
      [
        {
          batch: [error],
          response: {
            items: [
              {
                index: 1,
                verdict: 'vague',
                reason: '',
                suggestion: 'メールアドレスの形式で入力してください',
              },
            ],
          },
        },
      ],
    );
    expect(draft).toMatchObject({ status: '不合格', selector: '#e' });
    expect(draftMemo(draft)).toContain('[自動下書き]');
  });
  it('順序の食い違いがなくても合格にはしない', () => {
    expect(readingOrderDraft(10, [])).toMatchObject({ status: '要確認' });
  });
  it('色の確認ではaxe-coreの結果も根拠に加える', () => {
    expect(colorDraft({ verdict: 'none', findings: [], reason: '' }, 0)).toMatchObject({
      status: '要確認',
    });
    expect(colorDraft(null, 2).details[0]).toContain('link-in-text-block');
  });
});

describe('エラーメッセージの収集', () => {
  it('aria-invalidな入力欄の説明とrole="alert"を集める', () => {
    document.body.innerHTML = `
      <label for="m">メール</label><input id="m" aria-invalid="true" aria-describedby="m-err">
      <p id="m-err">形式が正しくありません</p>
      <div role="alert">入力内容を確認してください</div>`;
    expect(collectErrorMessages()).toEqual([
      expect.objectContaining({ text: '形式が正しくありません', field: 'メール' }),
      expect.objectContaining({ text: '入力内容を確認してください' }),
    ]);
  });
});
