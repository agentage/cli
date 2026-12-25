import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { childEnv } from '../../lib/child-env.js';
import { CLI_ENTRY } from '../../lib/daemon/daemon-client.js';
import { isRecord } from '../../lib/fs/json-file.js';
import { CliError, codeOf, DaemonError, messageOf } from '../../lib/json-output.js';

export interface ChildRun {
  data: unknown;
}

export interface ExtensionStepDeps {
  // Read from installation.json, so a machine with no market extension starts no daemon.
  present: () => boolean;
  inProcess: (opts: { check?: boolean }) => Promise<unknown>;
  // `extension update` of the installed files; null when it cannot start.
  child: (opts: { json?: boolean }) => Promise<ChildRun | null>;
  daemonOff: () => boolean;
  // The installations report; 'changed' sends nothing when this list was just sent.
  report: (when: 'always' | 'changed') => Promise<unknown>;
  log: (msg: string) => void;
}

// The cli step's result goes with the error, so a failed step never hides a cli update.
export const stepFailed = (err: unknown, cli: object): DaemonError => {
  const details = err instanceof CliError || err instanceof DaemonError ? err.details : {};
  const message = `extensions not updated: ${messageOf(err)}`;
  return new DaemonError(codeOf(err), message, 0, { ...details, cli });
};

const envelopeOf = (out: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(out.trim().split('\n').at(-1) ?? '');
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
};

const childError = (out: string, exit: string): DaemonError => {
  const error = envelopeOf(out)['error'];
  const { code, message, details } = isRecord(error) ? error : ({} as Record<string, unknown>);
  return new DaemonError(
    typeof code === 'string' ? code : 'extension_failed',
    typeof message === 'string' ? message : `agentage extension update ended with ${exit}`,
    0,
    isRecord(details) ? details : {}
  );
};

const resultOf = (json: boolean, out: string, exit: string): ChildRun => {
  const envelope = envelopeOf(out);
  if (exit === '0' && (!json || envelope['success'] === true)) return { data: envelope['data'] };
  throw childError(out, exit);
};

const spawnUpdate = (entry: string, json: boolean): ChildProcess =>
  spawn(process.execPath, [entry, 'extension', 'update', ...(json ? ['--json'] : [])], {
    env: childEnv(),
    stdio: json ? ['inherit', 'pipe', 'inherit'] : 'inherit',
  });

// With --json its stdout is read, never shown: this run prints the one envelope.
export const runUpdateChild = (
  opts: { json?: boolean },
  entry: string = CLI_ENTRY
): Promise<ChildRun | null> =>
  new Promise((resolve, reject) => {
    if (!existsSync(entry)) return resolve(null);
    const json = opts.json === true;
    const child = spawnUpdate(entry, json);
    let out = '';
    child.stdout?.setEncoding('utf-8').on('data', (chunk: string) => (out += chunk));
    child.once('error', () => resolve(null));
    child.once('close', (code, signal) => {
      const exit = String(code ?? signal);
      new Promise<ChildRun>((done) => done(resultOf(json, out, exit))).then(resolve, reject);
    });
  });

export interface StepOptions {
  check?: boolean;
  json?: boolean;
}

export interface StepResult {
  // The data of `extension update`; null when that step did not run.
  extensions: unknown;
  skipped?: 'daemon_disabled';
}

// The child reports by itself when it has a stored sign-in; it never has the token.
const runStep = async (opts: StepOptions, installed: boolean, deps: ExtensionStepDeps) => {
  let childRan = false;
  try {
    const ran = installed ? await deps.child({ json: opts.json }) : null;
    childRan = ran !== null;
    if (ran) return ran.data;
    if (installed) deps.log('The new cli did not start; this run updates the extensions.');
    return await deps.inProcess({ check: opts.check });
  } finally {
    if (!opts.check) await deps.report(childRan ? 'changed' : 'always');
  }
};

// `installed`: this run put a new cli on disk, so the extension step runs that code.
export const runExtensionStep = async (
  opts: StepOptions,
  installed: boolean,
  deps: ExtensionStepDeps
): Promise<StepResult> => {
  if (!deps.present()) {
    deps.log('no extensions to update');
    return { extensions: null };
  }
  if (deps.daemonOff()) {
    deps.log('extensions not updated: the daemon is off');
    return { extensions: null, skipped: 'daemon_disabled' };
  }
  return { extensions: await runStep(opts, installed, deps) };
};
