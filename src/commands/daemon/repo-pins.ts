import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { packagesDir } from '../../core/installer/package-dir.js';
import { installedVersions } from '../../core/loader/installed.js';
import { keepCommit, withCloneLock } from '../../lib/market/repo-cache.js';
import { type Git } from '../../lib/market/repo-git.js';
import { parseRepoVersion } from '../../lib/market/repo-version.js';

interface Named {
  id: string;
  version: string;
}

// Each tree on disk as `<id>@<version>`: the daemon writes a row only after its tree is there.
const treesOnDisk = (): Named[] => {
  const trees = join(packagesDir(), 'trees');
  return (existsSync(trees) ? readdirSync(trees) : []).flatMap((name) => {
    const at = name.indexOf('@');
    return at > 0 ? [{ id: name.slice(0, at), version: name.slice(at + 1) }] : [];
  });
};

// `<id>/<commit>` of each row or tree from this market: the commits it still needs.
const usedPins = (market: string): Set<string> =>
  new Set(
    [...installedVersions(), ...treesOnDisk()].flatMap(({ id, version }) => {
      const at = parseRepoVersion(version);
      return at?.market === market ? [`${id}/${at.commit}`] : [];
    })
  );

// Pins the commit and drops the pins no row and no tree names; false when the pin failed.
export const pinCommit = (
  git: Git,
  at: { repo: string; market: string; commit: string },
  id: string
): Promise<boolean> =>
  withCloneLock(at.repo, () =>
    keepCommit(git, at.repo, usedPins(at.market), { id, commit: at.commit })
  );
