/**
 * @github - repo markets against real github.com and the private repo agentage/market-fixture.
 * Run on request only (`--grep @github`); it needs MARKET_FIXTURE_TOKEN and fails without it.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { assertCliBuilt, createCliMachine, plain, type CliMachine } from '../helpers.js';
import { daemonEnv, stopDaemon } from '../core/daemon.js';
import { filesUnder, leakedIn, tokenForms } from '../core/markets.js';

const TOKEN = process.env['MARKET_FIXTURE_TOKEN'];
const NO_CREDENTIAL = { GH_TOKEN: undefined, GITHUB_TOKEN: undefined };

let scratch = '';
let host: CliMachine;

const markets = (): unknown[] => {
  const file = join(host.configDir, 'markets.json');
  if (!existsSync(file)) return [];
  return (JSON.parse(readFileSync(file, 'utf8')) as { markets: unknown[] }).markets;
};

const run = async (command: string, env: NodeJS.ProcessEnv = {}) => {
  const r = await host.exec(command.split(' '), 120_000, env);
  return {
    ...r,
    lines: plain(r.stdout)
      .split('\n')
      .map((l) => l.trimEnd()),
  };
};

test.describe('the private repo agentage/market-fixture on github.com @github', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    if (!TOKEN)
      throw new Error(
        '@github needs MARKET_FIXTURE_TOKEN, e.g. MARKET_FIXTURE_TOKEN=$(gh auth token)'
      );
    assertCliBuilt();
    scratch = mkdtempSync(join(tmpdir(), 'agentage-e2e-github-'));
    writeFileSync(join(scratch, 'gitconfig'), '');
    host = createCliMachine({
      ...(await daemonEnv()),
      GIT_CONFIG_GLOBAL: join(scratch, 'gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
      GH_TOKEN: undefined,
      GITHUB_TOKEN: undefined,
      npm_config_cache: join(scratch, 'cache'),
      npm_config_userconfig: join(scratch, 'npmrc'),
    });
  });

  test.afterAll(async () => {
    if (!host) return;
    await stopDaemon(host).finally(() => {
      host.cleanup();
      rmSync(scratch, { recursive: true, force: true });
    });
  });

  test('agentage extension market add agentage/market-fixture with no credential exits 1 with market_auth; no market is added', async () => {
    const r = await run('extension market add agentage/market-fixture --json', NO_CREDENTIAL);
    expect(r.code).toBe(1);
    expect((JSON.parse(r.stdout) as { error: { code: string } }).error.code).toBe('market_auth');
    expect(markets()).toEqual([]);
  });

  test('agentage extension market add with GH_TOKEN names demo; source and prebuilt install and run; the token is written nowhere', async () => {
    const env = { GH_TOKEN: TOKEN };
    const runs = [await run('extension market add agentage/market-fixture', env)];
    expect(runs[0]?.code, runs[0]?.stderr).toBe(0);
    expect(runs[0]?.stdout).toContain('demo');
    runs.push(await run('extension list --available', env));
    for (const id of ['source', 'prebuilt'])
      expect(runs[1]?.lines).toEqual(
        expect.arrayContaining([expect.stringMatching(new RegExp(`^${id}\\s+\\S+\\s+demo(\\s|$)`))])
      );
    runs.push(await run('extension install demo/source', env));
    expect(runs[2]?.code, runs[2]?.stderr).toBe(0);
    expect(runs[2]?.lines.join('\n')).toMatch(/source \S+ running/);
    runs.push(await run('shout hello', env));
    expect(runs[3]?.lines).toContain('HELLO');
    runs.push(await run('extension install demo/prebuilt', env));
    expect(runs[4]?.code, runs[4]?.stderr).toBe(0);
    runs.push(await run('greet', env));
    expect(runs[5]?.lines).toContain('prebuilt, no build');
    for (const r of runs)
      for (const form of tokenForms(TOKEN ?? '?'))
        expect(`${r.stdout}${r.stderr}`).not.toContain(form);
    const files = [...filesUnder(host.configDir), ...filesUnder(host.home)];
    expect(leakedIn(files, TOKEN ?? '?')).toEqual([]);
  });

  test("agentage extension market add with a stale GH_TOKEN still answers through git's own credential; with none it is market_auth", async () => {
    const stale = { GH_TOKEN: 'ghp_staleToken0000000000000000000000000000' };
    const refused = await run('extension market add agentage/market-fixture --json', stale);
    expect(refused.code).toBe(1);
    expect((JSON.parse(refused.stdout) as { error: { code: string } }).error.code).toBe(
      'market_auth'
    );
    const helper = join(scratch, 'git-credential-env');
    const answer =
      'test "$1" = get && echo username=x-access-token && echo "password=$FIXTURE_CRED"';
    writeFileSync(helper, `#!/bin/sh\n${answer}\n`, { mode: 0o700 });
    writeFileSync(
      join(scratch, 'gitconfig'),
      `[credential "https://github.com"]\n\thelper = ${helper}\n`
    );
    const r = await run('extension market add agentage/market-fixture', {
      ...stale,
      FIXTURE_CRED: TOKEN,
    });
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain('demo');
  });
});
