import type { ErrorMessageCandidate } from '../types/ai';
import type { AuditResult } from '../types/audit';
import { itemFor, itemsSchema, type ClarityResponse } from './clarity';
import { quote } from './results';

/** 手動チェックリストへの判定の下書き。statusが「要確認」の場合は判定を変えずメモだけ入れます。 */
export interface ManualDraft {
  /** チェックリストの項目名（main.tsのmanualItemsと一致させます） */
  item: string;
  status: '合格' | '不合格' | '要確認' | '対象外';
  summary: string;
  details: string[];
  selector?: string;
}

export const MANUAL_ITEMS = {
  link: 'リンクだけを読んでも目的が分かる',
  error: 'エラーメッセージが具体的',
  readingOrder: '読み上げ順が視覚的な順序と一致する',
  color: '色だけで情報を伝えていない',
} as const;

/** メモ欄に入れる文（AIの下書きであることを明記します）。 */
export const draftMemo = (draft: ManualDraft) =>
  `[自動下書き] ${draft.summary}${draft.details.length ? ` 例: ${draft.details.slice(0, 3).join(' / ')}` : ''}`;

export function linkDraft(total: number, unclear: AuditResult[]): ManualDraft {
  if (!total)
    return {
      item: MANUAL_ITEMS.link,
      status: '対象外',
      summary: 'ページにリンクがありません。',
      details: [],
    };
  return {
    item: MANUAL_ITEMS.link,
    status: unclear.length ? '不合格' : '合格',
    summary: unclear.length
      ? `リンク${total}件のうち${unclear.length}件は、目的が分かりにくいとAIが判定しました。`
      : `リンク${total}件はすべて、リンクテキストと周辺の文から目的が分かるとAIが判定しました。`,
    details: unclear.map((result) => result.title.replace(/^.*?: /, '')),
    selector: unclear[0]?.selector,
  };
}

export const ERROR_SCHEMA = itemsSchema(['specific', 'vague']);

export function errorPromptText(batch: ErrorMessageCandidate[]): string {
  return [
    'WCAG 3.3.1（エラーの特定）と3.3.3（エラー修正の提案）の観点で、次の各エラーメッセージが具体的か判定してください。',
    'どの項目の何が誤りで、どう直せばよいかが分かるものはspecificです。「入力エラーがあります」「正しく入力してください」のように、項目や直し方が分からないものはvagueです。',
    'vagueの場合、suggestionに具体的なメッセージの例を書いてください。',
    '',
    ...batch.map(
      (error, i) =>
        `${i + 1}. メッセージ: ${quote(error.text)} / 関連する入力欄: ${error.field ? quote(error.field) : '(不明)'}`,
    ),
  ].join('\n');
}

export function errorDraft(
  candidates: ErrorMessageCandidate[],
  responses: { batch: ErrorMessageCandidate[]; response: ClarityResponse }[],
): ManualDraft {
  if (!candidates.length)
    return {
      item: MANUAL_ITEMS.error,
      status: '要確認',
      summary:
        'エラーメッセージが表示されていません。フォームにわざと誤った値を入れて送信し、エラーが表示された状態でもう一度実行してください。',
      details: [],
    };
  const vague = responses.flatMap(({ batch, response }) =>
    batch.flatMap((error, i) => {
      const item = itemFor(response, i);
      return item?.verdict === 'vague' ? [{ error, item }] : [];
    }),
  );
  return {
    item: MANUAL_ITEMS.error,
    status: vague.length ? '不合格' : '合格',
    summary: vague.length
      ? `エラーメッセージ${candidates.length}件のうち${vague.length}件は、項目や直し方が分かりにくいとAIが判定しました。`
      : `表示中のエラーメッセージ${candidates.length}件は具体的だとAIが判定しました。表示されていない他のエラーも確認してください。`,
    details: vague.map(
      ({ error, item }) => `${quote(error.text)} → ${item.suggestion?.trim() || item.reason}`,
    ),
    selector: vague[0]?.error.selector,
  };
}

export function readingOrderDraft(total: number, jumps: AuditResult[]): ManualDraft {
  return {
    item: MANUAL_ITEMS.readingOrder,
    status: jumps.length ? '不合格' : '要確認',
    summary: jumps.length
      ? `読み上げ順で次の行が画面上では前にある箇所を${jumps.length}件検出しました。`
      : `読み上げ${total}行の順序に、見た目との明らかな食い違いは見つかりませんでした（位置関係からの推定です）。読み上げタブで再生して確認してください。`,
    details: jumps.map((jump) => jump.description.split('。')[0]),
    selector: jumps[0]?.selector,
  };
}

export const COLOR_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['none', 'possible'] },
    findings: { type: 'array', items: { type: 'string' } },
    reason: { type: 'string' },
  },
  required: ['verdict', 'findings', 'reason'],
  additionalProperties: false,
};
export interface ColorResponse {
  verdict: 'none' | 'possible';
  findings: string[];
  reason: string;
}

export const COLOR_PROMPT = [
  'これはWebページの表示中の画面です。WCAG 1.4.1（色の使用）の観点で、色の違いだけで情報を伝えている箇所がないか確認してください。',
  '例: 必須項目やエラーを赤い文字色だけで示している、本文中のリンクが色だけで区別され下線がない、グラフや地図の凡例が色だけ、選択中・在庫状況などの状態を色だけで示している。',
  '文字や記号、下線、アイコンなど色以外の手がかりも併用していれば問題ありません。',
  '該当しそうな箇所があればverdictをpossibleにし、findingsに箇所を日本語で短く書いてください。なければnoneにしてfindingsは空にしてください。',
].join('\n');

export function colorDraft(response: ColorResponse | null, axeHits: number): ManualDraft {
  const findings = [...(response?.findings ?? [])].filter((text) => text.trim());
  if (axeHits)
    findings.unshift(
      `本文中で色だけで区別されているリンク（axe-core: link-in-text-block）${axeHits}件`,
    );
  return {
    item: MANUAL_ITEMS.color,
    // 画面の一部しか見ていないため、問題がなくても合格にはしません。
    status: findings.length ? '不合格' : '要確認',
    summary: findings.length
      ? `色だけで情報を伝えている可能性がある箇所が見つかりました（表示中の画面をAIが確認）。`
      : `表示中の画面では、色だけで情報を伝えている箇所は見つかりませんでした。スクロールした先やホバー時の表示も確認してください。`,
    details: findings,
  };
}
