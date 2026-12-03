import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { messageOf } from '../../lib/json-output.js';
import { cacheDir } from '../../lib/market/repo-cache.js';
import { marketsPath, readMarkets } from '../../lib/market/repo-markets-file.js';
import { output, test } from '../../test/config-dir.js';
import { manifest, remotes } from '../../test/git-repos.js';
import { runMarketAdd, runMarketRemove } from './market.js';

const setup = () => {
  const r = remotes();
  r.commit('acme/tools', { 'agentage-market.json': manifest('acme', []) });
  r.commit('acme/fork', { 'agentage-market.json': manifest('acme', []) });
  r.commit('beta/tools', { 'agentage-market.json': manifest('beta', []) });
  return { git: r.git, now: () => new Date('2026-12-01T00:00:00Z') };
};

describe('markets.json under a lock', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  test('two adds at once both land', async () => {
    const deps = setup();
    await Promise.all([
      runMarketAdd({ repo: 'acme/tools' }, deps),
      runMarketAdd({ repo: 'beta/tools' }, deps),
    ]);
    expect(
      readMarkets()
        .map((m) => m.name)
        .sort()
    ).toEqual(['acme', 'beta']);
  });

  test('two repos that claim one name at once: one lands, the other is refused, its clone gone', async () => {
    const deps = setup();
    const runs = await Promise.allSettled([
      runMarketAdd({ repo: 'acme/tools' }, deps),
      runMarketAdd({ repo: 'acme/fork' }, deps),
    ]);
    expect(readMarkets()).toHaveLength(1);
    const lost = runs.findIndex((r) => r.status === 'rejected');
    expect(messageOf((runs[lost] as PromiseRejectedResult).reason)).toMatch(
      /^the market name acme is taken by acme\/(tools|fork)/
    );
    expect(existsSync(cacheDir(lost === 0 ? 'acme/tools' : 'acme/fork'))).toBe(false);
  });
});

describe('a markets.json with rows this cli cannot read', () => {
  const kept = (text: string) => {
    mkdirSync(dirname(marketsPath()), { recursive: true });
    writeFileSync(marketsPath(), text);
    return () => expect(readFileSync(marketsPath(), 'utf8')).toBe(text);
  };

  test.each([
    ['a hand-edited row', '{"version":1,"markets":[{"name":"Bad Name","repo":"x/y","added":"t"}]}'],
    ['broken JSON', '{"version":1,"markets":['],
  ])('%s: add and remove refuse, naming the file; it stays as it is', async (_name, text) => {
    const deps = setup();
    const same = kept(text);
    const add = await output(() => runMarketAdd({ repo: 'acme/tools' }, deps));
    expect(add.error).toContain(marketsPath());
    expect(existsSync(cacheDir('acme/tools'))).toBe(false);
    const remove = await output(() => runMarketRemove({ name: 'acme' }));
    expect(remove.error).toContain(marketsPath());
    same();
  });
});
