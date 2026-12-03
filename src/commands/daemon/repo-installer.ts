import { lstatSync, mkdirSync, readdirSync, readlinkSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { packageDir, packagesDir } from '../../core/installer/package-dir.js';
import {
  clearStaging,
  commitTree,
  discardTree,
  manifestText,
  stageTree,
  treePath,
  withInstallLock,
} from '../../core/installer/tree.js';
import { messageOf } from '../../lib/json-output.js';
import { runBuild, type NpmStep } from '../../lib/market/repo-build.js';
import { commitOf, exportFolder, keepCommit, withCloneLock } from '../../lib/market/repo-cache.js';
import { offersAt, type RepoOffer } from '../../lib/market/repo-entries.js';
import { type Git } from '../../lib/market/repo-git.js';
import { marketNamed } from '../../lib/market/repo-markets-file.js';
import { type RepoVersion } from '../../lib/market/repo-version.js';

export interface RepoInstallDeps {
  git: Git;
  step: NpmStep;
}

type InstallError = (code: string, status: 400 | 404 | 502, message: string) => Error;

const inside = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

// A symlink in the folder may point only inside it.
export const escapingLink = (root: string, dir = root): string | null => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() && !inside(root, resolve(dirname(path), readlinkSync(path))))
      return relative(root, path);
    const deeper = stat.isDirectory() ? escapingLink(root, path) : null;
    if (deeper) return deeper;
  }
  return null;
};

// The tree's own package.json names the one package, as an npm tree does: packageDir reads it.
const stagedTree = (name: string, version: string): string => {
  clearStaging(packagesDir());
  const manifest = manifestText({ [name]: version });
  return stageTree(packagesDir(), { manifest, npmrc: '', lock: null });
};

// The folder at the commit, built in a staged tree; a failure leaves no tree behind.
const buildTree = async (
  offer: RepoOffer,
  at: RepoVersion & { repo: string },
  deps: RepoInstallDeps
) => {
  const name = offer.name ?? offer.id;
  const staging = stagedTree(name, at.version);
  const dir = join(staging, 'node_modules', name);
  try {
    mkdirSync(dir, { recursive: true });
    await exportFolder(deps.git, at.repo, { commit: at.commit, path: offer.path }, dir);
    const link = escapingLink(dir);
    if (link) throw new Error(`${link} points outside the extension folder`);
    await runBuild(dir, deps.step);
  } catch (err) {
    discardTree(staging);
    throw err;
  }
  return { staging, name };
};

const offerAt = async (
  id: string,
  at: RepoVersion & { repo: string },
  git: Git,
  fail: InstallError
) => {
  const offers = await offersAt(git, { name: at.market, repo: at.repo, commit: at.commit });
  const offer = offers.find((o) => o.id === id);
  if (!offer)
    throw fail('NOT_FOUND', 404, `${id}: the market ${at.market} has no ${id} at ${at.commit}`);
  if (offer.problem) throw fail('VALIDATION_ERROR', 400, `${at.market}/${id}: ${offer.problem}`);
  return offer;
};

// The market by name and the commit in its clone: the cli fetched it, so no network here.
const cloneOf = async (
  id: string,
  ref: RepoVersion,
  deps: RepoInstallDeps & { fail: InstallError }
) => {
  const market = marketNamed(ref.market);
  if (!market)
    throw deps.fail('MARKET_GONE', 404, `${id}: the market ${ref.market} is not on this machine`);
  if (!(await commitOf(deps.git, market.repo, ref.commit)))
    throw deps.fail(
      'NOT_FOUND',
      404,
      `${id}: commit ${ref.commit} is no longer in the clone of ${ref.market}; agentage extension update ${id} installs its newest ref`
    );
  return { ...ref, repo: market.repo };
};

// `<version>+<market>.<commit>`: built from the market's clone, never from npm.
export const installRepo = async (
  id: string,
  ref: RepoVersion,
  full: string,
  deps: RepoInstallDeps & { fail: InstallError }
): Promise<string> => {
  const at = await cloneOf(id, ref, deps);
  const offer = await offerAt(id, at, deps.git, deps.fail);
  mkdirSync(packagesDir(), { recursive: true, mode: 0o700 });
  const dir = await withInstallLock(packagesDir(), async () => {
    const have = packageDir(id, full);
    if (have) return have;
    const built = await buildTree(offer, at, deps).catch((err: unknown) => {
      throw deps.fail('BUILD_FAILED', 400, `${id}: ${messageOf(err)}`);
    });
    commitTree(packagesDir(), built.staging, `${id}@${full}`);
    return join(treePath(packagesDir(), `${id}@${full}`), 'node_modules', built.name);
  });
  await withCloneLock(at.repo, () => keepCommit(deps.git, at.repo, id, at.commit));
  return dir;
};
