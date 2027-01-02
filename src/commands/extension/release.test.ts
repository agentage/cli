import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateManifest } from '@agentage/extension/tool';
import { describe, expect } from 'vitest';
import { output, test } from '../../test/config-dir.js';
import type { KitTool } from './kit-tool.js';
import type { Exec, Ran } from './release-guard.js';
import { runExtensionRelease } from './release.js';

const SHA = 'a'.repeat(40);
const NAME = '@agentage/extension-probe';
const ENV = { GITHUB_REF_NAME: 'v0.1.0', GITHUB_SHA: SHA, GITHUB_REPOSITORY: 'agentage/probe' };

interface World {
  id?: string;
  npm?: string;
  offMaster?: boolean;
  record?: boolean;
  release?: boolean;
  onNpm?: string[];
  publishDenied?: boolean;
  stageFails?: boolean;
  uploadFails?: boolean;
  failUploadOf?: string;
  viewFails?: string;
  publishTimesOut?: boolean;
  private?: boolean;
  pagesOnly?: boolean;
  /** The package opts in, and GitHub names its repo private. */
  privateRepo?: boolean;
}

const ran = (ok: boolean, text = ''): Ran =>
  ok ? { ok, out: text, err: '' } : { ok, out: '', err: text };

// git, gh, docker and npm as a tag push sees them; every call is logged.
const world =
  (w: World, calls: string[], seen: string[]): Exec =>
  async (cmd, args, env = {}) => {
    const call = [cmd, ...args].join(' ');
    calls.push(call);
    for (const name of Object.keys(env)) seen.push(`${cmd} ${name}`);
    if (call.startsWith('git merge-base')) return ran(!w.offMaster);
    if (call.startsWith('gh api repos/')) return ran(true, `${Boolean(w.privateRepo)}\n`);
    if (call.startsWith('gh release download'))
      return w.record
        ? ran(true, JSON.stringify({ commit: SHA }))
        : ran(false, 'release not found');
    if (call.startsWith('gh release view')) return ran(Boolean(w.release));
    if (call.startsWith('gh release upload') || call.startsWith('gh release create'))
      return ran(!w.uploadFails && !(w.failUploadOf && call.includes(w.failUploadOf)), 'HTTP 403');
    if (cmd === 'docker') return ran(false, 'manifest unknown');
    if (call === 'npm --version') return ran(true, `${w.npm ?? '11.7.0'}\n`);
    if (args[0] === 'view' && w.viewFails) return ran(false, w.viewFails);
    if (args[0] === 'view')
      return (w.onNpm ?? []).includes(args[1] ?? '') ? ran(true, '0.1.0\n') : ran(false, 'E404');
    if (args[0] === 'publish' && w.publishTimesOut) return ran(false, 'timed out after 300 s');
    if (args[0] === 'publish') return ran(!w.publishDenied, 'E404 Not Found - PUT');
    if (args[0] === 'stage') return ran(!w.stageFails, 'E403 Forbidden');
    return ran(true);
  };

// A committed checkout with no .gitignore: build refuses a dirty tree before the kit runs.
const checkout = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'agentage-release-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x');
  return dir;
};

const release = async (w: World = {}, env: Record<string, string> = ENV) => {
  const calls: string[] = [];
  const seen: string[] = [];
  const unbounded: string[] = [];
  const bounds: string[] = [];
  const dir = checkout();
  const parts = w.pagesOnly
    ? { pages: true }
    : { pages: true, api: true, mcp: false, store: 'postgres' };
  const optIn = { publishConfig: { access: 'public' }, agentagePublishFromPrivateRepo: true };
  const manifest = validateManifest({
    name: NAME,
    version: '0.1.0',
    engines: { agentage: '^0.5' },
    agentage: { id: w.id ?? 'probe', parts },
    ...(w.private ? { private: true } : {}),
  });
  const pkg = { ...manifest, ...(w.privateRepo ? optIn : {}) };
  const tool: Partial<KitTool> = {
    readManifest: async () => pkg,
    // Each compile cleans dist/ (a build script may), then the kit writes this build's record.
    build: async (opts) => (
      rmSync(join(dir, 'dist'), { recursive: true, force: true }),
      mkdirSync(join(dir, 'dist'), { recursive: true }),
      writeFileSync(
        join(dir, 'dist', opts?.container ? 'agentage-container.json' : 'agentage-extension.json'),
        opts?.container ? '{"one":1}' : '{"parts":1}'
      ),
      calls.push(`build push=${String(opts?.push)}${opts?.container ? ' container' : ''}`),
      { id: 'probe', version: '0.1.0', commit: SHA, buildTime: '', images: [] }
    ),
    buildLines: () => ['api ghcr.io/agentage/probe-api:0.1.0 sha256:bbbbbbbb pushed'],
  };
  const deps = {
    exec: (_dir: string, seconds = 0): Exec => {
      const run = world(w, calls, seen);
      return (cmd, args, env) => {
        if (!seconds) unbounded.push(cmd);
        bounds.push(`${cmd} ${args[0] ?? ''} ${seconds}`);
        return run(cmd, args, env);
      };
    },
    tool: async () => tool as KitTool,
    env: { ...env },
  };
  let result: unknown;
  const printed = await output(async () => {
    result = await runExtensionRelease({ dir }, deps);
  });
  return { ...printed, result, calls, seen, unbounded, bounds, env: deps.env, dir };
};

describe('extension release', () => {
  test('a new version: preflight, guard, build --push, a new release with the record, npm publish', async () => {
    const run = await release();
    expect(run.error).toBeNull();
    expect(run.lines).toEqual([
      'PASS id: probe is not the template',
      `PASS master: ${SHA} is on master`,
      'PASS tag: v0.1.0 is the package.json version',
      'PASS npm: npm 11.7.0',
      'PASS guard: v0.1.0 has no record and no image: build',
      'api ghcr.io/agentage/probe-api:0.1.0 sha256:bbbbbbbb pushed',
      'api ghcr.io/agentage/probe-api:0.1.0 sha256:bbbbbbbb pushed',
      'PASS record: agentage-container.json, agentage-extension.json attached to release v0.1.0',
      `PASS npm: ${NAME}@0.1.0 published`,
    ]);
    expect(run.calls.filter((c) => c.startsWith('docker'))).toEqual([
      'docker manifest inspect ghcr.io/agentage/probe-pages:0.1.0',
      'docker manifest inspect ghcr.io/agentage/probe-api:0.1.0',
      'docker manifest inspect ghcr.io/agentage/probe:0.1.0',
    ]);
    expect(run.result).toEqual({
      id: 'probe',
      version: '0.1.0',
      tag: 'v0.1.0',
      built: true,
      published: true,
    });
    const builds = run.calls.filter((c) => c.startsWith('build') || /^gh release (c|u)/.test(c));
    expect(builds).toEqual([
      'build push=true',
      'build push=true container',
      'gh release create v0.1.0 dist/agentage-container.json --title v0.1.0 --notes Images by digest: agentage-container.json, agentage-extension.json -R agentage/probe',
      'gh release upload v0.1.0 dist/agentage-extension.json -R agentage/probe',
    ]);
    expect(run.calls).toContain('npm publish --access public --provenance --ignore-scripts');
  });

  test('both records are on disk at attach time, though the second compile cleaned dist/', async () => {
    const { dir, error } = await release();
    expect(error).toBeNull();
    expect(readFileSync(join(dir, 'dist', 'agentage-extension.json'), 'utf8')).toBe('{"parts":1}');
    expect(readFileSync(join(dir, 'dist', 'agentage-container.json'), 'utf8')).toBe('{"one":1}');
  });

  test('a tag that already has a release gets the records uploaded to it', async () => {
    const run = await release({ release: true });
    const uploads = run.calls.filter((c) => c.startsWith('gh release upload'));
    expect(uploads).toEqual([
      'gh release upload v0.1.0 dist/agentage-container.json -R agentage/probe',
      'gh release upload v0.1.0 dist/agentage-extension.json -R agentage/probe',
    ]);
  });

  test('the part record goes up last, so a failed container upload leaves no record', async () => {
    const run = await release({ release: true, failUploadOf: 'agentage-container.json' });
    expect(run.error).toContain('FAIL record:');
    const sent = run.calls.filter((c) => c.startsWith('gh release upload'));
    expect(sent).toEqual([
      'gh release upload v0.1.0 dist/agentage-container.json -R agentage/probe',
    ]);
    expect(run.calls.some((c) => c.startsWith('npm publish'))).toBe(false);
  });

  test('an id ending in a part name is refused before any push', async () => {
    const run = await release({ id: 'market-api' });
    expect(run.error).toContain('FAIL id: market-api ends in a part name');
    expect(run.calls.some((c) => c.startsWith('build') || c.startsWith('docker'))).toBe(false);
  });

  test('a package with no server part has no one image: part images and one record', async () => {
    const run = await release({ pagesOnly: true });
    expect(run.error).toBeNull();
    expect(run.calls.filter((c) => c.startsWith('build'))).toEqual(['build push=true']);
    expect(run.calls.filter((c) => c.startsWith('docker'))).toEqual([
      'docker manifest inspect ghcr.io/agentage/probe-pages:0.1.0',
    ]);
    expect(run.lines).toContain('PASS record: agentage-extension.json attached to release v0.1.0');
  });

  test('a re-run of a released commit keeps the images and record and only retries npm', async () => {
    const run = await release({ record: true, onNpm: [`${NAME}@0.1.0`] });
    expect(run.error).toBeNull();
    expect(run.lines.slice(-2)).toEqual([
      'PASS guard: v0.1.0 is released: npm only',
      `PASS npm: ${NAME}@0.1.0 is already on npm`,
    ]);
    expect(
      run.calls.filter(
        (c) =>
          c.startsWith('build') || c.startsWith('gh release upload') || c.startsWith('npm publish')
      )
    ).toEqual([]);
  });

  test('a private package skips npm entirely, the record is still attached', async () => {
    const run = await release({ private: true });
    expect(run.error).toBeNull();
    expect(run.lines.at(-1)).toBe('PASS npm: private package, not published');
    expect(run.lines).not.toContain('PASS npm: npm 11.7.0');
    expect(run.calls.some((c) => c.startsWith('gh release create'))).toBe(true);
    expect(run.calls.filter((c) => c.startsWith('npm'))).toEqual([]);
  });

  test('a re-run of a released private package is a no-op PASS', async () => {
    const run = await release({ private: true, record: true });
    expect(run.error).toBeNull();
    expect(run.lines.slice(-2)).toEqual([
      'PASS guard: v0.1.0 is released',
      'PASS npm: private package, not published',
    ]);
    expect(run.calls.filter((c) => /^(npm|build|gh release (upload|create))/.test(c))).toEqual([]);
  });

  test('the starting point (id template) never releases', async () => {
    const run = await release({ id: 'template' });
    expect(run.error).toBe(
      'FAIL id: this repo is the starting point for extensions: create one, release that'
    );
    expect(run.calls).toEqual([]);
    expect(run.code).toBe('release_refused');
  });

  test('refuses a commit not on master, a tag that is not the version, and an npm without OIDC', async () => {
    expect((await release({ offMaster: true })).error).toBe(`FAIL master: ${SHA} is not on master`);
    const moved = await release({}, { ...ENV, GITHUB_REF_NAME: 'v0.2.0' });
    expect(moved.error).toBe(
      'FAIL tag: v0.2.0 is not v0.1.0, the package.json version; tag the commit that sets it'
    );
    const old = await release({ npm: '10.9.2' });
    expect(old.error).toBe('FAIL npm: npm 10.9.2 cannot publish with OIDC: needs npm >= 11.5.1');
    expect(old.calls.some((c) => c.startsWith('gh'))).toBe(false);
  });

  test('names the missing input instead of guessing it', async () => {
    const run = await release(
      {},
      { GITHUB_REF_NAME: 'v0.1.0', GITHUB_REPOSITORY: 'agentage/probe' }
    );
    expect(run.error).toBe('FAIL inputs: GITHUB_SHA is not set; run it on a tag push');
    expect(run.calls).toEqual([]);
  });

  test('a guard refusal is a FAIL guard line and nothing is built', async () => {
    const run = await release({ record: true }, { ...ENV, GITHUB_SHA: 'b'.repeat(40) });
    expect(run.error).toMatch(/^FAIL guard: v0\.1\.0 was released from a+, not b+/);
    expect(run.calls).not.toContain('build push=true');
  });

  test('a failed upload of the record stops before npm', async () => {
    const run = await release({ uploadFails: true });
    expect(run.error).toBe('FAIL record: HTTP 403');
    expect(run.calls.some((c) => c.startsWith('npm publish'))).toBe(false);
  });

  test('a v* tag of an opted-in package in a private repo publishes without provenance', async () => {
    const run = await release({ privateRepo: true });
    expect(run.calls).toContain('npm publish --access public --provenance=false --ignore-scripts');
    expect(run.lines.at(-1)).toBe(
      `PASS npm: ${NAME}@0.1.0 published without provenance (private repository)`
    );
  });

  test('a direct publish that is not authorized is staged for approval', async () => {
    const run = await release({ publishDenied: true });
    expect(run.lines.at(-1)).toBe(
      `PASS npm: ${NAME}@0.1.0 staged for approval (direct publish not authorized: no validated trusted publisher)`
    );
    expect(run.calls).toContain('npm stage publish --access public --provenance --ignore-scripts');
    expect((await release({ publishDenied: true, stageFails: true })).error).toBe(
      'FAIL npm: E403 Forbidden'
    );
  });

  test('NPM_TOKEN stages the first publish of a new name; the token never lands on disk', async () => {
    const run = await release({}, { ...ENV, NPM_TOKEN: 'npm_secret' });
    expect(run.lines.at(-1)).toBe(
      `PASS npm: ${NAME}@0.1.0 staged for approval (a new name has no trusted publisher)`
    );
    const stage = run.calls.find((c) => c.startsWith('npm stage publish')) ?? '';
    const config = stage.split(' --userconfig ')[1] ?? '';
    expect(readFileSync(config, 'utf8')).toBe('//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n');
    expect(run.calls.some((c) => c.startsWith('npm publish'))).toBe(false);
  });

  test('NPM_TOKEN with a name already on npm publishes directly', async () => {
    const run = await release({ onNpm: [NAME] }, { ...ENV, NPM_TOKEN: 'npm_secret' });
    expect(run.lines.at(-1)).toBe(`PASS npm: ${NAME}@0.1.0 published`);
  });

  test('GH_TOKEN reaches gh only and NPM_TOKEN npm only; both leave the environment', async () => {
    const run = await release(
      { publishDenied: true },
      { ...ENV, GH_TOKEN: 'gh_x', NPM_TOKEN: 'npm_x' }
    );
    expect(run.error).toBeNull();
    expect([...new Set(run.seen)].sort()).toEqual(['gh GH_TOKEN', 'npm NPM_TOKEN']);
    expect(run.env).not.toHaveProperty('GH_TOKEN');
    expect(run.env).not.toHaveProperty('NPM_TOKEN');
    const fallback = await release({}, { ...ENV, GITHUB_TOKEN: 'gh_y' });
    expect([...new Set(fallback.seen)]).toEqual(['gh GH_TOKEN']);
  });

  test('every git, gh and npm call is bounded by --timeout', async () => {
    expect((await release({ release: true })).unbounded).toEqual([]);
  });

  test('a registry that cannot answer stops before any publish', async () => {
    for (const env of [ENV, { ...ENV, NPM_TOKEN: 'npm_x' }]) {
      const run = await release({ viewFails: 'npm error code E503' }, env);
      expect(run.error).toBe(
        `FAIL npm: cannot tell whether ${NAME}@0.1.0 is on npm: npm error code E503`
      );
      expect(run.calls.some((c) => /^npm (stage )?publish/.test(c))).toBe(false);
    }
  });

  test('npm publish has its own 300 s bound, every other call the --timeout', async () => {
    const { bounds } = await release({ publishDenied: true });
    expect(bounds.filter((b) => b.endsWith(' 300'))).toEqual(['npm publish 300', 'npm stage 300']);
    expect(bounds.filter((b) => !b.endsWith(' 300')).every((b) => b.endsWith(' 60'))).toBe(true);
  });

  test('a publish killed by its bound stops there, never stages', async () => {
    const run = await release({ publishTimesOut: true });
    expect(run.error).toBe(
      `FAIL npm: publish of ${NAME}@0.1.0 timed out after 300 s; re-run the release: it reads "already on npm" if the upload landed`
    );
    expect(run.calls.some((c) => c.startsWith('npm stage'))).toBe(false);
  });
});
