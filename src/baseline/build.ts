/**
 * web-features（Baselineのデータ）から、CSSの機能だけを取り出して軽くします。
 * ビルド時（vite.config.ts）に実行し、拡張機能には結果だけを含めます。
 */

/** Baselineの状態（0: 限定的、1: 新しく利用可能、2: 広く利用可能） */
export type BaselineLevel = 0 | 1 | 2;

export interface CssBaselineData {
  /** 機能のIDと名前（keysから番号で参照します） */
  features: [id: string, name: string][];
  /** BCDのキー（例: css.properties.aspect-ratio）ごとの状態と、新しく・広く利用可能になった日付 */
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

export function buildCssBaseline(data: { features: Record<string, unknown> }): CssBaselineData {
  const features: CssBaselineData['features'] = [];
  const keys: CssBaselineData['keys'] = {};
  for (const [id, value] of Object.entries(data.features)) {
    const feature = value as FeatureLike;
    if (feature.kind !== 'feature' || !feature.status) continue;
    const cssKeys = (feature.compat_features ?? []).filter((key) => key.startsWith('css.'));
    if (!cssKeys.length) continue;
    const index = features.push([id, feature.name ?? id]) - 1;
    for (const key of cssKeys) {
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
