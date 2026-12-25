import { vi } from 'vitest';
import { cliInstaller } from '../commands/daemon/installer.js';
import { CliError, DaemonError } from '../lib/json-output.js';
import { type HostRow } from '../lib/daemon/daemon-contract.js';
import { type HostClient } from '../lib/daemon/host-client.js';

// The kit 0.14 409: the details name the installed entry (no source for a market one).
const conflict = ({ id, version, source }: HostRow): DaemonError =>
  new DaemonError('CONFLICT', `${id} is installed`, 409, {
    id,
    version,
    ...(source !== 'market' && { source }),
  });

const OFFLINE = new CliError('market_unreachable', 'cannot reach the market: offline');

// No network: npm fails and the market is down, so every install must come from disk.
export const offlineInstaller = () =>
  cliInstaller({
    npm: async () => Promise.reject(new Error('npm offline')),
    manifest: async () => Promise.reject(new Error('npm offline')),
    market: () => ({ latest: async () => null, down: () => OFFLINE }),
  });

// A daemon in memory for the lifecycle commands: the rows it holds and what was asked of it.
export const fakeHost = (rows: HostRow[] = []) => {
  const row = (id: string): HostRow => {
    const found = rows.find((r) => r.id === id);
    if (!found) throw new DaemonError('NOT_FOUND', `${id} is not installed`);
    return found;
  };
  const host: HostClient = {
    list: vi.fn(async () => rows.map((r) => ({ ...r }))),
    add: vi.fn(async (body) => {
      const id = 'id' in body ? body.id : 'demo';
      const has = rows.find((r) => r.id === id);
      if (has) throw conflict(has);
      const added: HostRow = {
        id,
        version: '0.7.0',
        source: 'market',
        state: 'running',
        enabled: true,
      };
      if ('source' in body) Object.assign(added, { version: '0.1.0', source: body.source });
      if ('version' in body && body.version) added.version = body.version;
      rows.push(added);
      return added;
    }),
    change: vi.fn(async (id, patch) => {
      const r = row(id);
      if (patch.version) r.version = patch.version;
      if (patch.enabled !== undefined) r.state = patch.enabled ? 'running' : 'disabled';
      return r;
    }),
    remove: vi.fn(async (id) => {
      row(id);
      rows.splice(
        rows.findIndex((r) => r.id === id),
        1
      );
      return { id };
    }),
    reload: vi.fn(async (id) => {
      const r = row(id);
      return { id, version: r.version, state: r.state, pid: 1000, reloaded: true };
    }),
    values: vi.fn(async () => []),
    patchValues: vi.fn(async (patch) => ({
      changed: [...Object.keys(patch.settings ?? {}), ...Object.keys(patch.secrets ?? {})],
      restarted: [],
    })),
  };
  return { host, rows, deps: { host: async () => host } };
};

export const marketRow = (id: string, version: string): HostRow => ({
  id,
  version,
  source: 'market',
  state: 'running',
  enabled: true,
});
