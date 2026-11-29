import { describe, expect, it } from 'vitest';
import {
  geminiBody,
  geminiText,
  httpErrorMessage,
  isConfigured,
  isLocalEndpoint,
  needsConsent,
  openAiBody,
  openAiText,
  providerOrigin,
  strictSchema,
  type AiConfig,
} from '../../src/ai/providers';
import { aiConfigOf, DEFAULT_SETTINGS } from '../../src/storage/settings';

const config = (overrides: Partial<AiConfig>): AiConfig => ({
  provider: 'claude',
  apiKey: 'key',
  model: 'claude-opus-5-5',
  endpoint: '',
  confirm: true,
  ...overrides,
});

describe('AIの設定', () => {
  it('APIキーとモデルが揃っていれば使える（ローカルLLMはエンドポイントとモデル）', () => {
    expect(isConfigured(config({}))).toBe(true);
    expect(isConfigured(config({ apiKey: ' ' }))).toBe(false);
    expect(isConfigured(config({ model: '' }))).toBe(false);
    expect(
      isConfigured(
        config({
          provider: 'local',
          apiKey: '',
          endpoint: 'http://localhost:11434/v1',
          model: 'gemma3',
        }),
      ),
    ).toBe(true);
    expect(isConfigured(config({ provider: 'local', endpoint: 'ftp://x', model: 'gemma3' }))).toBe(
      false,
    );
    expect(isConfigured(config({ provider: 'nano', apiKey: '' }))).toBe(true);
  });
  it('送信先のオリジンを権限の形式で返す（ポート番号は含めない）', () => {
    expect(providerOrigin(config({}))).toBe('https://api.anthropic.com/*');
    expect(providerOrigin(config({ provider: 'gemini' }))).toBe(
      'https://generativelanguage.googleapis.com/*',
    );
    expect(providerOrigin(config({ provider: 'openai' }))).toBe('https://api.openai.com/*');
    expect(
      providerOrigin(config({ provider: 'local', endpoint: 'http://localhost:11434/v1' })),
    ).toBe('http://localhost/*');
    expect(providerOrigin(config({ provider: 'nano' }))).toBeNull();
  });
  it('クラウドのAIとlocalhost以外のローカルLLMだけ、送信前に確認する', () => {
    expect(needsConsent(config({}))).toBe(true);
    expect(needsConsent(config({ confirm: false }))).toBe(false);
    expect(needsConsent(config({ provider: 'nano' }))).toBe(false);
    expect(needsConsent(config({ provider: 'local', endpoint: 'http://127.0.0.1:1234/v1' }))).toBe(
      false,
    );
    expect(
      needsConsent(config({ provider: 'local', endpoint: 'https://llm.example.com/v1' })),
    ).toBe(true);
    expect(isLocalEndpoint('http://localhost:11434/v1')).toBe(true);
    expect(isLocalEndpoint('https://example.com')).toBe(false);
  });
  it('設定から使用するAIの設定を取り出す', () => {
    expect(aiConfigOf(DEFAULT_SETTINGS)).toMatchObject({ provider: 'nano', confirm: true });
    expect(
      aiConfigOf({
        ...DEFAULT_SETTINGS,
        aiProvider: 'gemini',
        aiApiKeys: { ...DEFAULT_SETTINGS.aiApiKeys, gemini: 'g-key' },
      }),
    ).toMatchObject({ provider: 'gemini', apiKey: 'g-key', model: 'gemini-2.5-flash' });
  });
});

describe('構造化出力のスキーマ', () => {
  it('すべてのobjectにadditionalProperties: falseと全プロパティのrequiredを付け、未対応の制約を外す', () => {
    expect(
      strictSchema({
        type: 'object',
        properties: {
          items: {
            type: 'array',
            minItems: 1,
            maxItems: 10,
            items: {
              type: 'object',
              properties: {
                index: { type: 'integer', minimum: 0 },
                reason: { type: 'string', maxLength: 50 },
              },
              required: ['index'],
            },
          },
        },
      }),
    ).toEqual({
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: { index: { type: 'integer' }, reason: { type: 'string' } },
            required: ['index', 'reason'],
            additionalProperties: false,
          },
        },
      },
      required: ['items'],
      additionalProperties: false,
    });
  });
});

describe('Gemini API・OpenAI互換APIのリクエストと応答', () => {
  const image = { mediaType: 'image/jpeg' as const, data: 'AAAA' };
  const schema = { type: 'object' };
  it('Geminiのリクエストに画像・システム指示・JSONスキーマを含める', () => {
    const body = geminiBody('sys', '質問', [image], schema);
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'sys' }] });
    expect(body.contents[0].parts).toEqual([
      { inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } },
      { text: '質問' },
    ]);
    expect(body.generationConfig).toEqual({
      responseMimeType: 'application/json',
      responseJsonSchema: schema,
    });
    expect(geminiBody('sys', '質問', [], null).generationConfig).toEqual({
      responseMimeType: 'application/json',
    });
  });
  it('Geminiの応答から本文を取り出し、ブロックされた場合はエラーにする', () => {
    expect(
      geminiText({ candidates: [{ content: { parts: [{ text: '{"a"' }, { text: ':1}' }] } }] }),
    ).toBe('{"a":1}');
    expect(() => geminiText({ promptFeedback: { blockReason: 'SAFETY' } })).toThrow('SAFETY');
    expect(() => geminiText({ candidates: [{ finishReason: 'MAX_TOKENS' }] })).toThrow(
      'MAX_TOKENS',
    );
  });
  it('OpenAI互換APIのリクエストに画像（data URL）と構造化出力を含める', () => {
    const body = openAiBody('gpt-5-mini', 'sys', '質問', [image], schema);
    expect(body.messages[0]).toEqual({ role: 'system', content: 'sys' });
    expect(body.messages[1].content).toEqual([
      { type: 'text', text: '質問' },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } },
    ]);
    expect(body).toMatchObject({
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'result', schema, strict: true },
      },
    });
    expect('response_format' in openAiBody('m', 's', 't', [], null)).toBe(false);
  });
  it('OpenAI互換APIの応答から本文を取り出し、回答を控えた場合はエラーにする', () => {
    expect(openAiText({ choices: [{ message: { content: '{}' } }] })).toBe('{}');
    expect(() =>
      openAiText({ choices: [{ message: { content: null, refusal: '不可' } }] }),
    ).toThrow('不可');
  });
  it('HTTPエラーを利用者向けのメッセージにする', () => {
    expect(httpErrorMessage('OpenAI API', 401, { error: { message: 'bad key' } })).toContain(
      'APIキーを確認',
    );
    expect(httpErrorMessage('Gemini API', 429, undefined)).toContain('利用上限');
    expect(httpErrorMessage('ローカルLLM', 500, { error: 'boom' })).toBe(
      'ローカルLLMでエラーが発生しました: boom',
    );
  });
});
