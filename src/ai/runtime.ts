import type {
  AIAvailability,
  AIDownloadProgressEvent,
  ChromeAIGlobals,
  LanguageDetectorSession,
  LanguageModelOptions,
  LanguageModelSession,
  TranslatorSession,
} from './types';

export type AIFeature = 'prompt' | 'promptImage' | 'translator' | 'detector';
export type FeatureStatus = AIAvailability | 'unsupported';

const g = () => globalThis as typeof globalThis & ChromeAIGlobals;

export const SYSTEM_PROMPT =
  'あなたはWebアクセシビリティ（WCAG 2.2）の専門家です。' +
  '日本語のWebページを検査し、判定と理由と改善案を必ず日本語で、指定されたJSON形式だけで返します。' +
  '確信が持てない場合は無理に問題とせず、判断できない旨を返してください。';

export const FEATURE_LABELS: Record<AIFeature, string> = {
  prompt: 'Prompt API（テキスト）',
  promptImage: 'Prompt API（画像）',
  translator: 'Translator API（英語→日本語）',
  detector: 'Language Detector API',
};

/** 組み込みAI APIがひとつでも存在するか（Chrome以外のChromiumではfalse）。 */
export const hasBuiltInAI = () => !!(g().LanguageModel || g().Translator || g().LanguageDetector);

let outputLanguage: 'ja' | 'en' = 'ja';

function promptOptions(image: boolean, language: 'ja' | 'en'): LanguageModelOptions {
  return {
    expectedInputs: [
      { type: 'text', languages: ['ja', 'en'] },
      ...(image ? [{ type: 'image' as const }] : []),
    ],
    expectedOutputs: [{ type: 'text', languages: [language] }],
  };
}

async function promptAvailability(image: boolean): Promise<FeatureStatus> {
  const model = g().LanguageModel;
  if (!model) return 'unsupported';
  try {
    const ja = await model.availability(promptOptions(image, 'ja'));
    if (ja !== 'unavailable') return ja;
    // 日本語出力に未対応の環境では英語出力で利用します（指示は日本語のまま）。
    const en = await model.availability(promptOptions(image, 'en'));
    if (en !== 'unavailable') outputLanguage = 'en';
    return en;
  } catch {
    return 'unavailable';
  }
}

export async function checkAvailability(): Promise<Record<AIFeature, FeatureStatus>> {
  const translator = g().Translator;
  const detector = g().LanguageDetector;
  const [prompt, promptImage, translatorStatus, detectorStatus] = await Promise.all([
    promptAvailability(false),
    promptAvailability(true),
    translator
      ? translator
          .availability({ sourceLanguage: 'en', targetLanguage: 'ja' })
          .catch((): FeatureStatus => 'unavailable')
      : Promise.resolve<FeatureStatus>('unsupported'),
    detector
      ? detector.availability().catch((): FeatureStatus => 'unavailable')
      : Promise.resolve<FeatureStatus>('unsupported'),
  ]);
  return { prompt, promptImage, translator: translatorStatus, detector: detectorStatus };
}

export type ProgressCallback = (ratio: number) => void;
const monitor = (onProgress?: ProgressCallback) => (target: EventTarget) =>
  target.addEventListener('downloadprogress', (event) =>
    onProgress?.((event as AIDownloadProgressEvent).loaded),
  );

const promptSessions = new Map<'text' | 'image', Promise<LanguageModelSession>>();
let translatorSession: Promise<TranslatorSession> | null = null;
let detectorSession: Promise<LanguageDetectorSession> | null = null;

function cached<T>(promise: Promise<T>, clear: () => void): Promise<T> {
  // 失敗したセッション作成は次回やり直せるよう破棄します。
  promise.catch(clear);
  return promise;
}

/** システムプロンプトを設定したベースセッション（質問ごとにcloneして使います）。 */
export function getPromptSession(kind: 'text' | 'image', onProgress?: ProgressCallback) {
  const model = g().LanguageModel;
  if (!model) return Promise.reject(new Error('このブラウザではPrompt APIを利用できません。'));
  let session = promptSessions.get(kind);
  if (!session) {
    session = cached(
      model.create({
        ...promptOptions(kind === 'image', outputLanguage),
        initialPrompts: [{ role: 'system', content: SYSTEM_PROMPT }],
        monitor: monitor(onProgress),
      }),
      () => promptSessions.delete(kind),
    );
    promptSessions.set(kind, session);
  }
  return session;
}

export function getTranslator(onProgress?: ProgressCallback) {
  const translator = g().Translator;
  if (!translator)
    return Promise.reject(new Error('このブラウザではTranslator APIを利用できません。'));
  translatorSession ??= cached(
    translator.create({ sourceLanguage: 'en', targetLanguage: 'ja', monitor: monitor(onProgress) }),
    () => (translatorSession = null),
  );
  return translatorSession;
}

export function getLanguageDetector(onProgress?: ProgressCallback) {
  const detector = g().LanguageDetector;
  if (!detector)
    return Promise.reject(new Error('このブラウザではLanguage Detector APIを利用できません。'));
  detectorSession ??= cached(detector.create({ monitor: monitor(onProgress) }), () => {
    detectorSession = null;
  });
  return detectorSession;
}

/** モデルの出力からJSONを取り出します（コードフェンスや前後の文章が付いても解析します）。 */
export function parseJson<T>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1] ?? text;
  const start = fenced.search(/[[{]/);
  const end = Math.max(fenced.lastIndexOf('}'), fenced.lastIndexOf(']'));
  if (start < 0 || end < start) throw new Error('AIの応答をJSONとして解析できませんでした。');
  return JSON.parse(fenced.slice(start, end + 1)) as T;
}

/**
 * ベースセッションを複製して1回だけ質問し、JSONで回答を受け取ります。
 * 質問ごとに複製することで、前の質問の内容が次の判定に影響しないようにします。
 */
export async function promptJson<T>(
  base: LanguageModelSession,
  input: string | Parameters<LanguageModelSession['prompt']>[0],
  schema: object,
  signal?: AbortSignal,
): Promise<T> {
  const session = await base.clone({ signal });
  try {
    let text: string;
    try {
      text = await session.prompt(input, { responseConstraint: schema, signal });
    } catch (error) {
      // 構造化出力に未対応のバージョンでは制約なしで再試行します。
      if (!(error instanceof DOMException) || error.name !== 'NotSupportedError') throw error;
      text = await session.prompt(input, { signal });
    }
    return parseJson<T>(text);
  } finally {
    session.destroy();
  }
}

export const isAbort = (error: unknown) =>
  error instanceof DOMException && error.name === 'AbortError';
