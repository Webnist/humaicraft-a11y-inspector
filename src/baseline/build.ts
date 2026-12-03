/**
 * web-features（Baselineのデータ）から、HTMLとCSSの機能だけを取り出して軽くします。
 * ビルド時（vite.config.ts）に実行し、拡張機能には結果だけを含めます。
 */

/** Baselineの状態（0: 限定的、1: 新しく利用可能、2: 広く利用可能） */
export type BaselineLevel = 0 | 1 | 2;

export interface BaselineData {
  /** 機能のIDと名前（keysから番号で参照します） */
  features: [id: string, name: string][];
  /** BCDのキー（例: css.properties.aspect-ratio、html.elements.dialog）ごとの状態と、新しく・広く利用可能になった日付 */
  keys: Record<string, [feature: number, level: BaselineLevel, low: string, high: string]>;
}

interface StatusLike {
  baseline?: boolean | 'high' | 'low';
  baseline_low_date?: string;
  baseline_high_date?: string;
  by_compat_key?: Record<string, StatusLike>;
}
interface FeatureLike {
  kind?: string;
  name?: string;
  status?: StatusLike;
  compat_features?: string[];
}

const levelOf = (baseline: StatusLike['baseline']): BaselineLevel =>
  baseline === 'high' ? 2 : baseline === 'low' ? 1 : 0;

/** 取り出すBCDのキーの接頭辞 */
const PREFIXES = ['css.', 'html.'];

export function buildBaseline(data: { features: Record<string, unknown> }): BaselineData {
  const features: BaselineData['features'] = [];
  const keys: BaselineData['keys'] = {};
  for (const [id, value] of Object.entries(data.features)) {
    const feature = value as FeatureLike;
    if (feature.kind !== 'feature' || !feature.status) continue;
    const ownKeys = (feature.compat_features ?? []).filter((key) =>
      PREFIXES.some((prefix) => key.startsWith(prefix)),
    );
    if (!ownKeys.length) continue;
    const index = features.push([id, feature.name ?? id]) - 1;
    for (const key of ownKeys) {
      // キーごとの状態があればそれを使います（機能全体より細かい状態です）。
      const status = feature.status.by_compat_key?.[key] ?? feature.status;
      keys[key] = [
        index,
        levelOf(status.baseline),
        status.baseline_low_date ?? '',
        status.baseline_high_date ?? '',
      ];
    }
  }
  return { features, keys };
}
