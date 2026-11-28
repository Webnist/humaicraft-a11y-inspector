export type ManualAutomationStatus = 'pass' | 'review' | 'info';

export interface ManualAutomationResult {
  id: string;
  title: string;
  status: ManualAutomationStatus;
  evidence: string;
  selector?: string;
}

export interface FocusRecord {
  selector: string;
  name: string;
  visible: boolean;
  indicator: string;
}
