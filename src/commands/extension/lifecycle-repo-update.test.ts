import { describe, expect } from 'vitest';
import { repoVersion } from '../../lib/market/repo-version.js';
import { output, test } from '../../test/config-dir.js';
import { marketRow } from '../../test/host.js';
import { manifest, pkgJson, remotes } from '../../test/git-repos.js';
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
