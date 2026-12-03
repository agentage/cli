/**
 * A daemon of the test's own: a loopback port from its worker's band (never 4243), and a stop
 * that proves the daemon and every process under it are gone, by the pids it started.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { type CliMachine } from '../helpers.js';

const BAND = 400;
let turn = 0;

const bindable = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });

// A band of ports per worker, below the ephemeral range, so no worker and no listen(0) takes it.
export const freePort = async (
  worker = Number(process.env['TEST_PARALLEL_INDEX'] ?? 0)
): Promise<number> => {
  const base = 20_000 + (worker % 30) * BAND;
  for (let tries = 0; tries < BAND; tries++) {
    const port = base + (turn++ % BAND);
    if (await bindable(port)) return port;
  }
  throw new Error(`no free port in ${base}-${base + BAND - 1}`);
};

// The env that lets a machine start its daemon on a port of its own.
export const daemonEnv = async (env: NodeJS.ProcessEnv = {}): Promise<NodeJS.ProcessEnv> => ({
  AGENTAGE_NO_DAEMON: undefined,
  AGENTAGE_DAEMON_PORT: String(await freePort()),
  ...env,
});

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// The pid and every descendant of it, from one process listing.
const treeOf = (pid: number): number[] => {
  const rows = execFileSync('ps', ['-eo', 'pid=,ppid='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number));
  const tree = [pid];
  for (let i = 0; i < tree.length; i++)
    for (const [child, parent] of rows) if (parent === tree[i] && child) tree.push(child);
  return tree;
};

const pidOf = (configDir: string): number | null => {
  const file = join(configDir, 'daemon.json');
  if (!existsSync(file)) return null;
  const pid = (JSON.parse(readFileSync(file, 'utf8')) as { pid?: unknown }).pid;
  return typeof pid === 'number' ? pid : null;
};

// `daemon stop`, then each process it started must be gone; a leak is killed and fails the test.
export const stopDaemon = async (host: CliMachine): Promise<void> => {
  const pid = pidOf(host.configDir);
  if (pid === null || !alive(pid)) return;
  const tree = treeOf(pid);
  await host.exec(['daemon', 'stop'], 30_000);
  const deadline = Date.now() + 10_000;
  while (tree.some(alive) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
  const leaked = tree.filter(alive);
  for (const left of leaked) process.kill(left, 'SIGKILL');
  if (leaked.length > 0) throw new Error(`processes left after daemon stop: ${leaked.join(' ')}`);
};

// Every cleanup runs, also after one throws; then the first error is thrown.
export const cleanupAll = async (cleanups: (() => Promise<void>)[]): Promise<void> => {
  const errors: unknown[] = [];
  for (const cleanup of cleanups) await cleanup().catch((err: unknown) => errors.push(err));
  if (errors.length > 0) throw errors[0];
};
