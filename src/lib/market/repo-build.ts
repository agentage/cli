import { existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { configFlags, lastLines } from '../../core/installer/npm.js';
import { childEnv } from '../child-env.js';
import { isRecord, readJson } from '../fs/json-file.js';
import { resolveNpmCli, runNpm, type NpmResult } from '../npm/npm-cli.js';
import { redact } from './repo-git.js';
import { printable } from './repo-text.js';

// One npm run in a folder: unit tests play it.
export type NpmStep = (args: string[], cwd: string, timeoutMs: number) => Promise<NpmResult>;

const BUILD_MS = 10 * 60_000;

const hasDeps = (pkg: Record<string, unknown>, keys: string[]): boolean =>
  keys.some((key) => isRecord(pkg[key]) && Object.keys(pkg[key]).length > 0);

// A build script: install with scripts, then build. Else no script runs, and no dev dependency.
export const buildPlan = (pkg: Record<string, unknown>, hasLock: boolean): string[][] => {
  const install = hasLock ? 'ci' : 'install';
  const scripts = isRecord(pkg['scripts']) ? pkg['scripts'] : {};
  if (typeof scripts['build'] === 'string') {
    const deps = hasDeps(pkg, ['dependencies', 'devDependencies', 'optionalDependencies']);
    return [...(deps ? [[install]] : []), ['run', 'build']];
  }
  if (!hasDeps(pkg, ['dependencies', 'optionalDependencies'])) return [];
  return [[install, '--ignore-scripts', '--omit=dev']];
};

// Credentials a build has no use for: git's and the ssh agent's, tokens, keys, the cli's own.
const CREDENTIAL =
  /^(SSH_AUTH_SOCK|SSH_ASKPASS|GIT_ASKPASS|GIT_CONFIG_.*|AGENTAGE_.*)$|(^|_)(TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|ACCESS_KEY)$/i;

// The repo's scripts run as this user, outside the seal; they get none of the credentials above.
export const buildEnv = (env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(Object.entries(childEnv(env)).filter(([key]) => !CREDENTIAL.test(key))),
  GIT_TERMINAL_PROMPT: '0',
});

// npm's defaults for the keys that name a program, and no git dependency: no config file changes them.
export const pinnedConfig = (npmCli: string, env: NodeJS.ProcessEnv): Record<string, string> => {
  const win = process.platform === 'win32';
  const prefix =
    env['PREFIX'] ?? (win ? dirname(process.execPath) : dirname(dirname(process.execPath)));
  return {
    git: 'git',
    'script-shell': win ? (env['ComSpec'] ?? 'cmd.exe') : 'sh',
    'node-gyp': join(dirname(npmCli), '..', 'node_modules', 'node-gyp', 'bin', 'node-gyp.js'),
    globalconfig: join(prefix, 'etc', 'npmrc'),
    'allow-git': 'none',
  };
};

// As flags for this npm, and as env for the npm it starts to prepare a git dependency.
export const npmStep =
  (env: NodeJS.ProcessEnv = process.env): NpmStep =>
  (args, cwd, timeoutMs) => {
    const npmCli = resolveNpmCli({ env });
    const pinned = Object.entries(pinnedConfig(npmCli, env));
    const flags = pinned.map(([key, value]) => `--${key}=${value}`);
    const pinEnv = Object.fromEntries(
      pinned.map(([key, value]) => [`npm_config_${key.replace(/-/g, '_')}`, value])
    );
    const all = [...args, '--no-update-notifier', ...configFlags(env), ...flags];
    return runNpm(all, { cwd, timeoutMs, npmCli, baseEnv: buildEnv(env), env: pinEnv });
  };

const GIT_REFUSED =
  'a market extension cannot use git dependencies: publish them to a registry or bundle them';

const why = (res: NpmResult): string => {
  const tail = lastLines(`${res.stdout}\n${res.stderr}`);
  return tail.includes('EALLOWGIT') ? `${tail}\n${GIT_REFUSED}` : tail;
};

// The plan of the folder, run in order within one bound, with no project npm config of the repo.
export const runBuild = async (dir: string, step: NpmStep, now = Date.now): Promise<void> => {
  rmSync(join(dir, '.npmrc'), { force: true });
  const pkg = readJson(join(dir, 'package.json'), isRecord) ?? {};
  const deadline = now() + BUILD_MS;
  for (const args of buildPlan(pkg, existsSync(join(dir, 'package-lock.json')))) {
    const res = await step(args, dir, Math.max(1, deadline - now()));
    if (res.code === 0) continue;
    throw new Error(
      `npm ${args.join(' ')} failed (exit ${res.code})\n${printable(redact(why(res)))}`
    );
  }
};
