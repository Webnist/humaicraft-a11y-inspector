import { beforeEach, describe, expect, it } from 'vitest';
import { inspectStructure } from '../../src/rules/structure';
import {
  absoluteRootFontSize,
  cappedFontSize,
  disablesTextSizeAdjust,
  fixedHeightClip,
  functionArgs,
  inspectStylesheets,
  lengthToPx,
  viewportOnlyFontSize,
} from '../../src/rules/stylesheets';
import {
  isTextResized,
  isTextSpacingApplied,
  recordZoomBaseline,
  runTextResizeTest,
  runZoomCheck,
  setTextResize,
  setTextSpacing,
} from '../../src/content/manual-assistant';

const ids = (body: string) => {
  document.body.innerHTML = body;
  return inspectStructure().map((result) => result.ruleId);
};

beforeEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

describe('1.3.1 情報及び関係性', () => {
  it('太字だけで見出しのように見せている段落を要確認にする', () => {
    expect(ids('<p><strong>お知らせ</strong></p><p>本文です。</p>')).toContain(
      'structure-fake-heading',
    );
  });
  it('文として終わる太字や、見出し要素は対象にしない', () => {
    expect(ids('<p><strong>必ずお読みください。</strong></p><p>本文</p>')).not.toContain(
      'structure-fake-heading',
    );
    expect(ids('<h2>お知らせ</h2><p>本文</p>')).not.toContain('structure-fake-heading');
  });
  it('brで区切った記号付きの行を箇条書き候補にする', () => {
    expect(ids('<p>・東京<br>・大阪<br>・名古屋</p>')).toContain('structure-fake-list');
    expect(ids('<p>1. 申し込む<br>2. 支払う</p>')).toContain('structure-fake-list');
  });
  it('記号で始まる段落の連続を1件の箇条書き候補にする', () => {
    const results = ids('<p>● 東京</p><p>● 大阪</p><p>● 名古屋</p>').filter(
      (id) => id === 'structure-fake-list',
    );
    expect(results).toHaveLength(1);
  });
  it('リスト要素なら箇条書き候補にしない', () => {
    expect(ids('<ul><li>・東京</li><li>・大阪</li></ul>')).not.toContain('structure-fake-list');
  });
  it('見出しセルのない表を要確認にし、thやrole="presentation"があれば対象外にする', () => {
    const table = (head: string) =>
      `<table${head}><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>`;
    expect(ids(table(''))).toContain('table-headers-missing');
    expect(ids(table(' role="presentation"'))).not.toContain('table-headers-missing');
    expect(
      ids('<table><tr><th>a</th><th>b</th></tr><tr><td>c</td><td>d</td></tr></table>'),
    ).not.toContain('table-headers-missing');
  });
  it('fieldsetでまとめられていないラジオボタンを指摘する', () => {
    const radios =
      '<label><input type="radio" name="plan"> A</label><label><input type="radio" name="plan"> B</label>';
    expect(ids(radios)).toContain('form-group-missing');
    expect(ids(`<fieldset><legend>プラン</legend>${radios}</fieldset>`)).not.toContain(
      'form-group-missing',
    );
  });
  it('ラベルの「必須」「＊」が属性で示されていない入力欄を指摘する', () => {
    expect(ids('<label for="n">氏名＊</label><input id="n">')).toContain(
      'form-required-visual-only',
    );
    expect(ids('<label for="n">氏名（必須）</label><input id="n" required>')).not.toContain(
      'form-required-visual-only',
    );
  });
  it('空白で幅をそろえた項目名を指摘する', () => {
    expect(ids('<table><tr><th>氏　名</th><td>山田</td></tr></table>')).toContain(
      'text-spaced-characters',
    );
    expect(ids('<table><tr><th>氏名</th><td>山田</td></tr></table>')).not.toContain(
      'text-spaced-characters',
    );
  });
});

describe('1.4.4 テキストのサイズ変更', () => {
  const map = (entries: Record<string, string>) => new Map(Object.entries(entries));
  it('長さをpxに換算し、関数の引数を括弧の入れ子を考慮して取り出す', () => {
    expect([
      lengthToPx('20px'),
      lengthToPx('1.5rem'),
      lengthToPx('12pt'),
      lengthToPx('2vw'),
    ]).toEqual([20, 24, 16, undefined]);
    expect(functionArgs('clamp(1rem, calc(1rem + 2vw), 3rem)', 'clamp')).toEqual([
      ['1rem', 'calc(1rem + 2vw)', '3rem'],
    ]);
  });
  it('画面幅で変わる文字サイズの上限が、下限の2倍未満なら指摘する', () => {
    expect(cappedFontSize(map({ 'font-size': 'clamp(16px, 2vw, 20px)' }))).toBe(
      'clamp(16px, 2vw, 20px)',
    );
    expect(cappedFontSize(map({ 'font-size': 'clamp(1rem, 2vw, 1.25rem)' }))).toBeTruthy();
    expect(cappedFontSize(map({ 'font-size': 'min(4vw, 24px)' }))).toBeTruthy();
    expect(cappedFontSize(map({ 'font-size': 'clamp(1rem, 2vw, 2.5rem)' }))).toBeUndefined();
    expect(cappedFontSize(map({ 'font-size': 'min(4vw, 1.5rem)' }))).toBeUndefined();
    expect(cappedFontSize(map({ 'font-size': 'max(1rem, 2vw)' }))).toBeUndefined();
    expect(cappedFontSize(map({ 'font-size': '16px' }))).toBeUndefined();
  });
  it('文字サイズの自動調整の無効化と、基準の文字サイズの絶対値指定を判定する', () => {
    expect(disablesTextSizeAdjust(map({ '-webkit-text-size-adjust': 'none' }))).toBe(
      '-webkit-text-size-adjust: none',
    );
    expect(disablesTextSizeAdjust(map({ '-webkit-text-size-adjust': '100%' }))).toBeUndefined();
    expect(absoluteRootFontSize('html', map({ 'font-size': '10px' }))).toBe('10px');
    expect(absoluteRootFontSize(':root, body', map({ 'font-size': '14px' }))).toBe('14px');
    expect(absoluteRootFontSize('html', map({ 'font-size': '62.5%' }))).toBeUndefined();
    expect(absoluteRootFontSize('body', map({ 'font-size': '10px' }))).toBeUndefined();
  });
  it('高さを絶対値で固定して内容を隠す指定を判定し、視覚的に隠すための1pxは除く', () => {
    expect(fixedHeightClip(map({ height: '40px', overflow: 'hidden' }))).toBe('height: 40px');
    expect(fixedHeightClip(map({ 'max-height': '3em', 'overflow-y': 'clip' }))).toBeUndefined();
    expect(fixedHeightClip(map({ height: '40px', overflow: 'auto' }))).toBeUndefined();
    expect(fixedHeightClip(map({ height: '1px', overflow: 'hidden' }))).toBeUndefined();
  });
  it('ページのCSSから高さ固定・基準の文字サイズ・絶対値の件数を検出する', () => {
    document.head.innerHTML =
      '<style>html { font-size: 10px } .card { height: 40px; overflow: hidden } .empty { height: 40px; overflow: hidden } p { font-size: 14px; line-height: 20px }</style>';
    document.body.innerHTML =
      '<div class="card">お知らせ</div><div class="empty"></div><p>本文</p>';
    const results = inspectStylesheets().results;
    const byRule = (ruleId: string) => results.filter((result) => result.ruleId === ruleId);
    expect(byRule('css-fixed-height-clip')).toHaveLength(1);
    expect(byRule('css-root-font-size-absolute')).toHaveLength(1);
    const summary = byRule('css-absolute-font-units');
    expect(summary).toHaveLength(1);
    expect(summary[0]).toMatchObject({ severity: 'info', wcag: [] });
    expect(summary[0].description).toContain(
      '文字サイズの絶対値指定が2件、行の高さの絶対値指定が1件',
    );
  });
  it('画面幅の単位だけで決まる文字サイズを判定する', () => {
    expect(viewportOnlyFontSize(new Map([['font-size', '3vw']]))).toBe('3vw');
    expect(viewportOnlyFontSize(new Map([['font-size', '5dvh']]))).toBe('5dvh');
    expect(viewportOnlyFontSize(new Map([['font-size', 'clamp(1rem, 2vw, 3rem)']]))).toBe(
      undefined,
    );
    expect(viewportOnlyFontSize(new Map([['font-size', 'calc(1rem + 1vw)']]))).toBe(undefined);
    expect(viewportOnlyFontSize(new Map([['font-size', '16px']]))).toBe(undefined);
  });
  it('ページ内の要素に一致するルールだけを指摘する', () => {
    document.head.innerHTML = '<style>h1 { font-size: 4vw } .unused { font-size: 2vw }</style>';
    document.body.innerHTML = '<h1>タイトル</h1>';
    const results = inspectStylesheets().results.filter(
      (result) => result.ruleId === 'css-font-size-viewport',
    );
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ severity: 'serious', wcag: ['1.4.4'] });
  });
  it('文字サイズ200%の検査後に元のスタイルへ戻す', async () => {
    document.body.innerHTML = '<p style="font-size: 14px !important">本文</p><span>注記</span>';
    const results = await runTextResizeTest();
    expect(results.map((result) => result.id)).toEqual([
      'text-resize-clip',
      'text-resize-overflow',
    ]);
    const p = document.querySelector('p')!;
    expect(p.style.getPropertyValue('font-size')).toBe('14px');
    expect(p.style.getPropertyPriority('font-size')).toBe('important');
    expect(document.querySelector('span')!.getAttribute('style')).toBeFalsy();
  });
  it('文字サイズ200%をオンにすると変更したままにし、オフで元に戻す', async () => {
    document.body.innerHTML = '<p style="font-size: 14px !important">本文</p><span>注記</span>';
    const results = await setTextResize(true);
    expect(results.map((result) => result.id)).toContain('text-resize-clip');
    expect(isTextResized()).toBe(true);
    const p = document.querySelector('p')!;
    expect(p.style.getPropertyValue('font-size')).toBe('28px');
    // もう一度オンにしても二重に拡大しない（元に戻してから適用し直す）
    await setTextResize(true);
    expect(p.style.getPropertyValue('font-size')).toBe('28px');
    expect(await setTextResize(false)).toEqual([]);
    expect(isTextResized()).toBe(false);
    expect(p.style.getPropertyValue('font-size')).toBe('14px');
    expect(p.style.getPropertyPriority('font-size')).toBe('important');
    expect(document.querySelector('span')!.getAttribute('style')).toBeFalsy();
  });
  it('拡大後の確認で、切れ・画面外・固定表示の3項目を返す', async () => {
    document.body.innerHTML = '<header style="position: fixed">ヘッダー</header><p>本文</p>';
    recordZoomBaseline();
    const results = await runZoomCheck(2, 0);
    expect(results.map((result) => [result.id, result.title])).toEqual([
      ['zoom-clip', '拡大200%（切れ）'],
      ['zoom-offscreen', '拡大200%（画面外へのはみ出し）'],
      ['zoom-fixed', '拡大200%（固定表示の要素）'],
    ]);
    // jsdomでは要素の大きさが0のため、画面を覆う割合は0%として扱う
    expect(results[2]).toMatchObject({ status: 'pass' });
    expect(results[2].evidence).toContain('約0%');
  });
  it('文字間隔の変更をオンにすると適用したままにし、オフで取り除く', async () => {
    document.body.innerHTML = '<p>本文</p>';
    const results = await setTextSpacing(true);
    expect(results[0]).toMatchObject({ id: 'text-spacing' });
    expect(isTextSpacingApplied()).toBe(true);
    await setTextSpacing(true);
    expect(document.querySelectorAll('#__wai_text_spacing__')).toHaveLength(1);
    await setTextSpacing(false);
    expect(isTextSpacingApplied()).toBe(false);
  });
});
