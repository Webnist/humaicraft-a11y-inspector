/** AI判定のためにページから収集するデータ（content script → Side Panel）。 */
export interface ImageCandidate {
  selector: string;
  html: string;
  src: string;
  alt: string;
  role: 'link' | 'button' | 'figure' | 'image';
  context: string;
  width: number;
  height: number;
}

export interface LinkCandidate {
  selector: string;
  html: string;
  name: string;
  href: string;
  context: string;
}

export interface HeadingCandidate {
  selector: string;
  html: string;
  level: number;
  text: string;
  following: string;
}

export interface LanguageBlock {
  selector: string;
  html: string;
  text: string;
  lang: string;
}

export interface LanguageCollection {
  pageLang: string;
  pageSample: string;
  blocks: LanguageBlock[];
}

/** スクリーンリーダーの読み上げを模した1行（DOM順）。 */
export interface ReadingItem {
  selector: string;
  html: string;
  /** heading / link / button / image / control / list / table / landmark / text など */
  kind: string;
  /** 読み上げ文（例: 「見出しレベル2 お知らせ」） */
  speech: string;
  /** 名前がないなど、読み上げで内容が伝わらない */
  unnamed?: boolean;
  /** ページ上の位置（スクロール位置を含むCSS px）。非表示の場合は0。 */
  top: number;
  left: number;
  width: number;
  height: number;
  /** position: fixed / stickyの中にあり、位置がスクロールで変わる */
  pinned?: boolean;
}

/** エラーメッセージの候補（手動確認「エラーメッセージが具体的」のAI下書き用）。 */
export interface ErrorMessageCandidate {
  selector: string;
  html: string;
  text: string;
  /** 関連付けられた入力欄のラベル */
  field: string;
}
