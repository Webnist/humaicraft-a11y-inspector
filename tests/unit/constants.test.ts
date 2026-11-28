import { describe, expect, it } from 'vitest';
import { permissionPattern, unsupportedPageReason } from '../../src/shared/constants';

describe('対象ページ判定', () => {
  it('URLがまだ取得できない場合は制限ページと断定しない', () => {
    expect(unsupportedPageReason(undefined)).toBeUndefined();
  });

  it('通常ページは検査対象にする', () => {
    expect(unsupportedPageReason('https://example.com/page')).toBeUndefined();
  });

  it('Chrome内部ページを除外する', () => {
    expect(unsupportedPageReason('chrome://settings/')).toContain('内部ページ');
  });

  it('クエリ付きPDFを除外する', () => {
    expect(unsupportedPageReason('https://example.com/file.pdf?download=1')).toContain('PDF');
  });

  it('検査対象オリジンだけの権限パターンを生成する', () => {
    expect(permissionPattern('https://example.com/path?q=1')).toBe('https://example.com/*');
    expect(permissionPattern('file:///tmp/test.html')).toBe('file:///*');
  });
});
