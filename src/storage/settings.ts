import type { SanitizeOptions } from '../content/sanitizer';
export interface Settings {
  validatorEndpoint: string;
  validatorMode: 'dom' | 'source' | 'both';
  confirmBeforeSend: boolean;
  sanitization: SanitizeOptions;
  ignoredRules: string[];
  /** 検査後に英語のメッセージをTranslator APIで自動翻訳する */
  aiTranslate: boolean;
}
export const DEFAULT_SETTINGS: Settings = {
  validatorEndpoint: 'https://validator.w3.org/nu/?out=json',
  validatorMode: 'dom',
  confirmBeforeSend: true,
  sanitization: {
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
  ignoredRules: [],
  aiTranslate: true,
};
export async function loadSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get('settings');
  const candidate = stored.settings;
  if (!candidate || typeof candidate !== 'object') return DEFAULT_SETTINGS;
  const partial = candidate as Partial<Settings>;
  return {
    ...DEFAULT_SETTINGS,
    ...partial,
    sanitization: { ...DEFAULT_SETTINGS.sanitization, ...partial.sanitization },
  };
}
export const saveSettings = (settings: Settings) => chrome.storage.local.set({ settings });
