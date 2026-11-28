/**
 * Chrome組み込みAI（Gemini Nano）APIの最小限の型定義。
 * https://developer.chrome.com/docs/ai/built-in-apis
 * ArcなどChrome以外のChromiumでは存在しないため、すべて任意プロパティとして扱います。
 */
export type AIAvailability = 'unavailable' | 'downloadable' | 'downloading' | 'available';

export interface AIDownloadProgressEvent extends Event {
  /** 0〜1のダウンロード進捗 */
  loaded: number;
}
export type AICreateMonitorCallback = (monitor: EventTarget) => void;

export interface LanguageModelExpected {
  type: 'text' | 'image' | 'audio';
  languages?: string[];
}
export type LanguageModelContent =
  { type: 'text'; value: string } | { type: 'image'; value: ImageBitmapSource };
export interface LanguageModelMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | LanguageModelContent[];
}
export interface LanguageModelOptions {
  expectedInputs?: LanguageModelExpected[];
  expectedOutputs?: LanguageModelExpected[];
}
export interface LanguageModelCreateOptions extends LanguageModelOptions {
  initialPrompts?: LanguageModelMessage[];
  monitor?: AICreateMonitorCallback;
  signal?: AbortSignal;
}
export interface LanguageModelPromptOptions {
  responseConstraint?: object;
  signal?: AbortSignal;
}
export interface LanguageModelSession {
  prompt(
    input: string | LanguageModelMessage[],
    options?: LanguageModelPromptOptions,
  ): Promise<string>;
  clone(options?: { signal?: AbortSignal }): Promise<LanguageModelSession>;
  destroy(): void;
}
export interface LanguageModelStatic {
  availability(options?: LanguageModelOptions): Promise<AIAvailability>;
  create(options?: LanguageModelCreateOptions): Promise<LanguageModelSession>;
}

export interface TranslatorOptions {
  sourceLanguage: string;
  targetLanguage: string;
}
export interface TranslatorSession {
  translate(text: string, options?: { signal?: AbortSignal }): Promise<string>;
  destroy(): void;
}
export interface TranslatorStatic {
  availability(options: TranslatorOptions): Promise<AIAvailability>;
  create(
    options: TranslatorOptions & { monitor?: AICreateMonitorCallback; signal?: AbortSignal },
  ): Promise<TranslatorSession>;
}

export interface LanguageDetectionResult {
  detectedLanguage: string;
  confidence: number;
}
export interface LanguageDetectorSession {
  detect(text: string, options?: { signal?: AbortSignal }): Promise<LanguageDetectionResult[]>;
  destroy(): void;
}
export interface LanguageDetectorStatic {
  availability(): Promise<AIAvailability>;
  create(options?: {
    monitor?: AICreateMonitorCallback;
    signal?: AbortSignal;
  }): Promise<LanguageDetectorSession>;
}

export interface ChromeAIGlobals {
  LanguageModel?: LanguageModelStatic;
  Translator?: TranslatorStatic;
  LanguageDetector?: LanguageDetectorStatic;
}
