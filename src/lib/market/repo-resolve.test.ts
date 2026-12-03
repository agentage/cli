import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, vi } from 'vitest';
import { output, test } from '../../test/config-dir.js';
import { manifest, pkgJson, remotes } from '../../test/git-repos.js';
import { cacheDir, commitOf, CURRENT, exportFolder, manifestAt, syncRepo } from './repo-cache.js';
import { offersAt } from './repo-entries.js';
import { readMarkets, writeMarkets, type RepoMarket } from './repo-markets-file.js';
import { qualifiedOf, resolveBare, resolveQualified } from './repo-resolve.js';

const market = (name: string, repo: string): RepoMarket => ({ name, repo, added: 'now' });

const twoMarkets = () => {
  const r = remotes();
  const tools = r.commit(
    'acme/tools',
    {
      'agentage-market.json': manifest('acme', [
        { id: 'hello', path: 'ext/hello' },
        { id: 'twin', path: 'ext/twin' },
        { id: 'wrong', path: 'ext/hello' },
        { id: 'nofolder', path: 'ext/none' },
      ]),
      'ext/hello/package.json': pkgJson('@acme/hello', 'hello', '1.2.0'),
      'ext/twin/package.json': pkgJson('@acme/twin', 'twin'),
    },
    ['v1.2.0']
  );
  const other = r.commit('beta/more', {
    'agentage-market.json': manifest('beta', [{ id: 'twin', path: '.' }]),
    'package.json': pkgJson('@beta/twin', 'twin', '3.0.0'),
  });
  const deps = {
    git: r.git,
    markets: () => [market('acme', 'acme/tools'), market('beta', 'beta/more')],
  };
  return { r, tools, other, deps };
};

describe('repo markets on real git (no network)', () => {
  test('a sync fetches the newest tag into a clone that holds no URL', async () => {
    const { r, tools } = twoMarkets();
    expect(await syncRepo(r.git, 'acme/tools')).toEqual({ ref: 'refs/tags/v1.2.0', commit: tools });
    expect(readFileSync(join(cacheDir('acme/tools'), 'config'), 'utf8')).not.toContain('url');
    expect(await commitOf(r.git, 'acme/tools', CURRENT)).toBe(tools);
    expect(await commitOf(r.git, 'acme/none', CURRENT)).toBeNull();
  });

  test('the token never reaches argv, the clone or its config', async () => {
    const token = 'ghp_argvcheck0123';
    const r = remotes({ GH_TOKEN: token });
    r.commit('acme/tools', { 'agentage-market.json': manifest('acme', []) });
    const seen: string[][] = [];
    const git: typeof r.git = (args, extra) => {
      seen.push([...args, ...Object.values(extra ?? {}).map(String)]);
      return r.git(args, extra);
    };
    const { commit } = await syncRepo(git, 'acme/tools');
    await manifestAt(git, { repo: 'acme/tools', commit });
    expect(seen.flat().some((arg) => arg.includes(token))).toBe(false);
    expect(readFileSync(join(cacheDir('acme/tools'), 'config'), 'utf8')).not.toContain(token);
  });

  test('with no tag the default branch HEAD; a newer commit moves it', async () => {
    const { r, other } = twoMarkets();
    expect((await syncRepo(r.git, 'beta/more')).commit).toBe(other);
    const next = r.commit('beta/more', { 'README.md': 'x' });
    expect(await syncRepo(r.git, 'beta/more')).toEqual({ ref: 'HEAD', commit: next });
  });

  test('a first sync that fails leaves no clone; git says why', async () => {
    const { r } = twoMarkets();
    await expect(syncRepo(r.git, 'acme/missing')).rejects.toThrow('acme/missing:');
    expect(existsSync(cacheDir('acme/missing'))).toBe(false);
  });

  test('each entry with its version, the invalid ones with their problem', async () => {
    const { r, tools, deps } = twoMarkets();
    await syncRepo(r.git, 'acme/tools');
    const offers = await offersAt(r.git, { name: 'acme', repo: 'acme/tools', commit: tools });
    expect(offers.map((o) => [o.id, o.version, o.problem])).toEqual([
      ['hello', `1.2.0+acme.${tools}`, undefined],
      ['twin', `1.0.0+acme.${tools}`, undefined],
      ['wrong', null, 'agentage.id is hello, not wrong'],
      ['nofolder', null, 'ext/none is not a folder of the repo'],
    ]);
    expect(deps.markets()).toHaveLength(2);
  });

  test('a repo with no manifest is no_manifest, and its first sync leaves no clone', async () => {
    const { r } = twoMarkets();
    r.commit('acme/empty', { 'README.md': 'x' });
    const got = await output(() => syncRepo(r.git, 'acme/empty'));
    expect(got.code).toBe('no_manifest');
    expect(existsSync(cacheDir('acme/empty'))).toBe(false);
  });

  test('exportFolder writes the folder of the commit, nothing else', async ({ dir }) => {
    const { r, tools } = twoMarkets();
    await syncRepo(r.git, 'acme/tools');
    const to = dir.at('out/hello');
    await exportFolder(r.git, 'acme/tools', { commit: tools, path: 'ext/hello' }, to);
    expect(JSON.parse(readFileSync(join(to, 'package.json'), 'utf8')).name).toBe('@acme/hello');
    expect(existsSync(join(to, 'agentage-market.json'))).toBe(false);
  });
});

describe('resolve', () => {
  test('acme/hello: the exact version of that market', async () => {
    const { tools, deps } = twoMarkets();
    expect(await resolveQualified(deps, 'acme', 'hello')).toBe(`1.2.0+acme.${tools}`);
    expect(await resolveQualified(deps, 'agentage', 'hello')).toBeNull();
  });

  test('an unknown market, an unknown id or an invalid entry is refused', async () => {
    const { deps } = twoMarkets();
    const why = async (m: string, id: string) =>
      (await output(() => resolveQualified(deps, m, id))).error;
    expect(await why('gamma', 'x')).toContain('no market gamma on this machine');
    expect(await why('acme', 'zzz')).toBe('the market acme has no zzz');
    expect(await why('acme', 'wrong')).toContain('acme/wrong: invalid entry (agentage.id is');
  });

  test('a bare id: the one market that has it; two is refused naming both', async () => {
    const { tools, deps } = twoMarkets();
    const site = vi.fn(async () => false);
    expect(await resolveBare(deps, 'hello', site)).toBe(`1.2.0+acme.${tools}`);
    expect(await resolveBare(deps, 'nobody', site)).toBeNull();
    const twice = await output(() => resolveBare(deps, 'twin', site));
    expect(twice.error).toBe('twin is in more than one market: install acme/twin, beta/twin');
  });

  test('a market that cannot be fetched answers from its last fetch, or not at all', async () => {
    const { r, tools, deps } = twoMarkets();
    await syncRepo(r.git, 'acme/tools');
    const failing: typeof r.git = (args, extra) =>
      args.includes('ls-remote')
        ? Promise.resolve({ code: 128, stdout: '', stderr: 'x' })
        : r.git(args, extra);
    const site = async () => false;
    expect(await resolveBare({ ...deps, git: failing }, 'hello', site)).toBe(`1.2.0+acme.${tools}`);
    const fresh = { ...deps, git: failing, markets: () => [market('new', 'acme/never')] };
    expect(await resolveBare(fresh, 'hello', site)).toBeNull();
  });

  test('the site market wins a bare id it knows; with no repo market nothing is asked', async () => {
    const { deps } = twoMarkets();
    expect(await resolveBare(deps, 'hello', async () => true)).toBeNull();
    const site = vi.fn(async () => false);
    expect(await resolveBare({ ...deps, markets: () => [] }, 'hello', site)).toBeNull();
    expect(site).not.toHaveBeenCalled();
  });

  test('qualifiedOf splits a market name off, never a scope or a path', () => {
    expect(qualifiedOf('acme/hello@1.0.0')).toEqual({ market: 'acme', name: 'hello@1.0.0' });
    expect(qualifiedOf('@agentage/extension-x')).toBeNull();
    expect(qualifiedOf('hello')).toBeNull();
    expect(qualifiedOf('Bad/x')).toBeNull();
  });
});

describe('markets.json', () => {
  test('round-trips the valid rows only; a missing file has none', ({ dir }) => {
    expect(readMarkets()).toEqual([]);
    writeMarkets([market('acme', 'acme/tools')]);
    expect(readMarkets()).toEqual([market('acme', 'acme/tools')]);
    dir.write('markets.json', JSON.stringify({ markets: [{ name: 'x' }, market('b', 'o/r')] }));
    expect(readMarkets()).toEqual([market('b', 'o/r')]);
  });
});
