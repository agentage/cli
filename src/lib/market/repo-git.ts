import { execFile } from 'node:child_process';
import { childEnv } from '../child-env.js';
import { CliError } from '../json-output.js';
import { oneLine } from './repo-text.js';

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

// The one seam over git: unit tests play it, the rest runs on real files.
export type Git = (args: string[], extra?: NodeJS.ProcessEnv) => Promise<GitResult>;

const GIT_TIMEOUT_MS = 5 * 60_000;
const MAX_BUFFER = 16 * 1024 * 1024;
const TOKEN_VARS = ['GH_TOKEN', 'GITHUB_TOKEN'] as const;

// The one place a repo becomes a URL: a test redirects it with git's own `insteadOf`.
export const cloneUrl = (repo: string): string => `https://github.com/${repo}.git`;

const tokenOf = (env: NodeJS.ProcessEnv): string | null =>
  TOKEN_VARS.map((name) => env[name]).find((value) => !!value) ?? null;

const basicOf = (token: string): string =>
  Buffer.from(`x-access-token:${token}`).toString('base64');

// The token rides in git's env config, scoped to github.com: never in argv, never in a file.
export const gitEnv = (env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => {
  const copy: NodeJS.ProcessEnv = { ...childEnv(env), GIT_TERMINAL_PROMPT: '0' };
  for (const name of TOKEN_VARS) delete copy[name];
  const token = tokenOf(env);
  if (!token) return copy;
  const count = Number.parseInt(env['GIT_CONFIG_COUNT'] ?? '0', 10);
  const at = Number.isInteger(count) && count > 0 ? count : 0;
  return {
    ...copy,
    GIT_CONFIG_COUNT: String(at + 1),
    [`GIT_CONFIG_KEY_${at}`]: 'http.https://github.com/.extraheader',
    [`GIT_CONFIG_VALUE_${at}`]: `Authorization: Basic ${basicOf(token)}`,
  };
};

// Whatever a git or npm run prints passes this before it reaches a message.
export const redact = (text: string, env: NodeJS.ProcessEnv = process.env): string => {
  const token = tokenOf(env);
  if (!token) return text;
  return text.split(token).join('***').split(basicOf(token)).join('***');
};

// GitHub answers 404 for a private repo without access: "not found" and "no access" are one case.
const AUTH =
  /terminal prompts disabled|Authentication failed|could not read Username|Repository not found|repository '[^']*' not found|returned error: 40[134]/i;
const NETWORK = /Could not resolve host|Failed to connect|Connection timed out|Connection refused/i;

const execGit = (args: string[], env: NodeJS.ProcessEnv, secrets: NodeJS.ProcessEnv) =>
  new Promise<GitResult>((resolve) => {
    const limits = { maxBuffer: MAX_BUFFER, windowsHide: true, timeout: GIT_TIMEOUT_MS };
    execFile('git', args, { env, ...limits }, (err, stdout, stderr) => {
      const missing = (err as NodeJS.ErrnoException | null)?.code === 'ENOENT';
      const code = !err ? 0 : typeof err.code === 'number' ? err.code : 1;
      const why = missing ? 'git is not on the PATH' : redact(stderr, secrets);
      resolve({ code, stdout, stderr: why });
    });
  });

const withoutToken = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(env).filter(([key]) => !(TOKEN_VARS as readonly string[]).includes(key))
  );

// A stale token must not lock out what git's own credentials, or none, can read: one retry.
export const runGit =
  (env: NodeJS.ProcessEnv = process.env): Git =>
  async (args, extra = {}) => {
    const res = await execGit(args, { ...gitEnv(env), ...extra }, env);
    if (res.code === 0 || !tokenOf(env) || !AUTH.test(res.stderr)) return res;
    return execGit(args, { ...gitEnv(withoutToken(env)), ...extra }, env);
  };

const lastLine = (text: string): string =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .slice(-1)[0] ?? 'git failed';

// git's failure as the cli's code: no access is market_auth, nothing written by the caller.
export const gitError = (repo: string, res: GitResult): CliError => {
  const why = oneLine(lastLine(res.stderr), 400);
  if (AUTH.test(res.stderr))
    return new CliError(
      'market_auth',
      `${repo}: no such repo, or no access to it (${why}); git's credentials or GH_TOKEN give access`
    );
  if (NETWORK.test(res.stderr))
    return new CliError('market_unreachable', `${repo}: cannot reach it (${why})`);
  return new CliError('market_failed', `${repo}: ${why}`);
};

// The output of a git run that must succeed.
export const gitOk = async (
  git: Git,
  repo: string,
  args: string[],
  extra?: NodeJS.ProcessEnv
): Promise<string> => {
  const res = await git(args, extra);
  if (res.code !== 0) throw gitError(repo, res);
  return res.stdout;
};
