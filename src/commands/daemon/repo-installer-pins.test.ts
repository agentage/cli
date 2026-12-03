import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, vi } from 'vitest';
import { packagesDir, prunePackages } from '../../core/installer/package-dir.js';
import { type Git } from '../../lib/market/repo-git.js';
import { type NpmStep } from '../../lib/market/repo-build.js';
import { cacheDir, syncRepo } from '../../lib/market/repo-cache.js';
import { writeMarkets } from '../../lib/market/repo-markets-file.js';
import { repoVersion } from '../../lib/market/repo-version.js';
import { test } from '../../test/config-dir.js';
import { manifest, pkgJson, remotes } from '../../test/git-repos.js';
import { cliInstaller } from './installer.js';

const setup = async (wrap: (git: Git) => Git = (git) => git) => {
  const r = remotes();
  const files = (v: string) => ({
    'agentage-market.json': manifest('acme', [
      { id: 'plain', path: 'plain' },
      { id: 'other', path: 'other' },
    ]),
    'plain/package.json': pkgJson('@acme/plain', 'plain', v),
    'other/package.json': pkgJson('@acme/other', 'other', '1.0.0'),
  });
  const first = r.commit('acme/tools', files('1.0.0'));
  writeMarkets([{ name: 'acme', repo: 'acme/tools', added: 'now' }]);
  await syncRepo(r.git, 'acme/tools');
  const offline = async () => Promise.reject(new Error('npm offline'));
  const step = vi.fn<NpmStep>(async () => ({ code: 0, stdout: '', stderr: '' }));
  const install = cliInstaller({
    npm: offline,
    manifest: offline,
    market: () => ({ latest: async () => null, down: () => null }),
    repo: { git: wrap(r.git), step },
  });
  const next = async () => {
    const commit = r.commit('acme/tools', files('1.1.0'));
    await syncRepo(r.git, 'acme/tools');
    return commit;
  };
  const pins = async () =>
    (
      await r.git(['--git-dir', cacheDir('acme/tools'), 'for-each-ref', '--format=%(refname)'])
    ).stdout
      .split('\n')
      .filter((ref) => ref.startsWith('refs/agentage/installed/'))
      .sort();
  return { first, next, install, pins };
};

describe('the pins of installed commits', () => {
  test('a new version keeps the old pin until no row and no tree names it; the next install prunes it', async ({
    dir,
  }) => {
    const { first, next, install, pins } = await setup();
    const v1 = repoVersion('1.0.0', 'acme', first);
    await install({ id: 'plain', version: v1 });
    dir.write('installation.json', { extensions: [{ id: 'plain', version: v1 }] });
    const second = await next();
    const v2 = repoVersion('1.1.0', 'acme', second);
    await install({ id: 'plain', version: v2 });
    expect(await pins()).toEqual(
      [`refs/agentage/installed/plain/${first}`, `refs/agentage/installed/plain/${second}`].sort()
    );
    dir.write('installation.json', { extensions: [{ id: 'plain', version: v2 }] });
    prunePackages('plain', [v2]);
    await install({ id: 'other', version: repoVersion('1.0.0', 'acme', second) });
    expect(await pins()).toEqual(
      [`refs/agentage/installed/other/${second}`, `refs/agentage/installed/plain/${second}`].sort()
    );
  });
});

describe('pins and installs in flight', () => {
  test('an install whose row is not written yet keeps its pin through the next install', async () => {
    const { first, install, pins } = await setup();
    await install({ id: 'plain', version: repoVersion('1.0.0', 'acme', first) });
    await install({ id: 'other', version: repoVersion('1.0.0', 'acme', first) });
    expect(await pins()).toEqual(
      [`refs/agentage/installed/other/${first}`, `refs/agentage/installed/plain/${first}`].sort()
    );
  });

  test('a pin that cannot be written fails the install and leaves no tree; a retry pins it', async () => {
    let refuse = true;
    const { first, install, pins } = await setup(
      (git) => async (args, env) =>
        refuse &&
        args.includes('update-ref') &&
        args.some((a) => a.startsWith('refs/agentage/installed/'))
          ? { code: 1, stdout: '', stderr: 'fatal: cannot lock ref' }
          : git(args, env)
    );
    const version = repoVersion('1.0.0', 'acme', first);
    await expect(install({ id: 'plain', version })).rejects.toMatchObject({
      code: 'INSTALL_FAILED',
      message: expect.stringContaining(`cannot keep commit ${first}`),
    });
    const trees = join(packagesDir(), 'trees');
    expect(existsSync(trees) ? readdirSync(trees) : []).toEqual([]);
    refuse = false;
    await install({ id: 'plain', version });
    expect(await pins()).toEqual([`refs/agentage/installed/plain/${first}`]);
  });
});
