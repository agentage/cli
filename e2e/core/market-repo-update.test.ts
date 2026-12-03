/**
 * @offline - a repo-market extension after its install: `extension update` follows a new tag and
 * keeps the extension's data; a removed market leaves it running and unchanged; a tree lost on
 * disk is rebuilt from the clone at the next daemon start, or names the update that fixes it.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Machine } from './cli.js';
import { dataOf, rowsOf, treesOf } from './markets.js';

test.use({ daemon: true });

const V1 = /^0\.1\.0\+acme\.([0-9a-f]{40})$/;

// acme/tools at v1.0.0 with `source` installed from it; `release` tags 0.2.0 as v1.1.0.
const installed = async (cli: Machine) => {
  const repo = cli.git.repo('acme/tools', {
    name: 'acme',
    extensions: { 'extensions/source': 'source' },
    tags: ['v1.0.0'],
  });
  expect((await cli.run('extension market add acme/tools')).code).toBe(0);
  const run = await cli.run('extension install source');
  expect(run.code, run.stderr).toBe(0);
  const pkg = join(cli.git.source('source', { package: { version: '0.2.0' } }), 'package.json');
  const release = () =>
    repo.commit({ 'extensions/source/package.json': readFileSync(pkg, 'utf8') }, ['v1.1.0']);
  return { release };
};

const stateOf = async (cli: Machine) =>
  dataOf<{ id: string; state: string }[]>(await cli.run('extension list --json'))[0]?.state;

// What a gc of the clone after a long time drops: every object no ref holds.
const gcClone = (cli: Machine): void => {
  const dir = ['--git-dir', join(cli.configDir, 'markets', 'acme', 'tools.git')];
  execFileSync('git', [...dir, 'reflog', 'expire', '--expire=now', '--all']);
  execFileSync('git', [...dir, 'gc', '-q', '--prune=now']);
};

test.describe('agentage extension update of a repo-market extension @offline', () => {
  test('a new tag: agentage extension update --check reports it, agentage extension update source moves the row; its data stays', async ({
    cli,
  }) => {
    const { release } = await installed(cli);
    expect(rowsOf(cli)[0]?.version).toMatch(V1);
    cli.write('data/source/keep.json', { kept: true });
    const commit = release();
    const check = await cli.run('extension update --check');
    expect(check.code).toBe(0);
    expect(check.lines.join('\n')).toMatch(
      /^source 0\.1\.0 \(acme [0-9a-f]{7}\) to 0\.2\.0 \(acme [0-9a-f]{7}\) \(available\)$/m
    );
    expect(rowsOf(cli)[0]?.version).toMatch(V1);
    const update = await cli.run('extension update source');
    expect(update.code, update.stderr).toBe(0);
    expect(rowsOf(cli)).toEqual([{ id: 'source', version: `0.2.0+acme.${commit}` }]);
    expect(await stateOf(cli)).toBe('running');
    expect(cli.json('data/source/keep.json')).toEqual({ kept: true });
    expect((await cli.run('shout moved')).lines).toContain('MOVED');
  });

  test('agentage extension market remove leaves its extension running; agentage extension update says the market is gone and changes nothing', async ({
    cli,
  }) => {
    const { release } = await installed(cli);
    release();
    expect((await cli.run('extension market remove acme')).code).toBe(0);
    const before = cli.file('installation.json');
    expect(await stateOf(cli)).toBe('running');
    const update = await cli.run('extension update');
    expect(update.code).toBe(0);
    expect(update.stderr).toMatch(
      /^source: the market acme is gone; 0\.1\.0 \(acme [0-9a-f]{7}\) stays$/m
    );
    expect(cli.file('installation.json')).toBe(before);
    expect((await cli.run('shout still')).lines).toContain('STILL');
  });

  test('a tree lost after a newer tag was fetched and the clone was gc-ed is rebuilt by agentage daemon restart', async ({
    cli,
  }) => {
    const { release } = await installed(cli);
    release();
    expect((await cli.run('extension update --check')).code).toBe(0);
    gcClone(cli);
    const [tree] = treesOf(cli);
    cli.remove(`extensions/packages/trees/${tree}`);
    expect((await cli.run('daemon restart')).code).toBe(0);
    expect(await stateOf(cli)).toBe('running');
    expect(treesOf(cli)).toEqual([tree]);
    expect((await cli.run('shout back')).lines).toContain('BACK');
  });

  test('a tree lost after the market was removed and added again fails at agentage daemon restart naming agentage extension update source, which fixes it', async ({
    cli,
  }) => {
    const { release } = await installed(cli);
    const commit = release();
    expect((await cli.run('extension market remove acme')).code).toBe(0);
    expect((await cli.run('extension market add acme/tools')).code).toBe(0);
    cli.remove(`extensions/packages/trees/${treesOf(cli)[0]}`);
    expect((await cli.run('daemon restart')).code).toBe(0);
    const list = await cli.run('extension list');
    expect(list.lines.join('\n')).toMatch(
      /source: commit [0-9a-f]{40} is no longer in the clone of acme; agentage extension update source installs its newest ref/
    );
    const update = await cli.run('extension update source');
    expect(update.code, update.stderr).toBe(0);
    expect(rowsOf(cli)).toEqual([{ id: 'source', version: `0.2.0+acme.${commit}` }]);
    expect(await stateOf(cli)).toBe('running');
  });
});
