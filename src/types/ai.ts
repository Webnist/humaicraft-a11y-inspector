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
