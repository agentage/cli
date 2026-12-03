import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildEnv, buildPlan, npmStep, runBuild, type NpmStep } from './repo-build.js';

const ok = { code: 0, stdout: '', stderr: '' };

const folder = (pkg: Record<string, unknown>, lock = false): string => {
  const dir = mkdtempSync(join(tmpdir(), 'agentage-build-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg));
  if (lock) writeFileSync(join(dir, 'package-lock.json'), '{}');
  return dir;
};

describe('buildPlan', () => {
  it('a build script: npm ci with scripts (install with no lock), then npm run build', () => {
    const pkg = { scripts: { build: 'tsc' }, devDependencies: { typescript: '5' } };
    expect(buildPlan(pkg, true)).toEqual([['ci'], ['run', 'build']]);
    expect(buildPlan(pkg, false)).toEqual([['install'], ['run', 'build']]);
  });

  it('a build script and no dependency: only the build', () => {
    expect(buildPlan({ scripts: { build: 'node build.js' } }, false)).toEqual([['run', 'build']]);
  });

  it('no build script: the runtime dependencies with no script, or nothing at all', () => {
    const pkg = { dependencies: { zod: '4' }, scripts: { postinstall: 'evil' } };
    expect(buildPlan(pkg, true)).toEqual([['ci', '--ignore-scripts', '--omit=dev']]);
    expect(buildPlan({ devDependencies: { x: '1' } }, false)).toEqual([]);
    expect(buildPlan({}, false)).toEqual([]);
  });
});

describe('buildEnv', () => {
  it('gives the build no token: not the cli one, not GitHub one, not git env config', () => {
    const env = buildEnv({
      PATH: '/bin',
      AGENTAGE_TOKEN: 'a',
      GH_TOKEN: 'b',
      GITHUB_TOKEN: 'c',
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_VALUE_0: 'Authorization: x',
    });
    expect(env).toEqual({ PATH: '/bin' });
  });
});

describe('runBuild', () => {
  it('runs each step in the folder within one bound', async () => {
    const dir = folder({ scripts: { build: 'x' }, dependencies: { a: '1' } }, true);
    const step = vi.fn<NpmStep>(async () => ok);
    await runBuild(dir, step);
    expect(step.mock.calls.map(([args, cwd]) => [args, cwd])).toEqual([
      [['ci'], dir],
      [['run', 'build'], dir],
    ]);
  });

  it("a failed step throws npm's last lines, the token hidden", async () => {
    const dir = folder({ scripts: { build: 'x' } });
    vi.stubEnv('GH_TOKEN', 'ghp_hidden');
    const step: NpmStep = async () => ({ code: 2, stdout: 'line 1', stderr: 'boom ghp_hidden' });
    await expect(runBuild(dir, step)).rejects.toThrow(
      'npm run build failed (exit 2)\nline 1\nboom ***'
    );
    vi.unstubAllEnvs();
  });

  it('npmStep runs the real npm in the folder', async () => {
    const dir = folder({ name: 'x', version: '1.0.0', scripts: { build: 'node -e "1"' } });
    const res = await npmStep()(['run', 'build'], dir, 60_000);
    expect(res.code).toBe(0);
  });
});
