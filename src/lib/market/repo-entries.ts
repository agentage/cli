import { isRecord } from '../fs/json-file.js';
import { CliError } from '../json-output.js';
import { objectType, showFile } from './repo-cache.js';
import { type Git } from './repo-git.js';
import { MANIFEST_FILE, parseManifest, type MarketEntry } from './repo-manifest.js';
import { oneLine } from './repo-text.js';
import { PLAIN_VERSION, repoVersion } from './repo-version.js';

export interface MarketAt {
  name: string;
  repo: string;
  commit: string;
}

// One manifest entry at a commit: its version, or why it cannot install (`problem`).
export interface RepoOffer extends MarketEntry {
  market: string;
  name: string | null;
  version: string | null;
  problem?: string;
}

const NPM_NAME = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;

const fileIn = (path: string, file: string): string => (path === '.' ? file : `${path}/${file}`);

const parsed = (text: string | null): Record<string, unknown> | null => {
  try {
    const value: unknown = text === null ? null : JSON.parse(text);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
};

// Why the folder's package.json cannot be this entry, or null.
const packageProblem = (pkg: Record<string, unknown> | null, id: string): string | null => {
  if (!pkg) return 'its folder has no package.json';
  const agentage = isRecord(pkg['agentage']) ? pkg['agentage'] : {};
  if (agentage['id'] !== id)
    return `agentage.id is ${oneLine(String(agentage['id']), 64)}, not ${id}`;
  if (typeof pkg['name'] !== 'string' || !NPM_NAME.test(pkg['name']))
    return 'package.json has no valid name';
  if (typeof pkg['version'] !== 'string' || !PLAIN_VERSION.test(pkg['version']))
    return 'package.json version is not a plain version (x.y.z, no build part)';
  return null;
};

const offerOf = async (git: Git, at: MarketAt, entry: MarketEntry): Promise<RepoOffer> => {
  const base = { ...entry, market: at.name, name: null, version: null };
  if ((await objectType(git, at.repo, at.commit, entry.path === '.' ? '' : entry.path)) !== 'tree')
    return { ...base, problem: `${entry.path} is not a folder of the repo` };
  const pkg = parsed(await showFile(git, at.repo, at.commit, fileIn(entry.path, 'package.json')));
  const problem = packageProblem(pkg, entry.id);
  if (problem || !pkg) return { ...base, problem: problem ?? 'no package.json' };
  const version = repoVersion(String(pkg['version']), at.name, at.commit);
  return { ...base, name: String(pkg['name']), version };
};

// The manifest at a commit; none is no_manifest, a bad one invalid_manifest.
export const manifestAt = async (git: Git, at: Omit<MarketAt, 'name'>) => {
  const text = await showFile(git, at.repo, at.commit, MANIFEST_FILE);
  if (text === null)
    throw new CliError('no_manifest', `${at.repo}: no ${MANIFEST_FILE} at the repo root`);
  return parseManifest(text);
};

// Every entry of the market at a commit, the invalid ones with their problem.
export const offersAt = async (git: Git, at: MarketAt): Promise<RepoOffer[]> => {
  const manifest = await manifestAt(git, at);
  return Promise.all(manifest.extensions.map((entry) => offerOf(git, at, entry)));
};
