import { existsSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, vi } from 'vitest';
import { packagesDir } from '../../core/installer/package-dir.js';
import { npmStep, type NpmStep } from '../../lib/market/repo-build.js';
import { cacheDir, syncRepo } from '../../lib/market/repo-cache.js';
import { writeMarkets } from '../../lib/market/repo-markets-file.js';
import { repoVersion } from '../../lib/market/repo-version.js';
import { fixture, test } from '../../test/config-dir.js';
import { manifest, pkgJson, remotes } from '../../test/git-repos.js';
import { cliInstaller } from './installer.js';

const BUILT = { scripts: { build: 'node build.js' } };

const setup = async (files: Record<string, string> = {}) => {
  const r = remotes();
  const commit = r.commit('acme/tools', {
    'agentage-market.json': manifest('acme', [
      { id: 'src', path: 'src-ext' },
      { id: 'plain', path: 'plain' },
      { id: 'wrong', path: 'plain' },
    ]),
    'src-ext/package.json': pkgJson('@acme/src', 'src', '0.1.0', BUILT),
    'plain/package.json': pkgJson('@acme/plain', 'plain', '2.0.0'),
    ...files,
  });
  writeMarkets([{ name: 'acme', repo: 'acme/tools', added: 'now' }]);
  await syncRepo(r.git, 'acme/tools');
  const step = vi.fn<NpmStep>(async (args, cwd) => {
    if (args[0] === 'run') writeFileSync(join(cwd, 'built.txt'), 'yes');
    return { code: 0, stdout: '', stderr: '' };
  });
  const offline = async () => Promise.reject(new Error('npm offline'));
  const install = cliInstaller({
    npm: offline,
    manifest: offline,
    market: () => ({ latest: async () => null, down: () => null }),
    repo: { git: r.git, step },
  });
  return { r, commit, step, install };
};

describe('the installer, for a repo-market version', () => {
  test('a build script: built in a staged copy, then one tree per version', async () => {
    const { commit, step, install } = await setup();
    const version = repoVersion('0.1.0', 'acme', commit);
    const got = await install({ id: 'src', version });
    expect(got.dir).toBe(
      join(packagesDir(), 'trees', `src@${version}`, 'node_modules', '@acme', 'src')
    );
    expect(existsSync(join(got.dir, 'built.txt'))).toBe(true);
    expect(step.mock.calls.map(([args]) => args)).toEqual([['run', 'build']]);
    expect(await install({ id: 'src', version })).toEqual(got);
    expect(step).toHaveBeenCalledTimes(1);
  });

  test('no build script: no npm run at all', async () => {
    const { commit, step, install } = await setup();
    const got = await install({ id: 'plain', version: repoVersion('2.0.0', 'acme', commit) });
    expect(existsSync(join(got.dir, 'package.json'))).toBe(true);
    expect(step).not.toHaveBeenCalled();
  });

  test('a failed build: BUILD_FAILED with its lines, and no tree left', async () => {
    const { commit, step, install } = await setup();
    step.mockResolvedValue({ code: 1, stdout: 'tsc: error TS1', stderr: '' });
    const version = repoVersion('0.1.0', 'acme', commit);
    await expect(install({ id: 'src', version })).rejects.toMatchObject({
      code: 'BUILD_FAILED',
      message: expect.stringContaining('tsc: error TS1'),
    });
    expect(readdirSync(join(packagesDir(), 'trees'))).toEqual([]);
  });

  test('a build that leaves a link out of the folder: BUILD_FAILED naming it, no tree', async () => {
    const { commit, step, install } = await setup();
    step.mockImplementation(async (_args, cwd) => {
      symlinkSync('../../../../../..', join(cwd, 'leak'));
      return { code: 0, stdout: '', stderr: '' };
    });
    await expect(
      install({ id: 'src', version: repoVersion('0.1.0', 'acme', commit) })
    ).rejects.toMatchObject({ code: 'BUILD_FAILED', message: expect.stringContaining('leak') });
    expect(readdirSync(join(packagesDir(), 'trees'))).toEqual([]);
  });

  test('a link named only ESC that leaves the folder: BUILD_FAILED, no tree', async () => {
    const { commit, step, install } = await setup();
    step.mockImplementation(async (_args, cwd) => {
      symlinkSync('../../../../../..', join(cwd, '\x1b'));
      return { code: 0, stdout: '', stderr: '' };
    });
    await expect(
      install({ id: 'src', version: repoVersion('0.1.0', 'acme', commit) })
    ).rejects.toMatchObject({ code: 'BUILD_FAILED', message: expect.stringContaining('control') });
    expect(readdirSync(join(packagesDir(), 'trees'))).toEqual([]);
  });

  test('an invalid entry, an unknown id, a gone market or a lost commit is refused', async () => {
    const { commit, install } = await setup();
    const at = (id: string, c = commit, m = 'acme') =>
      install({ id, version: repoVersion('1.0.0', m, c) });
    await expect(at('wrong')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(at('nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(at('src', 'f'.repeat(40))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(at('src', commit, 'gone')).rejects.toMatchObject({ code: 'MARKET_GONE' });
  });

  test('a version that is not the package version at the commit is refused, no tree', async () => {
    const { commit, step, install } = await setup();
    await expect(
      install({ id: 'plain', version: repoVersion('9.0.0', 'acme', commit) })
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      message: expect.stringContaining(`is ${repoVersion('2.0.0', 'acme', commit)}`),
    });
    expect(step).not.toHaveBeenCalled();
    expect(existsSync(join(packagesDir(), 'trees'))).toBe(false);
  });

  test('an installed commit stays in the clone after a newer sync and a gc: a lost tree rebuilds', async () => {
    const { r, commit, install } = await setup();
    const version = repoVersion('2.0.0', 'acme', commit);
    const got = await install({ id: 'plain', version });
    r.commit('acme/tools', { 'plain/new.txt': 'x' }, ['v2.0.0']);
    await syncRepo(r.git, 'acme/tools');
    const dir = ['--git-dir', cacheDir('acme/tools')];
    await r.git([...dir, 'reflog', 'expire', '--expire=now', '--all']);
    expect((await r.git([...dir, 'gc', '-q', '--prune=now'])).code).toBe(0);
    rmSync(join(packagesDir(), 'trees'), { recursive: true, force: true });
    expect(await install({ id: 'plain', version })).toEqual(got);
  });

  test('a commit gone from the clone names the update that moves it', async () => {
    const { install } = await setup();
    const lost = install({ id: 'plain', version: repoVersion('2.0.0', 'acme', 'f'.repeat(40)) });
    await expect(lost).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: expect.stringContaining('agentage extension update plain installs its newest ref'),
    });
  });

  test('without repo deps the version is refused, never sent to npm', async () => {
    const { commit } = await setup();
    const bare = cliInstaller({
      npm: async () => Promise.reject(new Error('npm')),
      manifest: async () => Promise.reject(new Error('npm')),
      market: () => ({ latest: async () => null, down: () => null }),
    });
    await expect(
      bare({ id: 'src', version: repoVersion('0.1.0', 'acme', commit) })
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

describe('fixtures/extension-source', () => {
  test('installs from a repo market: TypeScript source, built by the real npm', async () => {
    const r = remotes();
    r.copy('acme/src', fixture('source'), 'ext');
    const commit = r.commit('acme/src', {
      'agentage-market.json': manifest('src', [{ id: 'source', path: 'ext' }]),
    });
    writeMarkets([{ name: 'src', repo: 'acme/src', added: 'now' }]);
    await syncRepo(r.git, 'acme/src');
    const offline = async () => Promise.reject(new Error('npm offline'));
    const install = cliInstaller({
      npm: offline,
      manifest: offline,
      market: () => ({ latest: async () => null, down: () => null }),
      repo: { git: r.git, step: npmStep() },
    });
    const got = await install({ id: 'source', version: repoVersion('0.1.0', 'src', commit) });
    const cli = (await import(join(got.dir, 'dist', 'cli.js'))) as { create: CreateCli };
    const out: unknown[] = [];
    await cli.create({ out: { log: (t: unknown) => out.push(t) }, args: { text: 'hi' } }).shout();
    expect(out).toEqual(['HI']);
    expect(existsSync(join(got.dir, 'dist', 'api', 'index.js'))).toBe(true);
  });
});

type CreateCli = (ctx: { out: { log: (t: unknown) => void }; args: Record<string, unknown> }) => {
  shout: () => Promise<number>;
};
