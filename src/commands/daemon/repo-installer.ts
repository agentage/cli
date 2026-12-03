import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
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
import { commitOf, exportFolder } from '../../lib/market/repo-cache.js';
import { offersAt, type RepoOffer } from '../../lib/market/repo-entries.js';
import { type Git } from '../../lib/market/repo-git.js';
import { escapingLink } from '../../lib/market/repo-links.js';
import { marketNamed } from '../../lib/market/repo-markets-file.js';
import { repoVersion, type RepoVersion } from '../../lib/market/repo-version.js';
import { pinCommit } from './repo-pins.js';

export interface RepoInstallDeps {
  git: Git;
  step: NpmStep;
}

type InstallError = (code: string, status: 400 | 404 | 502, message: string) => Error;
type InstallDeps = RepoInstallDeps & { fail: InstallError };

const noEscape = (dir: string): void => {
  const link = escapingLink(dir);
  if (link !== null)
    throw new Error(`${link.shown} is a link that points outside the extension folder`);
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
    noEscape(dir);
    await runBuild(dir, deps.step);
    noEscape(dir);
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
  const full = repoVersion(at.version, at.market, at.commit);
  if (offer.version !== full)
    throw fail(
      'VALIDATION_ERROR',
      400,
      `${id}@${full}: the package at that commit is ${offer.version}`
    );
  return offer;
};

// The market by name and the commit in its clone: the cli fetched it, so no network here.
const cloneOf = async (id: string, ref: RepoVersion, deps: InstallDeps) => {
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

// A commit with no pin can go at the next gc, and a lost tree could not be built again.
const pinned = async (id: string, at: RepoVersion & { repo: string }, deps: InstallDeps) => {
  if (!(await pinCommit(deps.git, at, id)))
    throw deps.fail(
      'INSTALL_FAILED',
      502,
      `${id}: cannot keep commit ${at.commit} in the clone of ${at.market}; nothing installed`
    );
};

// Pinned before the commit of the tree, so a failed pin leaves no tree a retry would reuse.
const builtTree = async (
  id: string,
  full: string,
  at: RepoVersion & { repo: string; offer: RepoOffer },
  deps: InstallDeps
): Promise<string> => {
  const built = await buildTree(at.offer, at, deps).catch((err: unknown) => {
    throw deps.fail('BUILD_FAILED', 400, `${id}: ${messageOf(err)}`);
  });
  await pinned(id, at, deps).catch((err: unknown) => {
    discardTree(built.staging);
    throw err;
  });
  commitTree(packagesDir(), built.staging, `${id}@${full}`);
  return join(treePath(packagesDir(), `${id}@${full}`), 'node_modules', built.name);
};

// `<version>+<market>.<commit>`: built from the market's clone, never from npm.
// Pin and prune run under the install lock: an install in flight has its tree on disk.
export const installRepo = async (
  id: string,
  ref: RepoVersion,
  full: string,
  deps: InstallDeps
): Promise<string> => {
  const at = await cloneOf(id, ref, deps);
  const offer = await offerAt(id, at, deps.git, deps.fail);
  mkdirSync(packagesDir(), { recursive: true, mode: 0o700 });
  return withInstallLock(packagesDir(), async () => {
    const have = packageDir(id, full);
    if (!have) return builtTree(id, full, { ...at, offer }, deps);
    await pinned(id, at, deps);
    return have;
  });
};
