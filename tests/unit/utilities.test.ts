import { describe, expect, it } from 'vitest';
import { uniqueSelector } from '../../src/content/selector';
import { sanitizeHtml } from '../../src/content/sanitizer';
import { normalizeValidatorResponse } from '../../src/validator/normalize';
import { csvEscape } from '../../src/report/csv';
import { translateValidatorMessage } from '../../src/validator/translations';
describe('ユーティリティ', () => {
  it('一意なセレクターを生成する', () => {
    document.body.innerHTML = '<div><button id="save">保存</button></div>';
    expect(uniqueSelector(document.querySelector('button')!)).toBe('#save');
  });
  it('HTMLをサニタイズする', () => {
    const result = sanitizeHtml(
      '<html><body><!--x--><input value="secret"><input type="hidden" name="csrf_token" value="x"><textarea>secret</textarea></body></html>',
      {
        inputValues: true,
        textareaValues: true,
        selectState: true,
        hiddenFields: true,
        comments: true,
        dataAttributes: false,
        nonce: true,
        csrf: true,
        passwords: true,
      },
    );
    expect(result.html).not.toContain('secret');
    expect(result.html).not.toContain('csrf_token');
    expect(result.removed).toBeGreaterThan(2);
  });
  it('W3C応答を正規化する', () => {
    const result = normalizeValidatorResponse({
      messages: [{ type: 'info', subType: 'warning', message: 'Duplicate ID', firstLine: 2 }],
    });
    expect(result.messages[0]).toMatchObject({ type: 'warning', firstLine: 2 });
  });
  it('CSVをエスケープする', () => {
    expect(csvEscape('a,"b"')).toBe('"a,""b"""');
  });
  it('よくあるW3Cメッセージへ日本語補足を付ける', () => {
    expect(translateValidatorMessage('Duplicate ID “main”.')).toContain('一意');
    expect(translateValidatorMessage('Bad value foo for attribute bar.')).toContain('属性値');
  });
});
