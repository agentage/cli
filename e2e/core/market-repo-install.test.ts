/**
 * @offline - `agentage extension install` from a repo market: the daemon builds the folder at the
 * market's newest ref into a tree of its own; a bad entry, a failed build or an id two markets
 * list installs nothing; the site market still answers a bare id first.
 */
import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Machine } from './cli.js';
import { daemonEnv } from './daemon.js';
import { dataOf, errorOf, rowsOf, treesOf } from './markets.js';

test.use({ daemon: true });

const added = async (cli: Machine, ...repos: string[]): Promise<void> => {
  for (const repo of repos) expect((await cli.run(`extension market add ${repo}`)).code).toBe(0);
};

const stateOf = async (cli: Machine, id: string): Promise<string | undefined> =>
  dataOf<{ id: string; state: string }[]>(await cli.run('extension list --json')).find(
    (r) => r.id === id
  )?.state;

test.describe('agentage extension install from a repo market @offline', () => {
  test('agentage extension install source builds an extension the repo holds as source only: its tree has dist, it runs, its command answers', async ({
    cli,
  }) => {
    const folder = cli.git.source('source');
    expect(existsSync(join(folder, 'dist'))).toBe(false);
    cli.git.repo('acme/tools', {
      name: 'acme',
      extensions: { 'extensions/source': { id: 'source', folder } },
    });
    await added(cli, 'acme/tools');
    const run = await cli.run('extension install source');
    expect(run.code, run.stderr).toBe(0);
    expect(run.lines).toContain('source 0.1.0 running');
    const [row] = rowsOf(cli);
    expect(row?.version).toMatch(/^0\.1\.0\+acme\.[0-9a-f]{40}$/);
    const tree = `extensions/packages/trees/source@${row?.version}/node_modules/@agentage/fixture-source`;
    expect(cli.list(`${tree}/dist`)).toEqual(['api', 'cli.js']);
    expect(await stateOf(cli, 'source')).toBe('running');
    const shout = await cli.run('shout built');
    expect(shout.code).toBe(0);
    expect(shout.lines).toContain('BUILT');
  });

  test('agentage extension install beta installs one of several extensions of one repo; the others are listed and have no tree', async ({
    cli,
  }) => {
    cli.git.repo('acme/tools', {
      name: 'acme',
      extensions: { alpha: 'alpha', beta: 'beta', gamma: 'gamma' },
    });
    await added(cli, 'acme/tools');
    const available = dataOf<{ id: string }[]>(await cli.run('extension list --available --json'));
    expect(available.map((r) => r.id)).toEqual(['alpha', 'beta', 'gamma']);
    const run = await cli.run('extension install beta');
    expect(run.code, run.stderr).toBe(0);
    expect(rowsOf(cli).map((r) => r.id)).toEqual(['beta']);
    expect(treesOf(cli)).toEqual([expect.stringMatching(/^beta@0\.1\.0\+acme\./)]);
    expect((await cli.run('beta-shout hi')).lines).toContain('HI');
  });

  test('agentage extension install prebuilt of an entry with no build script installs its files as they are, with no build', async ({
    cli,
  }) => {
    const folder = join(process.cwd(), 'fixtures', 'extension-prebuilt');
    cli.git.repo('acme/tools', { name: 'acme', extensions: { '.': { id: 'prebuilt', folder } } });
    await added(cli, 'acme/tools');
    const run = await cli.run('extension install prebuilt');
    expect(run.code, run.stderr).toBe(0);
    expect(await stateOf(cli, 'prebuilt')).toBe('running');
    const [tree] = treesOf(cli);
    expect(
      cli.list(`extensions/packages/trees/${tree}/node_modules/@agentage/fixture-prebuilt`)
    ).toEqual(['agentage-market.json', 'api.js', 'cli.js', 'package.json']);
    expect((await cli.run('greet')).lines).toContain('prebuilt, no build');
  });

  test('agentage extension install of an extension whose build fails exits 1 with the build lines; no row, no tree', async ({
    cli,
  }) => {
    const folder = cli.git.source('source', {
      files: { 'build.js': "console.error('the build broke here'); process.exit(3);" },
    });
    cli.git.repo('acme/tools', {
      name: 'acme',
      extensions: { 'extensions/source': { id: 'source', folder } },
    });
    await added(cli, 'acme/tools');
    const run = await cli.run('extension install source');
    expect(run.code).toBe(1);
    expect(run.stderr).toContain('npm run build failed (exit 3)');
    expect(run.stderr).toContain('the build broke here');
    expect(rowsOf(cli)).toEqual([]);
    expect(treesOf(cli)).toEqual([]);
  });

  test('a manifest id that is not the folder agentage.id lists as invalid; agentage extension install wrong is refused', async ({
    cli,
  }) => {
    const folder = cli.git.source('source');
    cli.git.repo('acme/tools', {
      name: 'acme',
      extensions: { 'extensions/x': { id: 'wrong', folder } },
    });
    await added(cli, 'acme/tools');
    const list = await cli.run('extension list --available');
    expect(list.lines).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^wrong\s+-\s+acme\s+invalid: agentage\.id is source, not wrong$/),
      ])
    );
    const run = await cli.run('extension install wrong --json');
    expect(run.code).toBe(1);
    expect(errorOf(run)).toEqual({
      code: 'invalid_argument',
      message: 'acme/wrong: invalid entry (agentage.id is source, not wrong); nothing installed',
    });
    expect(rowsOf(cli)).toEqual([]);
  });

  test('agentage extension install twin, listed by two repo markets, is refused naming both; agentage extension install beta/twin installs', async ({
    cli,
  }) => {
    cli.git.repo('acme/tools', { name: 'acme', extensions: { twin: 'twin' } });
    cli.git.repo('acme/beta', { name: 'beta', extensions: { twin: 'twin' } });
    await added(cli, 'acme/tools', 'acme/beta');
    const bare = await cli.run('extension install twin --json');
    expect(bare.code).toBe(1);
    expect(errorOf(bare)).toEqual({
      code: 'invalid_argument',
      message: 'twin is in more than one market: install acme/twin, beta/twin',
    });
    expect(rowsOf(cli)).toEqual([]);
    const qualified = await cli.run('extension install beta/twin');
    expect(qualified.code, qualified.stderr).toBe(0);
    expect(rowsOf(cli)[0]?.version).toMatch(/^0\.1\.0\+beta\./);
  });
});

// A site market listing `prebuilt` as the npm package `@agentage/extension-prebuilt`.
const siteMarket = async (): Promise<Server> => {
  const server = createServer((req, res) => {
    const known = req.url === '/api/market/extensions/prebuilt/latest';
    const body = known
      ? { success: true, data: { version: '0.2.0', package: '@agentage/extension-prebuilt' } }
      : {
          success: false,
          error: { code: 'NOT_FOUND', message: `no listed extension ${req.url?.split('/')[4]}` },
        };
    res.writeHead(known ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return server;
};

test('agentage extension install prebuilt takes the site market first when a repo market lists prebuilt too @offline', async ({
  anotherMachine,
  registry,
}) => {
  const market = await siteMarket();
  try {
    await registry.publish('prebuilt', '0.2.0', { name: '@agentage/extension-prebuilt' });
    const origin = `http://127.0.0.1:${(market.address() as AddressInfo).port}`;
    const cli = anotherMachine(await daemonEnv({ AGENTAGE_CORE_URL: origin }));
    cli.write('profile.json', {
      version: 1,
      extensions: {},
      registries: { '@agentage': registry.url },
      config: {},
      machines: {},
    });
    cli.git.repo('acme/tools', { name: 'acme', extensions: { prebuilt: 'prebuilt' } });
    await added(cli, 'acme/tools');
    const run = await cli.run('extension install prebuilt');
    expect(run.code, run.stderr).toBe(0);
    expect(rowsOf(cli)).toEqual([{ id: 'prebuilt', version: '0.2.0' }]);
    expect(treesOf(cli)).toEqual(['prebuilt@0.2.0']);
    expect((await cli.run('greet')).lines).toContain('prebuilt, no build');
  } finally {
    await new Promise((done) => market.close(done));
  }
});
