/**
 * W3C Nu HTML Checkerのよくあるメッセージに付ける日本語の補足。
 * 上から順に照合し、最初に一致したものを使います（個別の内容を先、一般的な内容を後に並べます）。
 */
const translations: [RegExp, string][] = [
  [/not allowed as child of element “?ul/i, 'ulの直下には、原則としてli要素を配置してください。'],
  [/element “?img.+alt/i, 'img要素には目的に合うalt属性を指定してください。'],
  [/duplicate id/i, 'id属性はページ内で一意にしてください。'],
  [/first occurrence of id/i, '重複しているidが最初に使われている場所です。'],
  [/duplicate attribute/i, '同じ属性が1つの要素に重複して書かれています。'],
  [/stray doctype/i, 'DOCTYPE宣言が文書の途中にあります。文書の先頭に1回だけ記述してください。'],
  [/without seeing a doctype/i, '文書の先頭に<!DOCTYPE html>を記述してください。'],
  [/stray end tag/i, '対応する開始タグがない、または入れ子が正しくない終了タグです。'],
  [
    /seen, but there were open elements/i,
    '閉じられていない要素があります。終了タグの位置を確認してください。',
  ],
  [/unclosed element/i, '閉じタグが不足している要素があります。'],
  [
    /self-closing syntax .* non-void/i,
    '空要素ではない要素に「/>」が使われています。終了タグを記述してください。',
  ],
  [/trailing slash on void elements/i, 'HTMLでは空要素の末尾スラッシュは不要です。'],
  [
    /when expecting an attribute|probable cause: missing “?>/i,
    'タグの記述が崩れています。「>」の閉じ忘れや属性の書き方を確認してください。',
  ],
  [
    /did not start a character reference/i,
    'URLや本文の「&」は「&amp;」と書いてください（文字参照の開始と解釈されます）。',
  ],
  [
    /character reference was not terminated by a semicolon/i,
    '文字参照（&amp; など）の末尾にセミコロン「;」がありません。',
  ],
  [
    /is unnecessary for javascript resources/i,
    'JavaScriptを読み込むscript要素ではtype属性は不要です。',
  ],
  [/type” attribute for the “?style/i, 'style要素のtype属性は不要です。'],
  [/role is unnecessary for element/i, '要素が元から持つロールと同じため、role属性は不要です。'],
  [
    /possible misuse of “?aria-label/i,
    'aria-labelは、この要素では読み上げに使われない可能性があります。見える文字やほかの方法で名前を付けてください。',
  ],
  [
    /attribute “?aria-[a-z]+”? (is )?not allowed|aria-[a-z]+”? must not be used/i,
    'このARIA属性は、この要素・ロールでは使用できません。',
  ],
  [
    /“?for”? attribute of the “?label/i,
    'label要素のfor属性には、表示されているフォーム部品のidを指定してください。',
  ],
  [
    /must not appear as a descendant of/i,
    'この要素は、指定された要素の中（子孫）に置けません。入れ子の関係を見直してください。',
  ],
  [/is obsolete/i, '廃止された要素・属性です。CSSなど現在の仕様の方法に置き換えてください。'],
  [
    /is missing one or more of the following attributes|is missing required attribute/i,
    '必須の属性が不足しています。',
  ],
  [/attribute “?[^”]+”? not allowed on element/i, 'この要素では使用できない属性があります。'],
  [/bad value .+ for attribute/i, '属性値がHTML仕様で許可されている形式ではありません。'],
  [
    /text not allowed in element/i,
    'この要素の直下に文字は置けません。適切な子要素で囲んでください。',
  ],
  [/element “?[^”]+”? not allowed as child/i, '親子関係がHTML仕様に合っていません。'],
  [/element “?[^”]+”? is missing a required instance/i, '必須となる子要素が不足しています。'],
  [
    /no “?p”? element in scope/i,
    '開始タグと終了タグの対応、または要素の入れ子を確認してください。',
  ],
  [
    /section lacks heading/i,
    'section要素に見出しがありません。h2〜h6などの見出しを含めてください。',
  ],
  [/article lacks heading/i, 'article要素に見出しがありません。内容を表す見出しを含めてください。'],
  [
    /consider using the “?h1”? element as a top-level heading only/i,
    'h1はページの最上位の見出しにだけ使うことを検討してください。',
  ],
  [/consider adding a “?lang/i, '文書の言語をhtml要素のlang属性で指定してください。'],
  [
    /appears to be written in .+ but the “?html”? start tag/i,
    'html要素のlang属性が、本文の言語と合っていない可能性があります。',
  ],
  [/empty heading/i, '空の見出しは削除するか、内容を表すテキストを設定してください。'],
];
export const translateValidatorMessage = (message: string) =>
  translations.find(([pattern]) => pattern.test(message))?.[1];
