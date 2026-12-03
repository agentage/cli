/**
 * @offline - `agentage extension market add | list | remove` against GitHub on loopback
 * (`cli.git`): the manifest decides the name, a bad repo adds nothing, and `list --available`
 * shows each repo market's rows.
 */
import { expect, test } from './cli.js';
import { dataOf, errorOf, marketsOf } from './markets.js';

const TOOLS = { name: 'acme', extensions: { 'extensions/source': 'source' } };

test.use({ daemon: true });

test.describe('agentage extension market @offline', () => {
  test('agentage extension market add takes the name from the manifest; list shows each market; remove forgets one', async ({
    cli,
  }) => {
    cli.git.repo('acme/tools', TOOLS);
    cli.git.repo('acme/more', { name: 'more', extensions: { alpha: 'alpha', beta: 'beta' } });
    const add = await cli.run('extension market add acme/tools');
    expect(add.code, add.stderr).toBe(0);
    expect(add.lines).toContain('market acme acme/tools: 1 extensions');
    expect(add.stderr).toContain(
      'installs from this market run its build scripts as you, outside the seal'
    );
    expect(marketsOf(cli)).toEqual([expect.objectContaining({ name: 'acme', repo: 'acme/tools' })]);
    expect((await cli.run('extension market add acme/more')).code).toBe(0);
    const list = dataOf<{ name: string; repo: string; extensions: number }[]>(
      await cli.run('extension market list --json')
    );
    expect(list.map((m) => [m.name, m.repo, m.extensions])).toEqual([
      ['acme', 'acme/tools', 1],
      ['more', 'acme/more', 2],
    ]);
    const remove = await cli.run('extension market remove acme');
    expect(remove.code).toBe(0);
    expect(remove.lines).toContain(
      'removed market acme (acme/tools); its installed extensions stay'
    );
    expect(dataOf<unknown[]>(await cli.run('extension market list --json'))).toHaveLength(1);
    expect(marketsOf(cli).map((m) => m.name)).toEqual(['more']);
    expect(cli.exists('markets/acme/tools.git')).toBe(false);
  });

  test('agentage extension list --available shows the ids of each repo market with version and market', async ({
    cli,
  }) => {
    cli.git.repo('acme/tools', { ...TOOLS, tags: ['v1.0.0'] });
    cli.git.repo('acme/more', { name: 'more', extensions: { alpha: 'alpha' } });
    await cli.run('extension market add acme/tools');
    await cli.run('extension market add acme/more');
    const run = await cli.run('extension list --available');
    expect(run.code, run.stderr).toBe(0);
    expect(run.lines[0]).toMatch(/^ID\s+VERSION\s+MARKET$/);
    expect(run.lines).toEqual(
      expect.arrayContaining([expect.stringMatching(/^source\s+0\.1\.0\s+acme$/)])
    );
    expect(run.lines).toEqual(
      expect.arrayContaining([expect.stringMatching(/^alpha\s+0\.1\.0\s+more$/)])
    );
    const rows = dataOf<{ id: string; market: string }[]>(
      await cli.run('extension list --available --json')
    );
    expect(rows.map((r) => `${r.market}/${r.id}`)).toEqual(['acme/source', 'more/alpha']);
  });

  test('agentage extension market add of a repo with no manifest is no_manifest; a bad manifest is invalid_manifest naming the field; nothing is added', async ({
    cli,
  }) => {
    cli.git.repo('acme/empty', { manifest: null, files: { 'README.md': 'no market here' } });
    cli.git.repo('acme/bad', {
      manifest: JSON.stringify({ version: 1, name: 'Bad Name', extensions: [] }),
    });
    cli.git.repo('acme/noid', {
      manifest: JSON.stringify({ version: 1, name: 'noid', extensions: [{ path: 'x' }] }),
    });
    const none = await cli.run('extension market add acme/empty --json');
    expect(none.code).toBe(1);
    expect(errorOf(none)).toEqual({
      code: 'no_manifest',
      message: 'acme/empty: no agentage-market.json at the repo root',
    });
    const bad = await cli.run('extension market add acme/bad --json');
    expect(bad.code).toBe(1);
    expect(errorOf(bad)).toEqual({
      code: 'invalid_manifest',
      message: 'agentage-market.json: name must match ^[a-z][a-z0-9-]*$',
    });
    const noid = await cli.run('extension market add acme/noid --json');
    expect(errorOf(noid)).toEqual({
      code: 'invalid_manifest',
      message: 'agentage-market.json: extensions[0].id is not an extension id',
    });
    expect(cli.exists('markets.json')).toBe(false);
    expect(cli.list('markets/acme')).toEqual([]);
  });

  test('agentage extension market add of a second repo with a taken name is refused naming the first; the same repo again changes nothing', async ({
    cli,
  }) => {
    cli.git.repo('acme/tools', TOOLS);
    cli.git.repo('other/tools', TOOLS);
    await cli.run('extension market add acme/tools');
    const before = cli.file('markets.json');
    const taken = await cli.run('extension market add other/tools --json');
    expect(taken.code).toBe(1);
    expect(errorOf(taken)).toEqual({
      code: 'invalid_argument',
      message: 'the market name acme is taken by acme/tools; nothing added',
    });
    expect(cli.exists('markets/other/tools.git')).toBe(false);
    const again = await cli.run('extension market add acme/tools');
    expect(again.code).toBe(0);
    expect(again.lines).toContain('market acme acme/tools: 1 extensions (already added)');
    expect(cli.file('markets.json')).toBe(before);
  });

  test('agentage extension install of a URL or a git+ spec is still refused as invalid_argument', async ({
    cli,
  }) => {
    for (const spec of [
      'https://github.com/acme/tools.git',
      'git+https://github.com/acme/tools.git',
    ]) {
      const run = await cli.run(`extension install ${spec} --json`);
      expect(run.code, spec).toBe(1);
      expect(errorOf(run).code, spec).toBe('invalid_argument');
    }
    expect(cli.git.requests()).toEqual([]);
    expect(cli.exists('installation.json')).toBe(false);
  });
});
