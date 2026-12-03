import { describe, expect, vi } from 'vitest';
import { CliError } from '../../lib/json-output.js';
import { repoVersion } from '../../lib/market/repo-version.js';
import { output, test } from '../../test/config-dir.js';
import { fakeHost, marketRow } from '../../test/host.js';
import { manifest, pkgJson, remotes } from '../../test/git-repos.js';
import { runInstall } from './lifecycle.js';
import { runUpdate } from './lifecycle-list.js';
import { repoMoves } from './lifecycle-repo.js';

const market = (version: string) => {
  const r = remotes();
  const commit = r.commit(
    'acme/tools',
    {
      'agentage-market.json': manifest('acme', [{ id: 'hello', path: 'hello' }]),
      'hello/package.json': pkgJson('@acme/hello', 'hello', version),
    },
    [`v${version}`]
  );
  const repo = { git: r.git, markets: () => [{ name: 'acme', repo: 'acme/tools', added: 'now' }] };
  return { repo, newest: repoVersion(version, 'acme', commit) };
};

describe('update of a repo row moves only forward', () => {
  test('the newest tag older than the installed version: no move, and it says why', async ({
    dir,
  }) => {
    const { repo } = market('1.0.0');
    const installed = repoVersion('1.2.0', 'acme', 'a'.repeat(40));
    dir.write('installation.json', { extensions: [{ id: 'hello', version: installed }] });
    let moves: Awaited<ReturnType<typeof repoMoves>> | null = null;
    const got = await output(async () => {
      moves = await repoMoves([marketRow('hello', '1.2.0')], repo);
    });
    expect(moves).toEqual({ moves: [], failed: [] });
    expect(got.stderr).toBe(
      'hello: the newest ref of acme is 1.0.0, older than the installed 1.2.0; it stays'
    );
  });

  test('a newer version, or the same version at another commit, moves', async ({ dir }) => {
    const { repo, newest } = market('1.0.0');
    for (const from of [
      repoVersion('0.9.0', 'acme', 'a'.repeat(40)),
      repoVersion('1.0.0', 'acme', 'b'.repeat(40)),
    ]) {
      dir.write('installation.json', { extensions: [{ id: 'hello', version: from }] });
      const got = await repoMoves([marketRow('hello', '1.0.0')], repo);
      expect(got.moves).toEqual([{ id: 'hello', from, to: newest }]);
    }
  });
});

// Like the real openMarket: the outage shows only after a lookup ran.
const downSite = () => {
  const down = new CliError('market_unreachable', 'cannot reach https://agentage.io');
  let asked = false;
  const latest = vi.fn(async () => {
    asked = true;
    return null;
  });
  return { latest, site: { latest, down: () => (asked ? down : null) } };
};

describe('update with the site market down', () => {
  test('a repo row still moves; the site code ends the run', async ({ dir }) => {
    const { repo, newest } = market('1.0.0');
    const from = repoVersion('0.9.0', 'acme', 'a'.repeat(40));
    dir.write('installation.json', {
      extensions: [
        { id: 'hello', version: from },
        { id: 'probe', version: '0.6.2' },
      ],
    });
    const fake = fakeHost([marketRow('hello', '0.9.0'), marketRow('probe', '0.6.2')]);
    const { latest, site } = downSite();
    const deps = { ...fake.deps, available: vi.fn(), npmNewest: vi.fn(), repo };
    const got = await output(() => runUpdate({}, { ...deps, market: () => site }));
    expect(latest).toHaveBeenCalledWith('probe');
    expect(fake.host.change).toHaveBeenCalledTimes(1);
    expect(fake.host.change).toHaveBeenCalledWith('hello', { version: newest });
    expect(got).toMatchObject({ code: 'market_unreachable' });
    expect(got.error).toContain('cannot reach https://agentage.io');
  });

  test('a failing repo row too makes it extension_failed', async ({ dir }) => {
    const { repo } = market('1.0.0');
    const from = repoVersion('0.9.0', 'acme', 'a'.repeat(40));
    dir.write('installation.json', {
      extensions: [
        { id: 'hello', version: from },
        { id: 'probe', version: '0.6.2' },
      ],
    });
    const fake = fakeHost([marketRow('hello', '0.9.0'), marketRow('probe', '0.6.2')]);
    const { latest, site } = downSite();
    const broken = { ...repo, git: vi.fn().mockRejectedValue(new Error('git is broken')) };
    const deps = { ...fake.deps, available: vi.fn(), npmNewest: vi.fn(), repo: broken };
    const got = await output(() => runUpdate({}, { ...deps, market: () => site }));
    expect(latest).toHaveBeenCalledWith('probe');
    expect(got).toMatchObject({ code: 'extension_failed' });
  });
});

describe('a bare install of an installed id with a repo market configured', () => {
  test('answers already installed with no network: the site and the market are not asked', async ({
    dir,
  }) => {
    const { repo } = market('1.0.0');
    dir.write('installation.json', { extensions: [{ id: 'probe', version: '0.6.2' }] });
    const fake = fakeHost([marketRow('probe', '0.6.2')]);
    const git = vi.fn(repo.git);
    const siteKnows = vi.fn(async () => {
      throw new CliError('market_unreachable', 'cannot reach https://agentage.io');
    });
    const deps = { ...fake.deps, repo: { repo: { ...repo, git }, siteKnows } };
    const got = await output(() => runInstall({ name: 'probe' }, deps));
    expect(got.lines).toEqual(['probe 0.6.2 running (already installed)']);
    expect(siteKnows).not.toHaveBeenCalled();
    expect(git).not.toHaveBeenCalled();
  });
});
