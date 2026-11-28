import { beforeEach, describe, expect, it } from 'vitest';
import { inspectHeadings } from '../../src/rules/headings';
import { inspectLandmarks } from '../../src/rules/landmarks';
import { inspectImages } from '../../src/rules/images';
import { inspectLinks } from '../../src/rules/links';
import { inspectForms } from '../../src/rules/forms';
beforeEach(() => {
  document.body.innerHTML = '';
});
describe('独自ルール', () => {
  it('見出しレベル飛びを検出する', () => {
    document.body.innerHTML = '<h1>A</h1><h3>B</h3>';
    expect(inspectHeadings().results.some((r) => r.ruleId === 'heading-level-skip')).toBe(true);
  });
  it('複数h1を検出する', () => {
    document.body.innerHTML = '<h1>A</h1><h1>B</h1>';
    expect(inspectHeadings().results.some((r) => r.ruleId === 'heading-h1-multiple')).toBe(true);
  });
  it('複数mainを検出する', () => {
    document.body.innerHTML = '<main></main><main></main>';
    expect(inspectLandmarks().results.some((r) => r.ruleId === 'landmark-main-multiple')).toBe(
      true,
    );
  });
  it('複数navの名前不足を検出する', () => {
    document.body.innerHTML = '<nav></nav><nav aria-label="補助"></nav>';
    expect(inspectLandmarks().results.some((r) => r.ruleId === 'landmark-name')).toBe(true);
  });
  it('alt不足を検出する', () => {
    document.body.innerHTML = '<img src="a.png">';
    expect(inspectImages()[0].ruleId).toBe('image-alt-missing');
  });
  it('空リンクを検出する', () => {
    document.body.innerHTML = '<a href="/"></a>';
    expect(inspectLinks().some((r) => r.ruleId === 'link-empty')).toBe(true);
  });
  it('ラベル不足を検出する', () => {
    document.body.innerHTML = '<input type="text">';
    expect(inspectForms().some((r) => r.ruleId === 'form-label-missing')).toBe(true);
  });
  it('aria参照先不足を検出する', () => {
    document.body.innerHTML = '<input aria-label="検索" aria-describedby="missing">';
    expect(inspectForms().some((r) => r.ruleId === 'aria-reference-missing')).toBe(true);
  });
});
