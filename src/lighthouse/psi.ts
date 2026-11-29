export const PSI_ENDPOINT = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';
export const PSI_ORIGIN = 'https://www.googleapis.com/*';
export type PsiStrategy = 'mobile' | 'desktop';
const CATEGORIES = ['PERFORMANCE', 'ACCESSIBILITY', 'BEST_PRACTICES', 'SEO'];

/** PageSpeed Insights APIのリクエストURLを作ります。 */
export function buildPsiUrl(pageUrl: string, strategy: PsiStrategy, apiKey = '') {
  const url = new URL(PSI_ENDPOINT);
  url.searchParams.set('url', pageUrl);
  url.searchParams.set('strategy', strategy);
  url.searchParams.set('locale', 'ja');
  for (const category of CATEGORIES) url.searchParams.append('category', category);
  if (apiKey.trim()) url.searchParams.set('key', apiKey.trim());
  return url.href;
}

const PRIVATE_HOST =
  /^(localhost|.*\.localhost|.*\.local|.*\.test|.*\.internal|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/i;

/**
 * PageSpeed Insightsで検査できないURLなら理由を返します。
 * PSIはGoogleのサーバーからページを読み込むため、ローカル環境や社内のページには届きません。
 */
export function psiUnsupportedReason(pageUrl: string): string | undefined {
  let url: URL;
  try {
    url = new URL(pageUrl);
  } catch {
    return 'ページのURLを取得できません。';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    return 'PageSpeed Insightsで検査できるのはhttp・httpsのページだけです。';
  if (PRIVATE_HOST.test(url.hostname))
    return 'ローカル環境のページはPageSpeed Insightsから読み込めません。DevToolsのLighthouseで検査し、JSONを読み込んでください。';
  return undefined;
}

/** PageSpeed Insights APIを呼び出し、応答のJSONを返します。 */
export async function runPageSpeed(
  pageUrl: string,
  strategy: PsiStrategy,
  apiKey: string,
  signal?: AbortSignal,
): Promise<unknown> {
  const response = await fetch(buildPsiUrl(pageUrl, strategy, apiKey), { signal });
  const body = (await response.json().catch(() => undefined)) as
    { error?: { message?: string } } | undefined;
  if (!response.ok) {
    const detail = body?.error?.message ?? `HTTP ${response.status}`;
    if (response.status === 429)
      throw new Error(
        `PageSpeed Insightsの利用回数の上限に達しました。時間をおくか、設定でAPIキーを指定してください（${detail}）。`,
      );
    throw new Error(`PageSpeed Insightsで検査できませんでした: ${detail}`);
  }
  return body;
}
