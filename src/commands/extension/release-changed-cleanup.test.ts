import { describe, expect } from 'vitest';
import { test } from '../../test/config-dir.js';
import { ciClone, makeRepo, release, REPO, writeExtension } from '../../test/release-repo.js';
import type { World } from '../../test/release-repo.js';

const TAG = 'probe@2026.1122.1';
const IMAGE = 'ghcr.io/agentage/probe-pages:2026.1122.1';

const probe = () => {
  const repo = makeRepo();
  writeExtension(repo, 'extensions/probe', 'probe');
  repo.commit('one');
  return repo;
};

const deletes = (calls: string[]) => calls.filter((c) => c.includes('DELETE'));
const cleanups = (lines: string[]) => lines.filter((l) => l.includes(' cleanup: '));
const deleteOf = (tag: string) => `gh api -X DELETE repos/${REPO}/git/refs/tags/${tag}`;

// The image step breaks after the guard; `during` plays what reached GitHub or the registry first.
const failingBuild = (w: World = {}, during: () => void = () => undefined, repo = probe()) =>
  release(
    { dir: ciClone(repo), w },
    {
      build: async () => {
        during();
        throw new Error('docker broke');
      },
    }
  );

describe('extension release --changed: the tag of a failed run', () => {
  test('a failed image step deletes the tag of this run and keeps its own error', async () => {
    const run = await failingBuild();
    expect(run.error).toBe('probe: docker broke');
    expect(run.lines).toContain(`PASS tag: ${TAG} created on ${run.sha}`);
    expect(deletes(run.calls)).toEqual([deleteOf(TAG)]);
    expect(cleanups(run.lines)).toEqual([
      `PASS cleanup: ${TAG} deleted: this run made it, it has no record and no image`,
    ]);
  });

  test('a tag with an image stays: a push landed before the build failed', async () => {
    const w: World = {};
    const run = await failingBuild(w, () => (w.images = [IMAGE]));
    expect(run.error).toBe('probe: docker broke');
    expect(deletes(run.calls)).toEqual([]);
    expect(cleanups(run.lines)).toEqual([
      `FAIL cleanup: ${TAG} stays: ${IMAGE} is already pushed but ${TAG} has no record; release a new version`,
    ]);
  });

  test('an image from before the build: the guard refuses, the tag stays', async () => {
    const run = await release({ dir: ciClone(probe()), w: { images: [IMAGE] } });
    expect(run.error).toContain(`probe: FAIL guard: ${IMAGE} is already pushed`);
    expect(run.calls.some((c) => c.startsWith('build') || c.includes('DELETE'))).toBe(false);
    expect(cleanups(run.lines)).toHaveLength(1);
    expect(cleanups(run.lines)[0]).toContain(`FAIL cleanup: ${TAG} stays: ${IMAGE}`);
  });

  test('a tag with a record stays', async () => {
    const w: World = {};
    const run = await failingBuild(w, () => (w.records = { [TAG]: 'c'.repeat(40) }));
    expect(deletes(run.calls)).toEqual([]);
    expect(cleanups(run.lines)).toEqual([`FAIL cleanup: ${TAG} stays: ${TAG} has its record`]);
  });

  test('a record check that cannot answer keeps the tag', async () => {
    const w: World = {};
    const run = await failingBuild(w, () => (w.downloadFails = 'HTTP 502'));
    expect(deletes(run.calls)).toEqual([]);
    expect(cleanups(run.lines)[0]).toContain('cannot tell whether');
  });

  test('a delete that GitHub refuses prints FAIL; the build error is still the one reported', async () => {
    const run = await failingBuild({ deleteFails: 'HTTP 403' });
    expect(run.error).toBe('probe: docker broke');
    expect(cleanups(run.lines)).toEqual([`FAIL cleanup: ${TAG} stays: HTTP 403`]);
  });

  test('an npm failure keeps the tag: npm may hold the version', async () => {
    const run = await release({ dir: ciClone(probe()), w: { npmFails: 'E403' } });
    expect(run.error).toBe('probe: FAIL npm: E403');
    expect(deletes(run.calls)).toEqual([]);
  });
});

describe('extension release --changed: a tag from before the run', () => {
  test('a resumed tag is never deleted when its build fails', async () => {
    const repo = probe();
    repo.tag(TAG);
    const refAt = repo.git('rev-parse', 'HEAD');
    const w = { refFails: 'Reference already exists (HTTP 422)', refAt };
    const run = await failingBuild(w, undefined, repo);
    expect(run.error).toBe('probe: docker broke');
    expect(run.lines).toContain(`PASS tag: ${TAG} is on ${refAt}`);
    expect(deletes(run.calls)).toEqual([]);
  });

  test('older tags with no record are not touched: only the new tag goes', async () => {
    const repo = probe();
    repo.tag(TAG);
    repo.write('extensions/probe/index.js', 'two\n');
    repo.commit('two');
    const run = await failingBuild({}, undefined, repo);
    expect(deletes(run.calls)).toEqual([deleteOf('probe@2026.1122.2')]);
  });
});
