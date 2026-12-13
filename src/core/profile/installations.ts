import { createHash } from 'node:crypto';
import { type HostRow } from '../../lib/daemon/host-client.js';

export interface MachineInstallation {
  id: string;
  version: string;
  mode: 'release' | 'dev';
  state: 'running' | 'stopped' | 'failed';
}

// The platform's limits: 256 entries, each id once, a version of 1 to 64 characters.
const MAX = 256;
const VERSION_MAX = 64;

type Row = Pick<HostRow, 'id' | 'version' | 'source' | 'state'>;

// A daemon starting a child is on its way up; any other state that is not failed is not running.
const stateOf = (state: string): MachineInstallation['state'] => {
  if (state === 'running' || state === 'starting') return 'running';
  return state === 'failed' ? 'failed' : 'stopped';
};

// Only id, version, mode and state leave the machine: a folder row (a working copy) is `dev`.
export const installationsOf = (rows: readonly Row[]): MachineInstallation[] => {
  const seen = new Set<string>();
  const list: MachineInstallation[] = [];
  for (const row of rows) {
    if (!row.id || !row.version || seen.has(row.id)) continue;
    seen.add(row.id);
    list.push({
      id: row.id,
      version: row.version.slice(0, VERSION_MAX),
      mode: row.source === 'market' ? 'release' : 'dev',
      state: stateOf(row.state),
    });
  }
  return list.sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, MAX);
};

export const digestOf = (list: readonly MachineInstallation[]): string =>
  createHash('sha256').update(JSON.stringify(list)).digest('hex').slice(0, 16);
