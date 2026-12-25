import { mkdirSync } from 'node:fs';
import { type Account } from '../../core/profile/cloud.js';
import { digestOf, installationsOf } from '../../core/profile/installations.js';
import { readMachine, type MachineFile } from '../../core/profile/machine.js';
import { putInstallations } from '../../core/profile/register.js';
import { reportPath } from '../../core/paths.js';
import { type HostRow } from '../../lib/daemon/daemon-contract.js';
import { hostClient } from '../../lib/daemon/host-client.js';
import { provenPort } from '../../lib/daemon/daemon-probe.js';
import { getConfigDir } from '../../lib/fs/config.js';
import { isRecord, readJson, writeJsonAtomic } from '../../lib/fs/json-file.js';
import { messageOf } from '../../lib/json-output.js';
import { signedInAccount } from './account.js';

export interface LastReport {
  at: string;
  count: number;
  digest: string;
}

export interface ReportDeps {
  account: () => Promise<Account | null>;
  machine: () => MachineFile | null;
  // The daemon's rows; null when no daemon runs (this never starts one).
  rows: () => Promise<HostRow[] | null>;
  last: () => LastReport | null;
  save: (report: LastReport) => void;
  now: () => number;
}

// The platform calls a machine offline after 24 h without a report: a status run renews it at 12 h.
const STALE_MS = 12 * 60 * 60 * 1000;
const LIMIT_MS = 4_000;

const isLast = (value: unknown): value is LastReport =>
  isRecord(value) &&
  typeof value['at'] === 'string' &&
  typeof value['count'] === 'number' &&
  typeof value['digest'] === 'string';

export const lastReport = (): LastReport | null => readJson(reportPath(), isLast);

export const defaultReportDeps: ReportDeps = {
  account: () => signedInAccount(),
  machine: readMachine,
  rows: async () => {
    const port = await provenPort();
    return port === null ? null : hostClient(port).list();
  },
  last: lastReport,
  save: (report) => {
    mkdirSync(getConfigDir(), { recursive: true, mode: 0o700 });
    writeJsonAtomic(reportPath(), report);
  },
  now: Date.now,
};

const debug = (text: string): void => {
  if (process.env['AGENTAGE_DEBUG'] === '1') console.error(`report: ${text}`);
};

const sendOnce = async (
  when: 'always' | 'changed',
  deps: ReportDeps,
  deadline: number
): Promise<boolean> => {
  const machine = deps.machine();
  if (machine === null || machine.accountId === null)
    return (debug('machine not connected'), false);
  const account = await deps.account();
  if (account === null) return (debug('signed out'), false);
  const signedAs = await account.id();
  if (signedAs !== null && signedAs !== machine.accountId) return (debug('other account'), false);
  const rows = await deps.rows();
  if (rows === null) return (debug('no daemon'), false);
  const list = installationsOf(rows);
  const digest = digestOf(list);
  const last = deps.last();
  const fresh = last !== null && deps.now() - Date.parse(last.at) < STALE_MS;
  if (when === 'changed' && fresh && last.digest === digest) return false;
  // The cap cannot cancel work: a late start stops here and a started call gets only what is left.
  const left = deadline - Date.now();
  if (left <= 0) return (debug('too late'), false);
  if (!(await putInstallations(account.machines, machine.id, list, left))) return false;
  deps.save({ at: new Date(deps.now()).toISOString(), count: list.length, digest });
  return true;
};

// Tells the platform what this machine runs: one try, never throws, never prints (but a debug line).
export const reportInstallations = async (
  when: 'always' | 'changed' = 'always',
  deps: ReportDeps = defaultReportDeps
): Promise<boolean> => {
  const deadline = Date.now() + LIMIT_MS;
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), LIMIT_MS);
  });
  try {
    return await Promise.race([sendOnce(when, deps, deadline), limit]);
  } catch (err) {
    debug(messageOf(err));
    return false;
  } finally {
    clearTimeout(timer);
  }
};

// A command that may change what the machine runs: the report follows it, and never fails it.
export const reporting =
  <A, R>(
    run: (opts: A) => Promise<R>,
    changes: (opts: A) => boolean = () => true,
    report: typeof reportInstallations = reportInstallations
  ) =>
  async (opts: A): Promise<R> => {
    try {
      return await run(opts);
    } finally {
      if (changes(opts)) await report('always');
    }
  };
