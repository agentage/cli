import { newestFirst, parseVersion } from '../../core/semver-range.js';

// What a market resolves to: a `v*` tag, or the default branch when the repo has none.
export interface RepoRef {
  ref: string;
  sha: string;
}

export interface RepoVersion {
  version: string;
  market: string;
  commit: string;
}

const TAG = /^refs\/tags\/(v\d+\.\d+\.\d+)(\^\{\})?$/;
// A package version with no build part: the build part carries the market and the commit.
export const PLAIN_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const REPO_VERSION = /^(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\+([a-z][a-z0-9-]*)\.([0-9a-f]{40})$/;

const linesOf = (lsRemote: string): [string, string][] =>
  lsRemote
    .split(/\r?\n/)
    .map((line) => line.split('\t'))
    .flatMap(([sha, ref]) => (sha && ref && /^[0-9a-f]{40}$/.test(sha) ? [[sha, ref]] : []));

// Each release tag with its commit: an annotated tag's peeled line (`^{}`) wins.
const tagsOf = (lines: [string, string][]): Map<string, string> => {
  const tags = new Map<string, string>();
  for (const [sha, ref] of lines) {
    const m = TAG.exec(ref);
    if (m?.[1] && (m[2] || !tags.has(m[1]))) tags.set(m[1], sha);
  }
  return tags;
};

// The newest release tag `v<major>.<minor>.<patch>`, else HEAD; null when the repo has neither.
export const newestRef = (lsRemote: string): RepoRef | null => {
  const lines = linesOf(lsRemote);
  const tags = tagsOf(lines);
  const [tag] = [...tags.keys()].filter((t) => parseVersion(t)).sort(newestFirst);
  if (tag) return { ref: `refs/tags/${tag}`, sha: tags.get(tag) ?? '' };
  const head = lines.find(([, ref]) => ref === 'HEAD');
  return head ? { ref: 'HEAD', sha: head[0] } : null;
};

// The version a row is installed under: the package version, the market and the commit.
export const repoVersion = (version: string, market: string, commit: string): string =>
  `${version}+${market}.${commit}`;

export const parseRepoVersion = (text: string): RepoVersion | null => {
  const m = REPO_VERSION.exec(text);
  return m?.[1] && m[2] && m[3] ? { version: m[1], market: m[2], commit: m[3] } : null;
};
