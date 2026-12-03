import { existsSync, readFileSync } from 'node:fs';
import { describe, expect } from 'vitest';
import { cacheDir } from '../../lib/market/repo-cache.js';
import { readMarkets } from '../../lib/market/repo-markets-file.js';
import { output, test } from '../../test/config-dir.js';
import { manifest, pkgJson, remotes } from '../../test/git-repos.js';
import { BUILD_NOTE, runMarketAdd, runMarketList, runMarketRemove } from './market.js';

const TOKEN = 'ghp_neverwritten0123';

const setup = () => {
  const r = remotes({ GH_TOKEN: TOKEN });
  r.commit('acme/tools', {
    'agentage-market.json': manifest('acme', [{ id: 'hello', path: 'hello' }]),
    'hello/package.json': pkgJson('@acme/hello', 'hello'),
  });
  r.commit('acme/fork', { 'agentage-market.json': manifest('acme', []) });
  r.commit('acme/empty', { 'README.md': 'x' });
  r.commit('acme/bad', { 'agentage-market.json': '{"version":1,"name":"Bad"}' });
  const deps = { git: r.git, now: () => new Date('2026-12-01T00:00:00Z') };
  return { r, deps };
};

describe('extension market add', () => {
  test('clones the repo, names the market by its manifest, says builds run here', async ({
    dir,
  }) => {
    const { deps } = setup();
    const got = await output(() => runMarketAdd({ repo: 'acme/tools.git' }, deps));
    expect(got.lines).toEqual(['market acme acme/tools: 1 extensions']);
    expect(got.stderr).toBe(BUILD_NOTE);
    expect(readMarkets()).toEqual([
      { name: 'acme', repo: 'acme/tools', added: '2026-12-01T00:00:00.000Z' },
    ]);
    const files = [dir.at('markets.json'), `${cacheDir('acme/tools')}/config`];
    for (const file of files) expect(readFileSync(file, 'utf8')).not.toContain(TOKEN);
  });

  test('the same repo again changes nothing', async () => {
    const { deps } = setup();
    await output(() => runMarketAdd({ repo: 'acme/tools' }, deps));
    const again = await output(() => runMarketAdd({ repo: 'acme/tools' }, deps));
    expect(again.lines).toEqual(['market acme acme/tools: 1 extensions (already added)']);
    expect(readMarkets()).toHaveLength(1);
  });

  test('a second repo with the same name is refused naming the first; nothing written', async () => {
    const { deps } = setup();
    await output(() => runMarketAdd({ repo: 'acme/tools' }, deps));
    const got = await output(() => runMarketAdd({ repo: 'acme/fork' }, deps));
    expect(got.error).toBe('the market name acme is taken by acme/tools; nothing added');
    expect(readMarkets()).toHaveLength(1);
    expect(existsSync(cacheDir('acme/fork'))).toBe(false);
  });

  test.each([
    ['acme/empty', 'no_manifest'],
    ['acme/bad', 'invalid_manifest'],
    ['acme/missing', 'market_failed'],
    ['not a repo', 'invalid_argument'],
    ['-x/y', 'invalid_argument'],
  ])('%s is %s, and leaves no clone and no row', async (repo, code) => {
    const { deps } = setup();
    const got = await output(() => runMarketAdd({ repo }, deps));
    expect(got.code).toBe(code);
    expect(readMarkets()).toEqual([]);
    if (code !== 'invalid_argument') expect(existsSync(cacheDir(repo))).toBe(false);
  });
});

describe('extension market list and remove', () => {
  test('list: name, repo and the count at the last fetch, with no network', async () => {
    const { deps } = setup();
    expect((await output(() => runMarketList({}, deps))).lines).toEqual(['no repo markets']);
    await output(() => runMarketAdd({ repo: 'acme/tools' }, deps));
    const got = await output(() => runMarketList({}, deps));
    expect(got.lines).toEqual(['NAME  REPO        EXTENSIONS', 'acme  acme/tools  1']);
  });

  test('remove forgets the row and the clone; an unknown name is not_installed', async () => {
    const { deps } = setup();
    await output(() => runMarketAdd({ repo: 'acme/tools' }, deps));
    const got = await output(() => runMarketRemove({ name: 'acme' }));
    expect(got.lines).toEqual(['removed market acme (acme/tools); its installed extensions stay']);
    expect(readMarkets()).toEqual([]);
    expect(existsSync(cacheDir('acme/tools'))).toBe(false);
    expect((await output(() => runMarketRemove({ name: 'acme' }))).code).toBe('not_installed');
  });
});
