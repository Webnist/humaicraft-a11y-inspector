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
  label: string;
  characters: number;
  removed: number;
}
