import type Anthropic from '@anthropic-ai/sdk';
import {
  GEMINI_ENDPOINT,
  geminiBody,
  geminiText,
  httpErrorMessage,
  OPENAI_ENDPOINT,
  openAiBody,
  openAiText,
  PROVIDERS,
  schemaInstruction,
  strictSchema,
  type AiConfig,
  type EncodedImage,
} from './providers';

/** 1回分の質問（文章と画像） */
export interface PromptParts {
  text: string;
  images: EncodedImage[];
}

/** 思考の深さ（output_config.effort）を指定できるClaudeのモデル */
const CLAUDE_EFFORT_MODEL = /^claude-((fable|mythos|opus|sonnet|haiku)-5|opus-4-[5-8]|sonnet-4-6)/;
/** サーバー側のフォールバック（回答を控えたときに別のモデルで再実行）に対応するClaudeのモデル */
const CLAUDE_FALLBACK_MODELS = new Set([
  'claude-fable-5-2',
  'claude-fable-5-1',
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-sonnet-5-5',
]);

/** 応答の本文を取り出します（回答を控えた場合はエラーにします）。 */
function claudeText(response: { stop_reason: string | null; content: { type: string }[] }): string {
  if (response.stop_reason === 'refusal')
    throw new Error(
      'Claudeが回答を控えました。内容を変えて再実行するか、別のAIで確認してください。',
    );
  const text = response.content
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map((block) => block.text)
    .join('');
  if (!text)
    throw new Error(
      `Claudeから回答を得られませんでした（${response.stop_reason ?? '理由不明'}）。`,
    );
  return text;
}

async function askClaude(
  config: AiConfig,
  system: string,
  parts: PromptParts,
  schema: object,
  signal?: AbortSignal,
): Promise<string> {
  // SDKは大きいため、Claudeを使うときだけ読み込みます（サイドパネルの初期表示を軽くするため）。
  const { default: AnthropicClient } = await import('@anthropic-ai/sdk');
  const client = new AnthropicClient({ apiKey: config.apiKey, dangerouslyAllowBrowser: true });
  const content: Anthropic.ContentBlockParam[] = [
    ...parts.images.map((image): Anthropic.ImageBlockParam => ({
      type: 'image',
      source: { type: 'base64', media_type: image.mediaType, data: image.data },
    })),
    { type: 'text', text: parts.text },
  ];
  const model = config.model.trim();
  const params = {
    model,
    max_tokens: 16000,
    system,
    messages: [{ role: 'user' as const, content }],
    output_config: {
      // 判定と短い説明だけを返す用途のため、思考の深さは低めにして応答を速くします。
      ...(CLAUDE_EFFORT_MODEL.test(model) ? { effort: 'low' as const } : {}),
      format: {
        type: 'json_schema' as const,
        schema: strictSchema(schema) as Record<string, unknown>,
      },
    },
  };
  try {
    if (CLAUDE_FALLBACK_MODELS.has(model))
      return claudeText(
        await client.beta.messages.create(
          { ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' },
          { signal },
        ),
      );
    return claudeText(await client.messages.create(params, { signal }));
  } catch (error) {
    if (error instanceof AnthropicClient.AuthenticationError)
      throw new Error('Claudeの認証に失敗しました。設定のAPIキーを確認してください。');
    if (error instanceof AnthropicClient.RateLimitError)
      throw new Error('Claudeの利用上限に達しました。時間をおいて再実行してください。');
    if (error instanceof AnthropicClient.APIUserAbortError)
      throw new DOMException('中止しました。', 'AbortError');
    if (error instanceof AnthropicClient.APIError)
      throw new Error(`Claudeでエラーが発生しました: ${error.message}`);
    throw error;
  }
}

async function postJson(
  label: string,
  url: string,
  headers: Record<string, string>,
  body: object,
  signal?: AbortSignal,
) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal,
  });
  const json: unknown = await response.json().catch(() => undefined);
  return { ok: response.ok, status: response.status, json, label };
}

/**
 * 構造化出力つきで送信し、400エラー（構造化出力に未対応のモデルなど）のときは
 * スキーマを質問文に書いて、構造化出力なしで1回だけ再送します。
 */
async function withSchemaFallback(
  label: string,
  send: (
    schema: object | null,
    text: string,
  ) => Promise<{ ok: boolean; status: number; json: unknown }>,
  parts: PromptParts,
  schema: object,
  read: (json: unknown) => string,
): Promise<string> {
  const strict = strictSchema(schema) as object;
  let result = await send(strict, parts.text);
  if (!result.ok && result.status === 400)
    result = await send(null, parts.text + schemaInstruction(strict));
  if (!result.ok) throw new Error(httpErrorMessage(label, result.status, result.json));
  return read(result.json);
}

function askGemini(
  config: AiConfig,
  system: string,
  parts: PromptParts,
  schema: object,
  signal?: AbortSignal,
) {
  const url = `${GEMINI_ENDPOINT}/${encodeURIComponent(config.model.trim())}:generateContent`;
  return withSchemaFallback(
    'Gemini API',
    (constraint, text) =>
      postJson(
        'Gemini API',
        url,
        { 'x-goog-api-key': config.apiKey.trim() },
        geminiBody(system, text, parts.images, constraint),
        signal,
      ),
    parts,
    schema,
    geminiText,
  );
}

function askOpenAiCompatible(
  config: AiConfig,
  system: string,
  parts: PromptParts,
  schema: object,
  signal?: AbortSignal,
) {
  const local = config.provider === 'local';
  const base = (local ? config.endpoint : OPENAI_ENDPOINT).trim().replace(/\/+$/, '');
  const label = local ? 'ローカルLLM' : 'OpenAI API';
  const headers: Record<string, string> = config.apiKey.trim()
    ? { Authorization: `Bearer ${config.apiKey.trim()}` }
    : {};
  return withSchemaFallback(
    label,
    (constraint, text) =>
      postJson(
        label,
        `${base}/chat/completions`,
        headers,
        openAiBody(config.model.trim(), system, text, parts.images, constraint),
        signal,
      ),
    parts,
    schema,
    openAiText,
  );
}

/** クラウド（またはローカルLLM）のAIへ1回だけ質問し、JSONの文字列を受け取ります。 */
export function askCloud(
  config: AiConfig,
  system: string,
  parts: PromptParts,
  schema: object,
  signal?: AbortSignal,
): Promise<string> {
  switch (config.provider) {
    case 'claude':
      return askClaude(config, system, parts, schema, signal);
    case 'gemini':
      return askGemini(config, system, parts, schema, signal);
    case 'openai':
    case 'local':
      return askOpenAiCompatible(config, system, parts, schema, signal);
    default:
      return Promise.reject(
        new Error(`${PROVIDERS[config.provider].label}はクラウドのAIではありません。`),
      );
  }
}
