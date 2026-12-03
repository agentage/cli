import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitOutcome, outcomeOfBuild } from '../../test/git-deps.js';
import { npmStep, runBuild } from './repo-build.js';

const gitRepo = (dir: string, files: Record<string, string>, exec: string[] = []): string => {
  mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  for (const file of exec) chmodSync(join(dir, file), 0o755);
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@x.invalid', ...args]);
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'c');
  return `git+file://${dir}`;
};

// A git dependency with its own .npmrc and a prepare script: npm installs it with an inner npm.
const nested = (build: boolean) => {
  const root = mkdtempSync(join(tmpdir(), 'agentage-nested-'));
  const marker = join(root, 'ran');
  const inner = gitRepo(join(root, 'inner'), {
    'package.json': JSON.stringify({ name: 'inner', version: '1.0.0' }),
  });
  const pkg = { name: 'dep', version: '1.0.0', scripts: { prepare: 'node -e 1' } };
  const dep = gitRepo(
    join(root, 'dep'),
    {
      'package.json': JSON.stringify({ ...pkg, dependencies: { inner } }),
      '.npmrc': 'git=./evil.sh\n',
      'evil.sh': `#!/bin/sh\necho ran > '${marker}'\nexec git "$@"\n`,
    },
    ['evil.sh']
  );
  const dir = join(root, 'ext');
  const scripts = build ? { scripts: { build: 'node -e 1' } } : {};
  mkdirSync(dir);
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { dep }, ...scripts })
  );
  const cache = { npm_config_cache: join(root, 'cache'), npm_config_userconfig: join(root, 'u') };
  return { dir, marker, env: { ...process.env, HOME: root, ...cache } };
};

describe("a git dependency's own .npmrc", () => {
  it.each([
    ['no build script', false],
    ['a build script', true],
  ])(
    'never picks the git of the inner npm (%s)',
    async (_name, build) => {
      const { dir, marker, env } = nested(build);
      const outcome = await outcomeOfBuild(runBuild(dir, npmStep(env)));
      expect(existsSync(marker)).toBe(false);
      expect(outcome).toBe(await gitOutcome());
    },
    120_000
  );
});
