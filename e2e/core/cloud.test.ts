/**
 * @offline - plain `setup` and the local profile: signed in, it installs this machine's
 * profile.json and asks the account nothing about a profile. The account is the machine's
 * loopback site: `cli.site` logs what the CLI sent.
 */
import { expect, test } from './cli.js';

test.describe('agentage setup and the local profile @p0 @offline', () => {
  test('the first signed-in agentage setup, with no profile.json, says so on one dim line, writes none, asks for no profile and exits 0', async ({
    cli,
  }) => {
    const run = await cli.signIn();
    expect(run.code, run.output).toBe(0);
    expect(run.stderr.split('\n').filter((l) => l.includes('profile.json'))).toEqual([
      'no local profile.json, nothing installed',
    ]);
    expect(run.output).toMatch(/^extensions 0$/m);
    expect(cli.exists('profile.json')).toBe(false);
    expect(cli.site.requests('/v1/profile')).toEqual([]);
    expect(cli.json('machine.json')).toMatchObject({ accountId: 'stub-user' });
  });

  test('agentage setup signed in to another account than the one this machine is connected to exits 1, naming both and setup --disconnect', async ({
    cli,
  }) => {
    cli.site.platform();
    expect((await cli.signIn()).code).toBe(0);
    cli.write('machine.json', { ...cli.json('machine.json'), accountId: 'someone-else' });
    const before = cli.site.requests().length;
    expect(before).toBeGreaterThan(0);
    const run = await cli.run('setup --no-browser');
    expect(run.code).toBe(1);
    expect(run.stderr).toContain(
      'this machine is connected to account someone-else, but you are signed in as stub-user;'
    );
    expect(run.stderr).toContain('run agentage setup --disconnect, then agentage setup');
    expect(cli.site.requests()).toHaveLength(before);
  });
});
