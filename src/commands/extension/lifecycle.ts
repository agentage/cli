import { realpathSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { unsafeDevPath } from '../../core/loader/dev-path.js';
import { prunePackages } from '../../core/installer/package-dir.js';
import { installationRows, versionsInUse } from '../../core/loader/installed.js';
import { getConfigDir } from '../../lib/fs/config.js';
import { isRecord, readJson } from '../../lib/fs/json-file.js';
import { type HostClient, type HostSummary } from '../../lib/daemon/host-client.js';
import { installFolder, installId } from './install-once.js';
import { CliError, isJsonRun } from '../../lib/json-output.js';
import { specOf, unscoped, UNSCOPED } from './install-spec.js';
import { installSpec, type RepoInstallDeps } from './install-repo.js';

// Every lifecycle command is a client of the daemon; `host` starts it when none runs.
export interface LifecycleDeps {
  host: () => Promise<HostClient>;
}

// The one seam besides the daemon: a real terminal cannot run inside a test.
export interface ConfirmIo {
  isTTY: boolean;
  prompt: (question: string) => Promise<string>;
}

export interface InstallOptions {
  name: string;
  off?: boolean;
  json?: boolean;
}

export interface RemoveOptions {
  name: string;
  purge?: boolean;
  yes?: boolean;
  force?: boolean;
  json?: boolean;
}

const LOCAL = /^\.{1,2}(?:[/\\]|$)/;

// The real path; a folder another user can write runs code as you, so it is refused.
const folderOf = (input: string): string => {
  let path: string;
  try {
    path = realpathSync(resolve(input));
  } catch {
    throw new CliError('invalid_argument', `${input}: no such folder`);
  }
  const unsafe = unsafeDevPath(path, process.getuid?.());
  if (unsafe) throw new CliError('invalid_argument', unsafe);
  return path;
};

export const summaryOf = ({ id, version, state, error }: HostSummary): HostSummary => ({
  id,
  version,
  state,
  ...(error && { error }),
});

// A failed start is listed (state failed) and the command exits 1 with the reason.
export const report = (done: HostSummary, note = ''): HostSummary => {
  if (done.state === 'failed')
    throw new CliError('extension_failed', `${done.id} failed: ${done.error ?? 'no reason given'}`);
  console.log(`${done.id} ${done.version} ${done.state}${note}`);
  return summaryOf(done);
};

export interface InstallDeps extends LifecycleDeps {
  // The stderr line when npm resolved a bare id (the site has no market, or its market lacks it).
  fromNpm?: (id: string, what: string) => Promise<string | null>;
  // True when the site has a market: an unscoped npm name is then refused.
  hasMarket?: (id: string) => Promise<boolean>;
  // C2: the daemon's reason when it runs children with no seal (below the Node floor).
  sealOff?: () => Promise<string | null>;
  // Repo markets: `<market>/<id>`, and a bare id the site market lacks.
  repo?: RepoInstallDeps;
}

// The install string is checked before the daemon starts: a bad one starts nothing.
export const runInstall = async (opts: InstallOptions, deps: InstallDeps) => {
  const folder = LOCAL.test(opts.name) || isAbsolute(opts.name) ? folderOf(opts.name) : null;
  const spec = folder ? null : await installSpec(opts.name, deps.repo);
  if (spec && opts.name.startsWith(UNSCOPED) && (await deps.hasMarket?.(spec.id)))
    throw unscoped(opts.name);
  const host = await deps.host();
  const { row: done, already } = spec
    ? await installId(host, spec)
    : await installFolder(host, folder ?? '');
  const bare = spec && !spec.version && !already;
  const line = bare && (await deps.fromNpm?.(spec.id, `${spec.id} ${done.version} came`));
  if (line) console.error(line);
  const seal = await deps.sealOff?.().catch(() => null);
  if (seal) console.error(seal);
  if (!opts.off) return report(done, already ? ' (already installed)' : '');
  console.error('install --off is now: agentage extension disable <id>');
  return report(await host.change(done.id, { enabled: false }));
};

export const runEnabled = async (id: string, enabled: boolean, deps: LifecycleDeps) =>
  report(await (await deps.host()).change(specOf(id).id, { enabled }));

const askLine = async (question: string): Promise<string> => {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
};

export const terminalIo = (): ConfirmIo => ({
  isTTY: process.stdin.isTTY === true,
  prompt: askLine,
});

// Only y or yes (any case) says yes.
export const confirmed = async (io: ConfirmIo, question: string): Promise<boolean> =>
  /^y(es)?$/i.test((await io.prompt(question)).trim());

// Asked before anything changes; without a terminal (or with --json) only --yes deletes.
const purgeConfirmed = async (id: string, opts: RemoveOptions, io: ConfirmIo) => {
  const data = join(getConfigDir(), 'data', id);
  if (opts.yes) return true;
  if (!io.isTTY || isJsonRun())
    throw new CliError(
      'confirmation_required',
      `--purge without a terminal needs --yes: agentage extension remove ${id} --purge --yes ` +
        `(it deletes ${data})`
    );
  return confirmed(io, `delete ${data} and everything in it? [y/N] `);
};

const peersOf = (dir: string): string[] => {
  const peers = readJson(join(dir, 'package.json'), isRecord)?.['peerDependencies'];
  return isRecord(peers) ? Object.keys(peers) : [];
};

// Another installed extension (a disabled one too) that peer-depends on it would break.
const checkDependents = (id: string, force: boolean | undefined): void => {
  const rows = installationRows();
  const pkg = rows.find((row) => row.id === id && row.dir !== null);
  const name = pkg?.dir ? readJson(join(pkg.dir, 'package.json'), isRecord)?.['name'] : null;
  if (typeof name !== 'string' || force) return;
  const needing = rows.filter((row) => row.dir !== null && peersOf(row.dir).includes(name));
  if (needing.length === 0) return;
  const names = needing.map((row) => row.id).join(', ');
  throw new CliError(
    'needed_by_dependents',
    `${id} is needed by ${names}; remove them first, or --force`
  );
};

// The daemon answers once the old child is stopped: the folders no row uses can go.
export const pruneUnused = (id: string): string[] => prunePackages(id, versionsInUse(id));

export const runRemove = async (opts: RemoveOptions, deps: LifecycleDeps & { io: ConfirmIo }) => {
  const { id } = specOf(opts.name);
  checkDependents(id, opts.force);
  const purge = opts.purge === true && (await purgeConfirmed(id, opts, deps.io));
  if (opts.purge && !purge) throw new CliError('confirmation_required', 'nothing removed');
  await (await deps.host()).remove(id, purge);
  pruneUnused(id);
  console.log(`removed ${id}${purge ? ', its data deleted' : ''}`);
  return { id, purged: purge };
};
