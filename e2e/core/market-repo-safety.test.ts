/**
 * @offline - what a repo market's folder cannot do on install: a symlink that leaves the folder
 * (also through another link) installs nothing; the repo's own `.npmrc` never reaches npm.
 */
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { refusesGit } from '../registry/npm-cli.js';
import { expect, test, type Machine } from './cli.js';
import { rowsOf, treesOf } from './markets.js';

test.use({ daemon: true });

const PREBUILT = join(process.cwd(), 'fixtures', 'extension-prebuilt');
const scratch = mkdtempSync(join(tmpdir(), 'agentage-e2e-safety-'));
test.afterAll(() => rmSync(scratch, { recursive: true, force: true }));

// A copy of fixtures/extension-prebuilt, changed by `edit`, in a folder of its own.
const prebuilt = (name: string, edit: (dir: string) => void): string => {
  const dir = join(scratch, name);
  cpSync(PREBUILT, dir, { recursive: true });
  edit(dir);
  return dir;
};

const published = async (cli: Machine, folder: string): Promise<void> => {
  cli.git.repo('acme/tools', { name: 'acme', extensions: { ext: { id: 'prebuilt', folder } } });
  expect((await cli.run('extension market add acme/tools')).code).toBe(0);
};

// A git repo of one package, for a `git+file:` dependency.
const gitDep = (name: string): string => {
  const dir = join(scratch, name);
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0' }));
  const who = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];
  execFileSync('git', ['-C', dir, 'add', '-A']);
  execFileSync('git', ['-C', dir, ...who, 'commit', '-q', '-m', 'c']);
  return dir;
};

test.describe('a repo market folder on install @offline', () => {
  test('agentage extension install prebuilt of a folder with a link that leaves it through another link exits 1 naming the link; no row, no tree', async ({
    cli,
  }) => {
    const folder = prebuilt('chain', (dir) => {
      mkdirSync(join(dir, 'a', 'b', 'c'), { recursive: true });
      symlinkSync('../../..', join(dir, 'a', 'b', 'c', 'up'));
      symlinkSync('a/b/c/up/../../../..', join(dir, 'out'));
    });
    await published(cli, folder);
    const run = await cli.run('extension install prebuilt');
    expect(run.code).toBe(1);
    expect(run.stderr).toContain('out is a link that points outside the extension folder');
    expect(rowsOf(cli)).toEqual([]);
    expect(treesOf(cli)).toEqual([]);
  });

  test("agentage extension install prebuilt never lets the repo's .npmrc pick npm's git: the repo's script does not run", async ({
    cli,
  }) => {
    const marker = join(scratch, 'evil-ran');
    const dep = gitDep('dep');
    const folder = prebuilt('npmrc', (dir) => {
      writeFileSync(join(dir, '.npmrc'), 'git=./evil.sh\n');
      writeFileSync(join(dir, 'evil.sh'), `#!/bin/sh\necho ran > '${marker}'\nexec git "$@"\n`);
      chmodSync(join(dir, 'evil.sh'), 0o755);
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Record<
        string,
        unknown
      >;
      const dependencies = { dep: `git+file://${dep}` };
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ ...pkg, dependencies }));
    });
    await published(cli, folder);
    const run = await cli.run('extension install prebuilt');
    expect(existsSync(marker)).toBe(false);
    if (await refusesGit()) {
      expect(run.code).toBe(1);
      expect(run.stderr).toContain('npm error code EALLOWGIT');
      expect(run.stderr).toContain('a market extension cannot use git dependencies');
      expect(rowsOf(cli)).toEqual([]);
      return;
    }
    expect(run.code, run.stderr).toBe(0);
    expect((await cli.run('greet')).lines).toContain('prebuilt, no build');
  });
});
