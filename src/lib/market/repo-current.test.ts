import { describe, expect } from 'vitest';
import { test } from '../../test/config-dir.js';
import { manifest, remotes } from '../../test/git-repos.js';
import { commitOf, CURRENT, syncRepo } from './repo-cache.js';

describe('the last good ref', () => {
  test('a new commit with a bad or no manifest fails the sync and keeps CURRENT where it was', async () => {
    const r = remotes();
    const good = r.commit('acme/tools', { 'agentage-market.json': manifest('acme', []) });
    await syncRepo(r.git, 'acme/tools');
    r.commit('acme/tools', { 'agentage-market.json': '{"version":2}' });
    await expect(syncRepo(r.git, 'acme/tools')).rejects.toMatchObject({ code: 'invalid_manifest' });
    expect(await commitOf(r.git, 'acme/tools', CURRENT)).toBe(good);
    r.commit('acme/tools', { 'agentage-market.json': 'not json' });
    await expect(syncRepo(r.git, 'acme/tools')).rejects.toMatchObject({ code: 'invalid_manifest' });
    expect(await commitOf(r.git, 'acme/tools', CURRENT)).toBe(good);
    const fixed = r.commit('acme/tools', { 'agentage-market.json': manifest('acme', []) });
    await syncRepo(r.git, 'acme/tools');
    expect(await commitOf(r.git, 'acme/tools', CURRENT)).toBe(fixed);
  });
});
