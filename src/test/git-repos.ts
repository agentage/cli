/**
 * Real git, no network: bare repos under a temp root that `https://github.com/` points at
 * (git's own `insteadOf`, set in the env), so the cli's one clone URL reaches them.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runGit } from '../lib/market/repo-git.js';

// Never the developer's own git config: its insteadOf or signing would change what runs.
const ISOLATED = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };

const COMMIT_ENV = {
  ...ISOLATED,
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.invalid',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.invalid',
};

export interface Remotes {
  root: string;
  env: NodeJS.ProcessEnv;
  git: ReturnType<typeof runGit>;
  // Files of a new commit on main (paths to text), then optional tags; pushed to <repo>.
  commit: (repo: string, files: Record<string, string>, tags?: string[]) => string;
  // A folder copied into the work tree before the next commit.
  copy: (repo: string, from: string, to: string) => void;
}

const run = (cwd: string, args: string[]): string =>
  execFileSync('git', args, { cwd, env: { ...process.env, ...COMMIT_ENV }, encoding: 'utf8' });

const workOf = (root: string, repo: string): string => {
  const work = join(root, 'work', repo);
  try {
    run(work, ['rev-parse', '--git-dir']);
  } catch {
    mkdirSync(work, { recursive: true });
    run(work, ['init', '-q', '-b', 'main']);
    mkdirSync(join(root, 'remotes', dirname(repo)), { recursive: true });
    run(root, ['init', '-q', '-b', 'main', '--bare', join(root, 'remotes', `${repo}.git`)]);
  }
  return work;
};

export const remotes = (extra: NodeJS.ProcessEnv = {}): Remotes => {
  const root = mkdtempSync(join(tmpdir(), 'agentage-remotes-'));
  const env = {
    ...process.env,
    ...ISOLATED,
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `url.file://${root}/remotes/.insteadOf`,
    GIT_CONFIG_VALUE_0: 'https://github.com/',
    ...extra,
  };
  const commit = (repo: string, files: Record<string, string>, tags: string[] = []) => {
    const work = workOf(root, repo);
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(work, path)), { recursive: true });
      writeFileSync(join(work, path), text);
    }
    run(work, ['add', '-A']);
    run(work, ['commit', '-q', '--allow-empty', '-m', 'c']);
    for (const tag of tags) run(work, ['tag', '-a', tag, '-m', tag]);
    run(work, ['push', '-q', '--tags', join(root, 'remotes', `${repo}.git`), 'main']);
    return run(work, ['rev-parse', 'HEAD']).trim();
  };
  const copy = (repo: string, from: string, to: string) =>
    cpSync(from, join(workOf(root, repo), to), { recursive: true, verbatimSymlinks: true });
  return { root, env, git: runGit(env), commit, copy };
};

export const manifest = (name: string, extensions: { id: string; path: string }[]): string =>
  JSON.stringify({ version: 1, name, extensions });

export const pkgJson = (name: string, id: string, version = '1.0.0', extra = {}): string =>
  JSON.stringify({ name, version, type: 'module', agentage: { id }, ...extra });
