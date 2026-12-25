import { type HostSummary } from './daemon-contract.js';

// One row of GET /host/values: an owner (an extension id or `shared`) and its keys.
export interface SettingRow {
  key: string;
  type: string;
  enum?: unknown[];
  value: unknown;
  source: 'default' | 'set';
  share?: string;
  declaredBy?: string[];
  conflict?: string;
}

export interface SecretRow {
  key: string;
  set: boolean;
  share?: string;
  declaredBy?: string[];
}

export interface ValueRow {
  owner: string;
  settings: SettingRow[];
  secrets: SecretRow[];
}

// Qualified keys, `<owner>.<key>`; null unsets the stored value.
export interface ValuesPatch {
  settings?: Record<string, unknown>;
  secrets?: Record<string, string | null>;
}

export interface ValuesDone {
  changed: string[];
  restarted: HostSummary[];
}
