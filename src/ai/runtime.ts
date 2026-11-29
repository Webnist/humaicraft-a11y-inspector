import type {
  AIAvailability,
  AIDownloadProgressEvent,
  ChromeAIGlobals,
  LanguageDetectorSession,
  LanguageModelMessage,
  LanguageModelOptions,
  LanguageModelSession,
  TranslatorSession,
} from './types';
import { askCloud, type PromptParts } from './cloud';
import { encodeImage } from './image';
import { isConfigured, needsConsent, PROVIDERS, providerOrigin, type AiConfig } from './providers';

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

let aiConfig: AiConfig = { provider: 'nano', apiKey: '', model: '', endpoint: '', confirm: true };
let consentPrompt: ((message: string) => Promise<boolean>) | null = null;
/** 送信の同意を得た処理の実行中（AI総合検査など）は、途中の確認を省きます。 */
let consentHeld = 0;

/** 使用するAIの設定と、送信前の確認の方法を設定します。 */
export function configureAi(config: AiConfig, ask?: (message: string) => Promise<boolean>) {
  aiConfig = config;
  if (ask) consentPrompt = ask;
}
export const currentAiProvider = () => aiConfig.provider;
export const isCloudAi = () => aiConfig.provider !== 'nano';

/** 画面やレポートに表示するAIの名前（例: 「Claude（Anthropic API）・claude-opus-5-5」） */
export function aiLabel() {
  const info = PROVIDERS[aiConfig.provider];
  return aiConfig.provider === 'nano' ? info.label : `${info.label}・${aiConfig.model.trim()}`;
}

/** 文章・画像を判定するAI（Prompt APIまたはクラウドのAI）を使えるか。 */
export function aiEnabled() {
  return aiConfig.provider === 'nano' ? !!g().LanguageModel : isConfigured(aiConfig);
}

async function askConsent() {
  if (consentHeld || !needsConsent(aiConfig)) return;
  const origin = providerOrigin(aiConfig)?.replace(/\/\*$/, '') ?? '';
  const ok = consentPrompt
    ? await consentPrompt(
        `${aiLabel()}へ、ページの文章（リンク・見出し・読み上げ内容など）と画像・画面のキャプチャを送信してAIで判定します。\n送信先: ${origin}\n機密情報や個人情報を含むページでは送信しないでください。`,
      )
    : true;
  if (!ok) throw new DOMException('AIへの送信を取りやめました。', 'AbortError');
}

/** 送信の同意を1回だけ確認し、処理が終わるまでは確認を省きます（複数のAI確認を続けて行う処理用）。 */
export async function withAiConsent<T>(run: () => Promise<T>): Promise<T> {
  await askConsent();
  consentHeld += 1;
  try {
    return await run();
  } finally {
    consentHeld -= 1;
  }
}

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
  const cloud: FeatureStatus | null = isCloudAi()
    ? isConfigured(aiConfig)
      ? 'available'
      : 'unavailable'
    : null;
  const translator = g().Translator;
  const detector = g().LanguageDetector;
  const [prompt, promptImage, translatorStatus, detectorStatus] = await Promise.all([
    cloud ?? promptAvailability(false),
    cloud ?? promptAvailability(true),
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

/** 利用状況の一覧に表示する機能名（クラウドのAIではAIの名前を表示します）。 */
export function featureLabel(feature: AIFeature) {
  if (isCloudAi() && (feature === 'prompt' || feature === 'promptImage'))
    return `${aiLabel()}（${feature === 'prompt' ? 'テキスト' : '画像'}）`;
  return FEATURE_LABELS[feature];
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

function nanoSession(kind: 'text' | 'image', onProgress?: ProgressCallback) {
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

export type PromptInput = string | LanguageModelMessage[];

/** AIへの質問の窓口。組み込みAIでもクラウドのAIでも同じ使い方になります。 */
export interface AiSession {
  promptJson<T>(input: PromptInput, schema: object, signal?: AbortSignal): Promise<T>;
}

/** Prompt API向けの入力を、クラウドのAIへ送る文章と画像に変換します。 */
async function toParts(input: PromptInput): Promise<PromptParts> {
  if (typeof input === 'string') return { text: input, images: [] };
  const texts: string[] = [];
  const images: PromptParts['images'] = [];
  for (const message of input) {
    if (typeof message.content === 'string') texts.push(message.content);
    else
      for (const part of message.content) {
        if (part.type === 'text') texts.push(part.value);
        else images.push(await encodeImage(part.value));
      }
  }
  return { text: texts.join('\n'), images };
}

/**
 * 設定したAIのセッションを返します。
 * クラウドのAIでは、設定・権限を確かめ、必要なら送信前に確認します。
 */
export async function getPromptSession(
  kind: 'text' | 'image',
  onProgress?: ProgressCallback,
): Promise<AiSession> {
  if (isCloudAi()) {
    const config = aiConfig;
    const info = PROVIDERS[config.provider];
    if (!isConfigured(config))
      throw new Error(
        `${info.label}の設定（${info.needsKey ? 'APIキー・' : 'エンドポイント・'}モデル）が未入力です。設定タブで入力してください。`,
      );
    const origin = providerOrigin(config);
    if (origin && !(await chrome.permissions.contains({ origins: [origin] })))
      throw new Error(
        `${origin.replace(/\/\*$/, '')}への通信が許可されていません。設定タブで「設定を保存」を押して許可してください。`,
      );
    await askConsent();
    return {
      promptJson: async <T>(input: PromptInput, schema: object, signal?: AbortSignal) =>
        parseJson<T>(await askCloud(config, SYSTEM_PROMPT, await toParts(input), schema, signal)),
    };
  }
  const base = await nanoSession(kind, onProgress);
  return {
    promptJson: <T>(input: PromptInput, schema: object, signal?: AbortSignal) =>
      nanoPromptJson<T>(base, input, schema, signal),
  };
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
/** Prompt APIのベースセッションを複製して1回だけ質問し、JSONで回答を受け取ります。 */
export async function nanoPromptJson<T>(
  base: LanguageModelSession,
  input: PromptInput,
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

/** 1回だけ質問し、JSONで回答を受け取ります（前の質問の内容は次の判定に影響しません）。 */
export function promptJson<T>(
  session: AiSession,
  input: PromptInput,
  schema: object,
  signal?: AbortSignal,
): Promise<T> {
  return session.promptJson<T>(input, schema, signal);
}

export const isAbort = (error: unknown) =>
  error instanceof DOMException && error.name === 'AbortError';
