/**
 * @offline - the Sign out of the local dashboard: one daemon process signs out, takes a later
 * `agentage setup`, and signs out again.
 */
import { expect, test } from './cli.js';

test.use({ daemon: true });

test('the dashboard Sign out removes the credentials, and a later setup signs in again @offline', async ({
  cli,
}) => {
  expect((await cli.signIn()).code).toBe(0);
  const started = await cli.run('daemon start --json');
  expect(started.code, started.stderr).toBe(0);
  const { url } = (JSON.parse(started.stdout) as { data: { url: string } }).data;
  const session = async () => (await fetch(`${url}/shell/session`)).json();
  const signOut = async () => {
    const res = await fetch(`${url}/shell/sign-out`, { method: 'POST', headers: { origin: url } });
    return res.status;
  };

  for (const round of ['first', 'second']) {
    if (round === 'second') expect((await cli.signIn()).code).toBe(0);
    await expect.poll(session, { message: round }).toMatchObject({ signOut: '/shell/sign-out' });
    expect(await signOut(), round).toBe(200);
    expect(cli.exists('auth.json'), round).toBe(false);
    expect(cli.json('machine.json')['accountId'], round).toBeNull();
    expect(await session(), round).toMatchObject({ user: null, signOut: null });
  }
});
