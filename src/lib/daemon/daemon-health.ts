import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { getConfigDir } from '../fs/config.js';
import {
  FAILED,
  STARTING,
  type Health,
  type HealthEntry,
  type PendingChange,
} from './daemon-contract.js';
import { probe } from './daemon-probe.js';

const UNSETTLED: readonly string[] = [STARTING, FAILED];

// The kit keeps a copy only of a file whose rows it refused at boot, not of one that later broke.
const invalidReason = (): string =>
  existsSync(join(getConfigDir(), 'installation.json.bad'))
    ? 'installation.json is invalid: the daemon kept the bad file as installation.json.bad'
    : 'installation.json is invalid';

// Why the daemon says degraded: every cause the kit counts, in words; empty when ok.
export const degradedReasons = (health: Health): string[] => {
  if (health.status === 'ok') return [];
  const reasons = health.extensions
    .filter((ext) => UNSETTLED.includes(ext.state))
    .map((ext) => `${ext.id} is ${ext.state}${ext.error ? `: ${ext.error}` : ''}`);
  if (health.unsynced?.length)
    reasons.push(`a change of ${health.unsynced.join(', ')} was not undone: its files disagree`);
  if (health.installation === 'unreadable')
    reasons.push(`installation.json cannot be read (${health.installationError ?? 'no reason'})`);
  if (health.installation === 'invalid') reasons.push(invalidReason());
  if (health.seal === 'off') reasons.push(health.sealError ?? 'seal off');
  if (reasons.length === 0) reasons.push('the daemon gave no reason');
  return reasons;
};

const pendingLine = ({ op, id, source, since, timedOut }: PendingChange): string => {
  const late = timedOut ? ', the daemon stopped waiting; it still runs' : '';
  return `  pending ${op} ${id ?? source ?? ''} since ${since}${late}`;
};

// parts, seal and restarts when the daemon reports them (kit 0.15).
const entryLine = ({ id, version, state, parts, seal, restarts }: HealthEntry): string => {
  const more = [
    // A starting market entry has no parts yet (kit: `parts: []` until its folder is known).
    parts?.length && `parts ${parts.join(', ')}`,
    seal && `seal ${seal}`,
    restarts !== undefined && `restarts ${restarts}`,
  ].filter(Boolean);
  return `  ${id} ${version} ${state}${more.length ? `; ${more.join('; ')}` : ''}`;
};

// An entry with seal off carries the daemon's reason in --json too.
export const withSealError = (health: Health): Health => ({
  ...health,
  extensions: health.extensions.map((ext) =>
    ext.seal === 'off' && health.sealError ? { ...ext, sealError: health.sealError } : ext
  ),
});

// C2: the one line install prints when the daemon runs its children with no seal.
export const sealOffLine = async (port: number, look = probe): Promise<string | null> => {
  const found = await look(port);
  if (found.kind !== 'ours') return null;
  const { seal, sealError } = found.health;
  return seal === 'off' ? (sealError ?? 'seal off') : null;
};

// The lines under the first one of `daemon status`.
export const healthLines = (health: Health, reasons: string[]): string[] => [
  ...health.extensions.map(entryLine),
  ...(health.pending ?? []).map(pendingLine),
  ...reasons.map((reason) => `  degraded: ${reason}`),
];
