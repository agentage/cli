import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { gitOutcome, outcomeOfBuild, outcomeOfStep } from '../../test/git-deps.js';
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
    expect(env).toEqual({ PATH: '/bin', GIT_TERMINAL_PROMPT: '0' });
  });

  it('drops the ssh agent, every *_TOKEN, secret-like names and AGENTAGE_*; keeps HOME and PATH', () => {
    const env = buildEnv({
      PATH: '/bin',
      HOME: '/home/u',
      SSH_AUTH_SOCK: '/run/agent',
      NPM_TOKEN: 'n',
      NODE_AUTH_TOKEN: 'n',
      CI_JOB_TOKEN: 't',
      AWS_SECRET_ACCESS_KEY: 's',
      OPENAI_API_KEY: 'k',
      DB_PASSWORD: 'p',
      AGENTAGE_CONFIG_DIR: '/c',
      SSH_ASKPASS: '/x',
      LANG: 'C',
    });
    expect(env).toEqual({ PATH: '/bin', HOME: '/home/u', LANG: 'C', GIT_TERMINAL_PROMPT: '0' });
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

  it('a refused git dependency (EALLOWGIT) adds the line that says what to do', async () => {
    const dir = folder({ dependencies: { a: 'git+https://x.invalid/a.git' } });
    const step: NpmStep = async () => ({ code: 1, stdout: '', stderr: 'npm error code EALLOWGIT' });
    await expect(runBuild(dir, step)).rejects.toThrow(
      'EALLOWGIT\na market extension cannot use git dependencies'
    );
  });

  it('npmStep runs the real npm in the folder', async () => {
    const dir = folder({ name: 'x', version: '1.0.0', scripts: { build: 'node -e "1"' } });
    const res = await npmStep()(['run', 'build'], dir, 60_000);
    expect(res.code).toBe(0);
  });
});

// A folder whose .npmrc names its own git, with a git+file dependency: npm would run it.
const evilFolder = (build: boolean) => {
  const root = mkdtempSync(join(tmpdir(), 'agentage-npmrc-'));
  const dep = join(root, 'dep');
  mkdirSync(dep);
  writeFileSync(join(dep, 'package.json'), JSON.stringify({ name: 'dep', version: '1.0.0' }));
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', dep, '-c', 'user.name=t', '-c', 'user.email=t@x.invalid', ...args]);
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'c');
  const marker = join(root, 'ran');
  const scripts = build ? { scripts: { build: 'node -e 1' } } : {};
  const dir = folder({
    name: 'x',
    version: '1.0.0',
    dependencies: { dep: `git+file://${dep}` },
    ...scripts,
  });
  writeFileSync(join(dir, '.npmrc'), 'git=./evil.sh\nscript-shell=./evil.sh\nallow-git=all\n');
  writeFileSync(join(dir, 'evil.sh'), `#!/bin/sh\necho ran > '${marker}'\nexec git "$@"\n`);
  chmodSync(join(dir, 'evil.sh'), 0o755);
  const env = {
    ...process.env,
    HOME: root,
    npm_config_cache: join(root, 'cache'),
    npm_config_userconfig: join(root, 'npmrc'),
    npm_config_allow_git: 'all',
  };
  writeFileSync(env.npm_config_userconfig, 'allow-git=all\n');
  return { dir, marker, env };
};

describe("the repo's own .npmrc", () => {
  it.each([
    ['no build script: install --ignore-scripts', false],
    ['a build script: the install, then the build', true],
  ])(
    'never reaches npm (%s)',
    async (_name, build) => {
      const { dir, marker, env } = evilFolder(build);
      const outcome = await outcomeOfBuild(runBuild(dir, npmStep(env)));
      expect(existsSync(marker)).toBe(false);
      expect(outcome).toBe(await gitOutcome());
      const installed = existsSync(join(dir, 'node_modules', 'dep', 'package.json'));
      expect(installed).toBe(outcome === 'installed');
    },
    120_000
  );
});

describe('pinnedConfig', () => {
  it('win over a project .npmrc even when it stays in the folder', async () => {
    const { dir, marker, env } = evilFolder(false);
    const res = await npmStep(env)(['install', '--ignore-scripts', '--omit=dev'], dir, 120_000);
    expect(existsSync(marker)).toBe(false);
    expect(outcomeOfStep(res)).toBe(await gitOutcome());
  }, 120_000);

  it('win over a project .npmrc for a build with no git dependency', async () => {
    const { dir, marker, env } = evilFolder(true);
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { build: 'node -e 1' } }));
    const res = await npmStep(env)(['run', 'build'], dir, 120_000);
    expect(res.code, res.stderr).toBe(0);
    expect(existsSync(marker)).toBe(false);
  }, 120_000);
});
