import { existsSync } from 'node:fs';
import { describe, expect } from 'vitest';
import { test } from '../../test/config-dir.js';
import { manifest, remotes } from '../../test/git-repos.js';
import { cacheDir, syncLocked, syncRepo, withCloneLock } from './repo-cache.js';
import { type Git } from './repo-git.js';

// git as given, counting the runs in flight at once that write the clone.
const counted = (git: Git) => {
  const seen = { now: 0, most: 0 };
  const run: Git = async (args, extra) => {
    const writes = args.includes('init') || args.includes('fetch');
    if (writes) seen.most = Math.max(seen.most, ++seen.now);
    try {
      if (writes) await new Promise((r) => setTimeout(r, 50));
      return await git(args, extra);
    } finally {
      if (writes) seen.now--;
    }
  };
  return { run, seen };
};

describe('the clone lock', () => {
  test('two syncs of one repo at once run one after the other; the lock sits beside the clone', async () => {
    const r = remotes();
    const commit = r.commit('acme/tools', { 'agentage-market.json': manifest('acme', []) });
    const { run, seen } = counted(r.git);
    const both = await Promise.all([syncRepo(run, 'acme/tools'), syncRepo(run, 'acme/tools')]);
    expect(both.map((s) => s.commit)).toEqual([commit, commit]);
    expect(seen.most).toBe(1);
    expect(existsSync(`${cacheDir('acme/tools')}.lock`)).toBe(false);
  });

  test('a sync waits while another holds the lock, then runs', async () => {
    const r = remotes();
    r.commit('acme/tools', { 'agentage-market.json': manifest('acme', []) });
    const order: string[] = [];
    const held = withCloneLock('acme/tools', async () => {
      expect(existsSync(`${cacheDir('acme/tools')}.lock`)).toBe(true);
      await new Promise((r) => setTimeout(r, 200));
      order.push('held');
    });
    await new Promise((r) => setTimeout(r, 20));
    const synced = syncRepo(r.git, 'acme/tools').then(() => order.push('synced'));
    await Promise.all([held, synced]);
    expect(order).toEqual(['held', 'synced']);
  });

  test('a first sync whose check fails leaves no clone and no lock', async () => {
    const r = remotes();
    r.commit('acme/tools', { 'agentage-market.json': manifest('acme', []) });
    const refused = withCloneLock('acme/tools', () =>
      syncLocked(r.git, 'acme/tools', async () => {
        throw new Error('not this one');
      })
    );
    await expect(refused).rejects.toThrow('not this one');
    expect(existsSync(cacheDir('acme/tools'))).toBe(false);
    expect(existsSync(`${cacheDir('acme/tools')}.lock`)).toBe(false);
  });
});
