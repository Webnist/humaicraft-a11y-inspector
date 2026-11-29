import { describe, expect, it } from 'vitest';
import {
  addIgnoredRule,
  DEFAULT_SETTINGS,
  FONT_SIZES,
  isFontSize,
  removeIgnoredRule,
  withoutIgnored,
} from '../../src/storage/settings';

describe('除外ルール', () => {
  it('ルールIDと表示名を追加し、重複や空のIDは追加しない', () => {
    const once = addIgnoredRule(DEFAULT_SETTINGS, 'color-contrast', '色のコントラスト');
    expect(once.ignoredRules).toEqual(['color-contrast']);
    expect(once.ignoredRuleLabels).toEqual({ 'color-contrast': '色のコントラスト' });
    expect(addIgnoredRule(once, 'color-contrast')).toBe(once);
    expect(addIgnoredRule(once, '  ')).toBe(once);
    // 元の設定は変更しません。
    expect(DEFAULT_SETTINGS.ignoredRules).toEqual([]);
  });
  it('除外を解除すると表示名も削除する', () => {
    const settings = removeIgnoredRule(
      addIgnoredRule(DEFAULT_SETTINGS, 'region', 'ランドマーク'),
      'region',
    );
    expect(settings.ignoredRules).toEqual([]);
    expect(settings.ignoredRuleLabels).toEqual({});
  });
  it('除外ルールに該当する指摘だけを取り除く', () => {
    const results = [{ ruleId: 'region' }, { ruleId: 'image-alt' }, { ruleId: 'region' }];
    expect(withoutIgnored(results, ['region'])).toEqual([{ ruleId: 'image-alt' }]);
    expect(withoutIgnored(results, [])).toBe(results);
  });
});

describe('文字サイズの設定', () => {
  it('既定は標準（14px）で、定義済みの値だけを受け付ける', () => {
    expect(DEFAULT_SETTINGS.fontSize).toBe('medium');
    expect(FONT_SIZES[DEFAULT_SETTINGS.fontSize].px).toBe(14);
    expect(isFontSize('large')).toBe(true);
    expect(isFontSize('huge')).toBe(false);
    expect(isFontSize('toString')).toBe(false);
    expect(isFontSize(16)).toBe(false);
  });
});
