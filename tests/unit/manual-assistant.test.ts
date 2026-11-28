import { beforeEach, describe, expect, it } from 'vitest';
import {
  runManualAutomation,
  startFocusRecording,
  stopFocusRecording,
} from '../../src/content/manual-assistant';

beforeEach(() => {
  document.body.innerHTML = '';
  stopFocusRecording();
});

describe('手動確認アシスタント', () => {
  it('字幕のない動画と自動再生を要確認にする', () => {
    document.body.innerHTML = '<video id="movie" autoplay></video>';
    const results = runManualAutomation();
    expect(results.find((result) => result.id === 'media-captions')?.status).toBe('review');
    expect(results.find((result) => result.id === 'media-autoplay')?.status).toBe('review');
  });

  it('フォーカス移動を記録する', () => {
    document.body.innerHTML = '<button id="save">保存</button>';
    startFocusRecording();
    document.querySelector<HTMLButtonElement>('#save')?.focus();
    const records = stopFocusRecording();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ selector: '#save', name: '保存' });
  });
});

describe('文字間隔テスト', () => {
  it('検査後にスタイルを元へ戻す', async () => {
    const { runTextSpacingTest } = await import('../../src/content/manual-assistant');
    document.body.innerHTML = '<p>本文</p>';
    const results = await runTextSpacingTest();
    expect(results[0].id).toBe('text-spacing');
    expect(document.getElementById('__wai_text_spacing__')).toBeNull();
  });
});
