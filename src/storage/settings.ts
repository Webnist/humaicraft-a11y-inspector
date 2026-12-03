import type { SanitizeOptions } from '../content/sanitizer';
import {
  DEFAULT_LOCAL_ENDPOINT,
  PROVIDERS,
  type AiConfig,
  type AiProviderId,
  type CloudProviderId,
} from '../ai/providers';

const CLOUD_PROVIDERS: CloudProviderId[] = ['claude', 'gemini', 'openai', 'local'];
const isProvider = (value: unknown): value is AiProviderId =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(PROVIDERS, value);
const stringMap = (value: unknown, fallback: Record<CloudProviderId, string>) =>
  Object.fromEntries(
    CLOUD_PROVIDERS.map((id) => {
      const stored = (value as Record<string, unknown> | undefined)?.[id];
      return [id, typeof stored === 'string' ? stored : fallback[id]];
    }),
  ) as Record<CloudProviderId, string>;

/** 画面の文字サイズ（基準のpx） */
export const FONT_SIZES = {
  small: { label: '小', px: 12 },
  medium: { label: '標準', px: 14 },
  large: { label: '大', px: 16 },
  xlarge: { label: '特大', px: 18 },
  xxlarge: { label: '最大', px: 20 },
} as const;
export type FontSize = keyof typeof FONT_SIZES;
export const isFontSize = (value: unknown): value is FontSize =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(FONT_SIZES, value);
export interface Settings {
  validatorEndpoint: string;
  validatorMode: 'dom' | 'source' | 'both';
  confirmBeforeSend: boolean;
  sanitization: SanitizeOptions;
  /** 検査結果から除外するルールID */
  ignoredRules: string[];
  /** 除外ルールの表示名（ルールID→タイトル） */
  ignoredRuleLabels: Record<string, string>;
  /** 検査後に英語のメッセージをTranslator APIで自動翻訳する */
  aiTranslate: boolean;
  /** サイドパネルの文字サイズ */
  fontSize: FontSize;
  /** PageSpeed Insights APIのキー（任意） */
  psiApiKey: string;
  /** PageSpeed Insightsで検査する端末 */
  psiStrategy: 'mobile' | 'desktop';
  /** AI確認に使うAI */
  aiProvider: AiProviderId;
  /** AIごとのAPIキー（この端末のブラウザ内にだけ保存） */
  aiApiKeys: Record<CloudProviderId, string>;
  /** AIごとのモデル */
  aiModels: Record<CloudProviderId, string>;
  /** ローカルLLM（OpenAI互換API）のベースURL */
  aiEndpoint: string;
  /** クラウドのAIへ送信する前に確認する */
  aiConfirmBeforeSend: boolean;
  /** Baselineの基準（広く利用可能・新しく利用可能・年月を指定） */
  baselineMode: 'high' | 'low' | 'date';
  /** 基準を年月で指定するときの年月（YYYY-MM） */
  baselineMonth: string;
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
  ignoredRuleLabels: {},
  aiTranslate: true,
  fontSize: 'medium',
  psiApiKey: '',
  psiStrategy: 'mobile',
  aiProvider: 'nano',
  aiApiKeys: { claude: '', gemini: '', openai: '', local: '' },
  aiModels: {
    claude: PROVIDERS.claude.defaultModel,
    gemini: PROVIDERS.gemini.defaultModel,
    openai: PROVIDERS.openai.defaultModel,
    local: '',
  },
  aiEndpoint: DEFAULT_LOCAL_ENDPOINT,
  aiConfirmBeforeSend: true,
  baselineMode: 'high',
  baselineMonth: '',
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
    ignoredRules: Array.isArray(partial.ignoredRules)
      ? partial.ignoredRules.filter((id): id is string => typeof id === 'string')
      : [],
    ignoredRuleLabels: { ...partial.ignoredRuleLabels },
    fontSize: isFontSize(partial.fontSize) ? partial.fontSize : DEFAULT_SETTINGS.fontSize,
    psiApiKey: typeof partial.psiApiKey === 'string' ? partial.psiApiKey : '',
    psiStrategy: partial.psiStrategy === 'desktop' ? 'desktop' : 'mobile',
    baselineMode:
      partial.baselineMode === 'low' || partial.baselineMode === 'date'
        ? partial.baselineMode
        : 'high',
    baselineMonth:
      typeof partial.baselineMonth === 'string' && /^\d{4}-\d{2}$/.test(partial.baselineMonth)
        ? partial.baselineMonth
        : '',
    aiProvider: isProvider(partial.aiProvider) ? partial.aiProvider : 'nano',
    aiApiKeys: stringMap(partial.aiApiKeys, DEFAULT_SETTINGS.aiApiKeys),
    aiModels: stringMap(partial.aiModels, DEFAULT_SETTINGS.aiModels),
    aiEndpoint:
      typeof partial.aiEndpoint === 'string' ? partial.aiEndpoint : DEFAULT_LOCAL_ENDPOINT,
    aiConfirmBeforeSend: partial.aiConfirmBeforeSend !== false,
  };
}
export const saveSettings = (settings: Settings) => chrome.storage.local.set({ settings });

/** 除外ルールに追加した設定を返します（元の設定は変更しません）。 */
export function addIgnoredRule(settings: Settings, ruleId: string, label = ''): Settings {
  const id = ruleId.trim();
  if (!id || settings.ignoredRules.includes(id)) return settings;
  return {
    ...settings,
    ignoredRules: [...settings.ignoredRules, id],
    ignoredRuleLabels: label
      ? { ...settings.ignoredRuleLabels, [id]: label }
      : settings.ignoredRuleLabels,
  };
}

export function removeIgnoredRule(settings: Settings, ruleId: string): Settings {
  const ignoredRuleLabels = { ...settings.ignoredRuleLabels };
  delete ignoredRuleLabels[ruleId];
  return {
    ...settings,
    ignoredRules: settings.ignoredRules.filter((id) => id !== ruleId),
    ignoredRuleLabels,
  };
}

/** 除外ルールに該当する指摘を取り除きます。 */
export function withoutIgnored<T extends { ruleId: string }>(
  results: T[],
  ignored: readonly string[],
): T[] {
  if (!ignored.length) return results;
  const set = new Set(ignored);
  return results.filter((result) => !set.has(result.ruleId));
}

/** 設定から、使用するAIの設定を取り出します。 */
export function aiConfigOf(settings: Settings): AiConfig {
  const provider = settings.aiProvider;
  if (provider === 'nano')
    return { provider, apiKey: '', model: '', endpoint: '', confirm: settings.aiConfirmBeforeSend };
  return {
    provider,
    apiKey: settings.aiApiKeys[provider],
    model: settings.aiModels[provider],
    endpoint: settings.aiEndpoint,
    confirm: settings.aiConfirmBeforeSend,
  };
}
