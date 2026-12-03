import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { withLongLock } from '../../core/installer/tree.js';
import { getConfigDir } from '../fs/config.js';
import { CliError } from '../json-output.js';
import { cloneUrl, gitOk, type Git } from './repo-git.js';
import { MANIFEST_FILE, parseManifest } from './repo-manifest.js';
import { newestRef } from './repo-version.js';

// The ref the last sync moved: what `market list` reads with no network.
export const CURRENT = 'refs/agentage/current';

export interface Synced {
  ref: string;
  commit: string;
}

// One bare, shallow clone per repo; it holds no URL and no credential.
export const cacheDir = (repo: string): string =>
  join(getConfigDir(), 'markets', `${repo.toLowerCase()}.git`);

const gitDir = (repo: string): string[] => ['--git-dir', cacheDir(repo)];

const fetchNewest = async (git: Git, repo: string): Promise<Synced> => {
  const listed = ['ls-remote', '--symref', '--', cloneUrl(repo), 'HEAD', 'refs/tags/v*'];
  const newest = newestRef(await gitOk(git, repo, listed));
  if (!newest) throw new CliError('market_failed', `${repo}: the repo has no commit`);
  const fetch = ['fetch', '-q', '--depth', '1', '--no-tags', '--', cloneUrl(repo), newest.ref];
  await gitOk(git, repo, [...gitDir(repo), ...fetch]);
  const commit = (
    await gitOk(git, repo, [...gitDir(repo), 'rev-parse', 'FETCH_HEAD^{commit}'])
  ).trim();
  return { ref: newest.ref, commit };
};

// `<repo>.git.lock` beside the clone, never in it: a failed add and `market remove` delete it.
export const withCloneLock = <T>(repo: string, fn: () => Promise<T>): Promise<T> => {
  mkdirSync(dirname(cacheDir(repo)), { recursive: true, mode: 0o700 });
  return withLongLock(cacheDir(repo), `another sync of ${repo}`, fn);
};

// The sync for a caller that holds the clone lock already (`market add`).
// CURRENT moves only after the manifest and `check` pass; a failed first sync leaves no clone.
export const syncLocked = async (
  git: Git,
  repo: string,
  check: (commit: string) => Promise<void> = async () => {}
): Promise<Synced> => {
  const dir = cacheDir(repo);
  const fresh = !existsSync(dir);
  try {
    if (fresh) await gitOk(git, repo, ['init', '-q', '--bare', '--', dir]);
    const synced = await fetchNewest(git, repo);
    await manifestAt(git, { repo, commit: synced.commit });
    await check(synced.commit);
    await gitOk(git, repo, [...gitDir(repo), 'update-ref', CURRENT, synced.commit]);
    return synced;
  } catch (err) {
    if (fresh) rmSync(dir, { recursive: true, force: true });
    throw err;
  }
};

export const syncRepo = (git: Git, repo: string): Promise<Synced> =>
  withCloneLock(repo, () => syncLocked(git, repo));

const PINS = 'refs/agentage/installed/';

// One ref per installed `<id>/<commit>` keeps it from a gc; pins no row names go first.
export const keepCommit = async (
  git: Git,
  repo: string,
  used: Set<string>,
  pin: { id: string; commit: string }
) => {
  const kept = `${pin.id}/${pin.commit}`;
  const listed = await git([...gitDir(repo), 'for-each-ref', '--format=%(refname)', PINS]);
  for (const ref of listed.stdout.split('\n').filter((r) => r.startsWith(PINS)))
    if (!used.has(ref.slice(PINS.length)) && ref !== `${PINS}${kept}`)
      await git([...gitDir(repo), 'update-ref', '-d', ref]);
  return (await git([...gitDir(repo), 'update-ref', `${PINS}${kept}`, pin.commit])).code === 0;
};

// The manifest at a commit; none is no_manifest, a bad one invalid_manifest.
export const manifestAt = async (git: Git, at: { repo: string; commit: string }) => {
  const text = await showFile(git, at.repo, at.commit, MANIFEST_FILE);
  if (text === null)
    throw new CliError('no_manifest', `${at.repo}: no ${MANIFEST_FILE} at the repo root`);
  return parseManifest(text);
};

// A file at a commit in the cache, or null when the commit or the file is not there.
export const showFile = async (git: Git, repo: string, rev: string, path: string) => {
  const res = await git([...gitDir(repo), 'show', `${rev}:${path}`]);
  return res.code === 0 ? res.stdout : null;
};

// `tree` for a folder; a symlink, a file or nothing is not one.
export const objectType = async (git: Git, repo: string, rev: string, path: string) => {
  const res = await git([...gitDir(repo), 'cat-file', '-t', `${rev}:${path}`]);
  return res.code === 0 ? res.stdout.trim() : null;
};

// The full commit of a rev in the cache, or null.
export const commitOf = async (git: Git, repo: string, rev: string): Promise<string | null> => {
  if (!existsSync(cacheDir(repo))) return null;
  const res = await git([...gitDir(repo), 'rev-parse', '--verify', '-q', `${rev}^{commit}`]);
  return res.code === 0 ? res.stdout.trim() : null;
};

// The folder of a commit, written under `to` by git itself (no shell, no tar), via its own index.
export const exportFolder = async (
  git: Git,
  repo: string,
  at: { commit: string; path: string },
  to: string
): Promise<void> => {
  const index = { GIT_INDEX_FILE: join(dirname(to), `.index-${process.pid}`) };
  const tree = `${at.commit}:${at.path === '.' ? '' : at.path}`;
  mkdirSync(to, { recursive: true });
  try {
    await gitOk(git, repo, [...gitDir(repo), 'read-tree', tree], index);
    const work = [...gitDir(repo), '--work-tree', to, 'checkout-index', '-a', '-f'];
    await gitOk(git, repo, work, index);
  } finally {
    rmSync(index.GIT_INDEX_FILE, { force: true });
  }
};
