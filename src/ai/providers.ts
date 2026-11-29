/** AI確認に使うAIの種類 */
export type AiProviderId = 'nano' | 'claude' | 'gemini' | 'openai' | 'local';
export type CloudProviderId = Exclude<AiProviderId, 'nano'>;

export interface AiConfig {
  provider: AiProviderId;
  apiKey: string;
  model: string;
  /** ローカルLLM（OpenAI互換API）のベースURL */
  endpoint: string;
  /** クラウドのAIへ送信する前に確認する */
  confirm: boolean;
}

export interface ProviderInfo {
  label: string;
  /** 既定のモデル（設定で変更できます） */
  defaultModel: string;
  /** モデル名の候補（入力補完用） */
  models: string[];
  needsKey: boolean;
}

export const PROVIDERS: Record<AiProviderId, ProviderInfo> = {
  nano: { label: 'Chrome組み込みAI（Gemini Nano）', defaultModel: '', models: [], needsKey: false },
  claude: {
    label: 'Claude（Anthropic API）',
    defaultModel: 'claude-opus-5-5',
    models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
    needsKey: true,
  },
  gemini: {
    label: 'Gemini API（Google）',
    defaultModel: 'gemini-2.5-flash',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    needsKey: true,
  },
  openai: {
    label: 'OpenAI API',
    defaultModel: 'gpt-5-mini',
    models: ['gpt-5-mini', 'gpt-5'],
    needsKey: true,
  },
  local: {
    label: 'ローカルLLM（OpenAI互換API）',
    defaultModel: '',
    models: [],
    needsKey: false,
  },
};

export const DEFAULT_LOCAL_ENDPOINT = 'http://localhost:11434/v1';
export const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
export const OPENAI_ENDPOINT = 'https://api.openai.com/v1';

const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|.*\.localhost)$/i;

/** 端末内（localhost）のエンドポイントならtrue。送信前の確認を省きます。 */
export function isLocalEndpoint(endpoint: string) {
  try {
    return LOCAL_HOST.test(new URL(endpoint).hostname);
  } catch {
    return false;
  }
}

/** 送信先のオリジン（chrome.permissionsで要求する形式）。 */
export function providerOrigin(config: Pick<AiConfig, 'provider' | 'endpoint'>): string | null {
  switch (config.provider) {
    case 'claude':
      return 'https://api.anthropic.com/*';
    case 'gemini':
      return 'https://generativelanguage.googleapis.com/*';
    case 'openai':
      return 'https://api.openai.com/*';
    case 'local':
      try {
        const url = new URL(config.endpoint);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
        // 権限のパターンにはポート番号を含められないため、ホスト名までにします。
        return `${url.protocol}//${url.hostname}/*`;
      } catch {
        return null;
      }
    default:
      return null;
  }
}

/** 設定が揃っていて、このAIを使えるか（組み込みAIは別途ブラウザの対応を確認します）。 */
export function isConfigured(config: AiConfig) {
  if (config.provider === 'nano') return true;
  if (config.provider === 'local') return !!providerOrigin(config) && !!config.model.trim();
  return !!config.apiKey.trim() && !!config.model.trim();
}

/** 送信前に確認が必要か（クラウドのAI、またはlocalhost以外のローカルLLM）。 */
export function needsConsent(config: AiConfig) {
  if (!config.confirm || config.provider === 'nano') return false;
  return !(config.provider === 'local' && isLocalEndpoint(config.endpoint));
}

const UNSUPPORTED_KEYWORDS = [
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'pattern',
  'minItems',
  'maxItems',
];

/**
 * 構造化出力用にJSONスキーマを整えます。
 * すべてのobjectに additionalProperties: false と全プロパティの required を付け、
 * Claude・OpenAIの構造化出力が受け付けない数値・文字列・配列の制約を取り除きます。
 */
export function strictSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(strictSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (UNSUPPORTED_KEYWORDS.includes(key)) continue;
    if (key === 'properties' && value && typeof value === 'object') {
      result.properties = Object.fromEntries(
        Object.entries(value).map(([name, child]) => [name, strictSchema(child)]),
      );
    } else result[key] = strictSchema(value);
  }
  if (result.type === 'object') {
    result.additionalProperties = false;
    result.required = Object.keys((result.properties as object | undefined) ?? {});
  }
  return result;
}

/** 構造化出力を使えないときに、質問文へ付けるJSON形式の指示。 */
export const schemaInstruction = (schema: object) =>
  `\n\n回答は次のJSONスキーマに従うJSONだけを出力してください（説明文やコードフェンスは不要）。\n${JSON.stringify(schema)}`;

export interface EncodedImage {
  mediaType: 'image/jpeg' | 'image/png';
  data: string;
}

/** Gemini API（generateContent）のリクエスト本文 */
export function geminiBody(
  system: string,
  text: string,
  images: EncodedImage[],
  schema: object | null,
) {
  return {
    systemInstruction: { parts: [{ text: system }] },
    contents: [
      {
        role: 'user',
        parts: [
          ...images.map((image) => ({
            inlineData: { mimeType: image.mediaType, data: image.data },
          })),
          { text },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      ...(schema ? { responseJsonSchema: schema } : {}),
    },
  };
}

/** Gemini APIの応答から本文を取り出します。 */
export function geminiText(body: unknown): string {
  const value = body as {
    candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
    promptFeedback?: { blockReason?: string };
  };
  if (value.promptFeedback?.blockReason)
    throw new Error(`Gemini APIが回答を控えました（${value.promptFeedback.blockReason}）。`);
  const candidate = value.candidates?.[0];
  const text = candidate?.content?.parts?.map((part) => part.text ?? '').join('') ?? '';
  if (!text)
    throw new Error(
      `Gemini APIから回答を得られませんでした（${candidate?.finishReason ?? '理由不明'}）。`,
    );
  return text;
}

/** OpenAI互換API（Chat Completions）のリクエスト本文 */
export function openAiBody(
  model: string,
  system: string,
  text: string,
  images: EncodedImage[],
  schema: object | null,
) {
  return {
    model,
    messages: [
      { role: 'system', content: system },
      {
        role: 'user',
        content: [
          { type: 'text', text },
          ...images.map((image) => ({
            type: 'image_url',
            image_url: { url: `data:${image.mediaType};base64,${image.data}` },
          })),
        ],
      },
    ],
    ...(schema
      ? {
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'result', schema, strict: true },
          },
        }
      : {}),
  };
}

/** OpenAI互換APIの応答から本文を取り出します。 */
export function openAiText(body: unknown): string {
  const value = body as {
    choices?: {
      message?: { content?: string | null; refusal?: string | null };
      finish_reason?: string;
    }[];
  };
  const choice = value.choices?.[0];
  if (choice?.message?.refusal) throw new Error(`AIが回答を控えました: ${choice.message.refusal}`);
  const text = choice?.message?.content ?? '';
  if (!text)
    throw new Error(`AIから回答を得られませんでした（${choice?.finish_reason ?? '理由不明'}）。`);
  return text;
}

/** HTTPエラーの応答から、利用者向けのメッセージを作ります。 */
export function httpErrorMessage(label: string, status: number, body: unknown) {
  const error = (body as { error?: { message?: string } | string } | undefined)?.error;
  const detail = typeof error === 'string' ? error : (error?.message ?? `HTTP ${status}`);
  if (status === 401 || status === 403)
    return `${label}の認証に失敗しました。設定のAPIキーを確認してください（${detail}）。`;
  if (status === 429)
    return `${label}の利用上限に達しました。時間をおいて再実行してください（${detail}）。`;
  return `${label}でエラーが発生しました: ${detail}`;
}
