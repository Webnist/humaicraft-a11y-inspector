export interface ValidatorMessage {
  type: 'error' | 'warning' | 'info';
  message: string;
  explanation?: string;
  firstLine?: number;
  lastLine?: number;
  firstColumn?: number;
  lastColumn?: number;
  extract?: string;
  hiliteStart?: number;
  hiliteLength?: number;
}
export interface ValidatorResponse {
  messages: ValidatorMessage[];
}
export type ValidatorTarget = 'dom' | 'source' | 'css';
export interface ValidatorRun extends ValidatorResponse {
  target: ValidatorTarget;
  /** CSSの検査方法（W3Cの検証サービス、または拡張機能の中での検査） */
  engine?: 'w3c' | 'local';
  label: string;
  characters: number;
  removed: number;
}
