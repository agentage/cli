import { describe, expect, vi } from 'vitest';
import { CliError } from '../../lib/json-output.js';
import { writeMarkets } from '../../lib/market/repo-markets-file.js';
import { repoVersion } from '../../lib/market/repo-version.js';
import { output, test } from '../../test/config-dir.js';
import { fakeHost, marketRow } from '../../test/host.js';
import { manifest, pkgJson, remotes } from '../../test/git-repos.js';
import { installSpec } from './install-repo.js';
import { runInstall } from './lifecycle.js';
import { runList, runUpdate } from './lifecycle-list.js';
import { shortVersion } from './lifecycle-repo.js';

const setup = () => {
  const r = remotes();
  const commit = r.commit(
    'acme/tools',
    {
      'agentage-market.json': manifest('acme', [
        { id: 'hello', path: 'hello' },
        { id: 'bad', path: 'hello' },
      ]),
      'hello/package.json': pkgJson('@acme/hello', 'hello', '1.0.0'),
    },
    ['v1.0.0']
  );
  writeMarkets([{ name: 'acme', repo: 'acme/tools', added: 'now' }]);
  const repo = { git: r.git, markets: () => [{ name: 'acme', repo: 'acme/tools', added: 'now' }] };
  return { r, commit, repo, v1: repoVersion('1.0.0', 'acme', commit) };
};

const noSite = { latest: async () => null, down: () => null };

const listDeps = (rows: ReturnType<typeof marketRow>[], repo: ReturnType<typeof setup>['repo']) => {
  const fake = fakeHost(rows);
  const available = vi.fn(async () => ({
    offered: [{ id: 'notes', version: '1.2.0' }],
    skipped: [],
    down: null,
  }));
  const deps = { ...fake.deps, available, market: () => noSite, npmNewest: vi.fn(), repo };
  return { ...fake, deps };
};

describe('install from a repo market', () => {
  test('acme/hello and a bare id the site lacks both send the exact repo version', async () => {
    const { repo, v1 } = setup();
    const deps = { repo, siteKnows: async () => false };
    expect(await installSpec('acme/hello', deps)).toEqual({ id: 'hello', version: v1 });
    expect(await installSpec('hello', deps)).toEqual({ id: 'hello', version: v1 });
    expect(await installSpec('agentage/hello', deps)).toEqual({ id: 'hello' });
    expect(await installSpec('hello@1.0.0', deps)).toEqual({ id: 'hello', version: '1.0.0' });
  });

  test('the site market wins a bare id it knows; a pinned or unknown market is refused', async () => {
    const { repo } = setup();
    expect(await installSpec('hello', { repo, siteKnows: async () => true })).toEqual({
      id: 'hello',
    });
    const pinned = await output(() =>
      installSpec('acme/hello@1.0.0', { repo, siteKnows: vi.fn() })
    );
    expect(pinned.error).toBe(
      'acme/hello@1.0.0: a repo market installs its newest ref, so drop @1.0.0'
    );
    expect((await output(() => installSpec('acme/hello'))).error).toContain('no market acme');
  });

  test('a typed <version>+<market>.<commit> is refused: only the cli builds it', async () => {
    const { repo, v1 } = setup();
    const typed = await output(() =>
      installSpec(`hello@${v1}`, { repo, siteKnows: async () => false })
    );
    expect(typed.error).toBe(`hello@${v1}: install <market>/hello instead`);
  });

  test('runInstall sends the repo version to the daemon; again is already installed', async ({
    dir,
  }) => {
    const { repo, v1 } = setup();
    const fake = fakeHost();
    const deps = { ...fake.deps, repo: { repo, siteKnows: async () => false } };
    const first = await output(() => runInstall({ name: 'acme/hello' }, deps));
    expect(fake.host.add).toHaveBeenCalledWith({ id: 'hello', version: v1 });
    expect(first.lines).toEqual([`hello ${v1} running`]);
    dir.write('installation.json', { extensions: [{ id: 'hello', version: v1 }] });
    fake.rows[0] = { ...marketRow('hello', '1.0.0') };
    const again = await output(() => runInstall({ name: 'hello' }, deps));
    expect(again.lines).toEqual(['hello 1.0.0 running (already installed)']);
    expect(fake.host.change).not.toHaveBeenCalled();
  });
});

describe('list and update with repo markets', () => {
  test('a repo row shows its market; --json adds market and commit', async ({ dir }) => {
    const { repo, commit, v1 } = setup();
    dir.write('installation.json', { extensions: [{ id: 'hello', version: v1 }] });
    const { deps } = listDeps([marketRow('hello', '1.0.0'), marketRow('probe', '0.6.2')], repo);
    const got = await output(() => runList({}, deps));
    expect(got.lines).toEqual([
      'ID     VERSION  SOURCE  STATE',
      'hello  1.0.0    acme    running',
      'probe  0.6.2    market  running',
    ]);
    const rows = (await runList({}, deps)) as Record<string, unknown>[];
    expect(rows[0]).toMatchObject({ source: 'market', market: 'acme', commit });
  });

  test('--available: the site rows and each repo market, invalid entries named', async () => {
    const { repo } = setup();
    const { deps } = listDeps([], repo);
    const got = await output(() => runList({ available: true }, deps));
    expect(got.lines).toEqual([
      'ID     VERSION  MARKET',
      'notes  1.2.0    agentage',
      'hello  1.0.0    acme',
      'bad    -        acme      invalid: agentage.id is hello, not bad',
    ]);
  });

  test('--available: a silent site and a failing market still list the rest', async () => {
    const { repo } = setup();
    const { deps } = listDeps([], {
      ...repo,
      markets: () => [...repo.markets(), { name: 'gone', repo: 'acme/gone', added: 'x' }],
    });
    const down = new CliError('market_unreachable', 'market not reachable: x');
    deps.available.mockResolvedValue({ offered: [], skipped: [], down } as never);
    const got = await output(() => runList({ available: true }, deps));
    expect(got.lines.slice(0, 2)).toEqual(['ID     VERSION  MARKET', 'hello  1.0.0    acme']);
    expect(got.stderr).toContain('market not reachable: x');
    expect(got.stderr).toContain('skipped market gone (acme/gone:');
  });

  test('update moves a repo row to the newest ref; the site market is not asked', async ({
    dir,
  }) => {
    const { r, repo, v1 } = setup();
    dir.write('installation.json', { extensions: [{ id: 'hello', version: v1 }] });
    const next = r.commit(
      'acme/tools',
      { 'hello/package.json': pkgJson('@acme/hello', 'hello', '1.1.0') },
      ['v1.1.0']
    );
    const { host, deps } = listDeps([marketRow('hello', '1.0.0')], repo);
    const market = vi.fn(() => noSite);
    const got = await output(() => runUpdate({}, { ...deps, market }));
    const to = repoVersion('1.1.0', 'acme', next);
    expect(host.change).toHaveBeenCalledWith('hello', { version: to });
    expect(got.lines).toEqual([`hello ${shortVersion(v1)} to ${shortVersion(to)}`]);
  });

  test('a removed market: update says so and changes nothing', async ({ dir }) => {
    const { repo, v1 } = setup();
    dir.write('installation.json', { extensions: [{ id: 'hello', version: v1 }] });
    const { host, deps } = listDeps([marketRow('hello', '1.0.0')], { ...repo, markets: () => [] });
    const got = await output(() => runUpdate({}, deps));
    expect(got.stderr).toContain('hello: the market acme is gone; 1.0.0 (acme ');
    expect(host.change).not.toHaveBeenCalled();
  });
});
