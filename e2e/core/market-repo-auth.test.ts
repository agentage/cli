/**
 * @offline - a private repo market: git's own credential gives access and the token is written
 * nowhere; no access (401, 403, or 404 as GitHub answers a private repo) is `market_auth` and
 * adds nothing; `GH_TOKEN` never reaches a host that is not github.com.
 */
import { expect, test, type Machine, type Run } from './cli.js';
import {
  errorOf,
  filesUnder,
  leakedIn,
  marketsOf,
  rowsOf,
  tokenForms,
  treesOf,
} from './markets.js';

const TOKEN = 'ghs_e2eSecretToken0123456789';
const PRIVATE = {
  name: 'acme',
  extensions: { 'extensions/source': 'source' },
  private: { user: 'x-access-token', token: TOKEN },
};
const NO_ACCESS =
  /^acme\/secret: no such repo, or no access to it \(.+\); git's credentials or GH_TOKEN give access$/;

test.use({ daemon: true });

const nothingAdded = (cli: Machine): void => {
  expect(marketsOf(cli)).toEqual([]);
  expect(cli.list('markets/acme')).toEqual([]);
  expect(rowsOf(cli)).toEqual([]);
  expect(treesOf(cli)).toEqual([]);
};

const refused = (run: Run): string => {
  expect(run.code).toBe(1);
  const { code, message } = errorOf(run);
  expect(code).toBe('market_auth');
  return message;
};

test.describe('a private repo market @offline', () => {
  test('agentage extension market add of a private repo with no credential exits 1 with market_auth; nothing is added', async ({
    cli,
  }) => {
    cli.git.repo('acme/secret', PRIVATE);
    const run = await cli.run('extension market add acme/secret --json');
    expect(refused(run)).toMatch(NO_ACCESS);
    nothingAdded(cli);
  });

  test("agentage extension install from a private repo with git's credential installs; the token is in no output and no file", async ({
    cli,
  }) => {
    cli.git.repo('acme/secret', PRIVATE);
    cli.git.credential('x-access-token', TOKEN);
    const runs = [
      await cli.run('extension market add acme/secret'),
      await cli.run('extension list --available'),
      await cli.run('extension install source'),
      await cli.run('extension update --check'),
      await cli.run('shout private'),
    ];
    expect(runs.map((r) => r.code)).toEqual([0, 0, 0, 0, 0]);
    expect(runs[4]?.lines).toContain('PRIVATE');
    expect(rowsOf(cli)[0]?.version).toMatch(/^0\.1\.0\+acme\./);
    for (const run of runs)
      for (const form of tokenForms(TOKEN))
        expect(`${run.stdout}${run.stderr}`).not.toContain(form);
    const files = filesUnder(cli.configDir);
    expect(files.filter((f) => f.endsWith('.git/config'))).toHaveLength(1);
    expect(files.filter((f) => f.endsWith('logs/daemon.log'))).toHaveLength(1);
    expect(leakedIn(files, TOKEN)).toEqual([]);
  });

  test('agentage extension market add with GH_TOKEN set sends no Authorization header to a host that is not github.com', async ({
    cli,
  }) => {
    cli.git.repo('acme/open', { name: 'open', extensions: { source: 'source' } });
    cli.git.repo('acme/secret', PRIVATE);
    const env = { GH_TOKEN: TOKEN };
    expect((await cli.run('extension market add acme/open', env)).code).toBe(0);
    const run = await cli.run('extension market add acme/secret --json', env);
    expect(refused(run)).toMatch(NO_ACCESS);
    for (const form of tokenForms(TOKEN)) expect(run.stdout + run.stderr).not.toContain(form);
    const requests = cli.git.requests();
    expect(requests.length).toBeGreaterThan(2);
    expect(requests.filter((r) => r.auth)).toEqual([]);
  });

  test('agentage extension market add with a wrong credential (401), of a forbidden repo (403) or of a repo that is not there (404) is market_auth: not found or no access', async ({
    cli,
  }) => {
    cli.git.repo('acme/secret', PRIVATE);
    cli.git.repo('acme/closed', { ...PRIVATE, private: undefined, forbidden: true });
    cli.git.credential('x-access-token', 'ghs_wrong');
    const wrong = refused(await cli.run('extension market add acme/secret --json'));
    expect(wrong).toMatch(NO_ACCESS);
    expect(wrong).toContain('Authentication failed');
    const closed = refused(await cli.run('extension market add acme/closed --json'));
    expect(closed).toMatch(
      /^acme\/closed: no such repo, or no access to it \(.*returned error: 403\)/
    );
    const gone = refused(await cli.run('extension market add acme/nothing --json'));
    expect(gone).toMatch(/^acme\/nothing: no such repo, or no access to it \(.*not found\)/);
    expect(cli.git.requests().map((r) => r.status)).toEqual(
      expect.arrayContaining([401, 403, 404])
    );
    nothingAdded(cli);
  });
});
