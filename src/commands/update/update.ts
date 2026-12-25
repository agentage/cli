import { join } from 'node:path';
import chalk from 'chalk';
import { type Command } from 'commander';
import { getConfigDir } from '../../lib/fs/config.js';
import { acquireFileLock, releaseFileLock, type LockOptions } from '../../lib/fs/file-lock.js';
import { requireNpm10, runNpm } from '../../lib/npm/npm-cli.js';
import { restartIfRunning } from '../../lib/daemon/daemon-client.js';
import { addJson, messageOf } from '../../lib/json-output.js';
import { checkForUpdate, INSTALL_HINT, type UpdateInfo } from '../../lib/update/update-check.js';
import { VERSION } from '../../utils/version.js';
import { runExtensionStep, stepFailed, type ExtensionStepDeps } from './update-extensions.js';

const INSTALL_TIMEOUT_MS = 5 * 60_000;
const NPM_TAIL_LINES = 10;
// An install takes minutes, so the crashed-holder ages scale up from the config-write defaults.
const UPDATE_LOCK: LockOptions = { ttlMs: 10 * 60_000, hardStaleMs: 30 * 60_000 };

const updateLockTarget = (): string => join(getConfigDir(), 'update');

const tail = (text: string): string => text.trimEnd().split('\n').slice(-NPM_TAIL_LINES).join('\n');

export const installLatest = async (
  run: typeof runNpm = runNpm,
  check: typeof requireNpm10 = requireNpm10
): Promise<void> => {
  await check(run);
  const res = await run(['install', '-g', '@agentage/cli@latest'], {
    timeoutMs: INSTALL_TIMEOUT_MS,
  });
  if (res.code !== 0)
    throw new Error(`npm install failed (exit ${res.code}):\n${tail(res.stderr || res.stdout)}`);
};

export interface UpdateDeps {
  check: (installed: string) => Promise<UpdateInfo>;
  install: () => Promise<void>;
  acquireLock: () => boolean;
  releaseLock: () => void;
  restartDaemon: () => Promise<unknown>;
  log: (msg: string) => void;
  extensions: ExtensionStepDeps;
}

export const cliStepDeps: Omit<UpdateDeps, 'extensions'> = {
  check: checkForUpdate,
  install: () => installLatest(),
  acquireLock: () => acquireFileLock(updateLockTarget(), Date.now(), UPDATE_LOCK),
  releaseLock: () => releaseFileLock(updateLockTarget()),
  restartDaemon: () => restartIfRunning(),
  log: (msg) => console.log(msg),
};

export interface UpdateOptions {
  check?: boolean;
  json?: boolean;
  // false with --no-extensions.
  extensions?: boolean;
}

export interface CliResult {
  installed: string;
  status: UpdateInfo['status']['kind'];
  latest: string | null;
  updated: boolean;
}

export interface UpdateResult extends CliResult {
  // The data of `extension update`; null when that step did not run.
  extensions: unknown;
}

const describe = (info: UpdateInfo): string => {
  const s = info.status;
  switch (s.kind) {
    case 'current':
      return chalk.green(`Already on the latest version (${VERSION}).`);
    case 'update-available':
      return chalk.yellow(`Update available: ${VERSION} -> ${s.latest}.`);
    case 'unsupported':
      return chalk.red(
        `Unsupported version ${VERSION} - update required (latest ${s.latest ?? '?'}).`
      );
    case 'unknown':
      return chalk.yellow(`Couldn't reach the registry - try again later. ${INSTALL_HINT}`);
  }
};

const install = async (deps: UpdateDeps): Promise<void> => {
  deps.log('Installing the latest @agentage/cli...');
  await deps.install();
  deps.log(chalk.green('Updated. Run `agentage status` to confirm.'));
  // The running daemon still holds the old code; a failed restart leaves the next command to it.
  await deps
    .restartDaemon()
    .catch((err: unknown) => deps.log(`daemon not restarted: ${messageOf(err)}`));
};

// `locked`: another update holds the lock, so this run does nothing more.
interface CliStep {
  result: CliResult;
  locked?: boolean;
}

// --check never installs; otherwise install only when behind, under a single-writer lock.
const runCliStep = async (opts: UpdateOptions, deps: UpdateDeps): Promise<CliStep> => {
  const info = await deps.check(VERSION);
  deps.log(describe(info));
  const { status } = info;
  const result = {
    installed: VERSION,
    status: status.kind,
    latest: 'latest' in status ? (status.latest ?? null) : null,
    updated: false,
  };
  const behind = status.kind === 'update-available' || status.kind === 'unsupported';
  if (opts.check || !behind) return { result };
  if (!deps.acquireLock()) {
    deps.log(chalk.yellow('Another update is already in progress; skipping.'));
    return { result, locked: true };
  }
  try {
    await install(deps);
    return { result: { ...result, updated: true } };
  } finally {
    deps.releaseLock();
  }
};

export const runUpdate = async (opts: UpdateOptions, deps: UpdateDeps): Promise<UpdateResult> => {
  const { result, locked } = await runCliStep(opts, deps);
  if (opts.extensions === false || locked) return { ...result, extensions: null };
  const extensions = await runExtensionStep(opts, result.updated, deps.extensions).catch(
    (err: unknown) => {
      throw stepFailed(err, result);
    }
  );
  return { ...result, extensions };
};

export const registerUpdate = (
  program: Command,
  action: (opts: UpdateOptions) => Promise<void>
): void => {
  addJson(
    program
      .command('update')
      .description('Update @agentage/cli and each market extension to the latest version')
      .option('--check', 'only report what would change')
      .option('--no-extensions', 'update only the cli')
  ).action(action);
};
