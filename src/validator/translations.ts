const translations: [RegExp, string][] = [
  [/not allowed as child of element “?ul/i, 'ulの直下には、原則としてli要素を配置してください。'],
  [/element “?img.+alt/i, 'img要素には目的に合うalt属性を指定してください。'],
  [/duplicate id/i, 'id属性はページ内で一意にしてください。'],
  [/stray end tag/i, '対応する開始タグがない、または入れ子が正しくない終了タグです。'],
  [/unclosed element/i, '閉じタグが不足している要素があります。'],
  [/attribute “?[^”]+”? not allowed on element/i, 'この要素では使用できない属性があります。'],
  [/bad value .+ for attribute/i, '属性値がHTML仕様で許可されている形式ではありません。'],
  [/element “?[^”]+”? not allowed as child/i, '親子関係がHTML仕様に合っていません。'],
  [/element “?[^”]+”? is missing a required instance/i, '必須となる子要素が不足しています。'],
  [
    /no “?p”? element in scope/i,
    '開始タグと終了タグの対応、または要素の入れ子を確認してください。',
  ],
  [/consider adding a “?lang/i, '文書の言語をhtml要素のlang属性で指定してください。'],
  [/empty heading/i, '空の見出しは削除するか、内容を表すテキストを設定してください。'],
  [/trailing slash on void elements/i, 'HTMLでは空要素の末尾スラッシュは不要です。'],
];
export const translateValidatorMessage = (message: string) =>
  translations.find(([pattern]) => pattern.test(message))?.[1];
