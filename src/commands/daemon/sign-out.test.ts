import { describe, expect, vi } from 'vitest';
import { quietSignOut } from '../../lib/auth/sign-in.js';
import { readAuth, saveAuth } from '../../lib/fs/config.js';
import { loadMachine, setAccount } from '../../core/profile/machine.js';
import { fakeAccount } from '../../test/account.js';
import { output, test } from '../../test/config-dir.js';
import { daemonSignOut } from './sign-out.js';

describe('the sign-out of the daemon: setup --disconnect', () => {
  test('marks the machine disconnected, signs out and forgets the account', async ({ dir }) => {
    const { id } = await loadMachine();
    await setAccount('user_1');
    const fake = fakeAccount();
    const signOut = vi.fn(async () => undefined);
    await daemonSignOut({ account: async () => fake.account(), signOut })();
    expect(fake.requests).toMatchObject([
      { method: 'PATCH', path: `/v1/machines/${id}`, body: { state: 'disconnected' } },
    ]);
    expect(signOut).toHaveBeenCalledOnce();
    expect(dir.json('machine.json')['accountId']).toBeNull();
  });

  test('a sign-out that fails rejects and keeps the account', async ({ dir }) => {
    await loadMachine();
    await setAccount('user_1');
    const signOut = async () => {
      throw new Error('auth.json is locked');
    };
    const run = daemonSignOut({ account: async () => null, signOut })();
    await expect(run).rejects.toThrow('auth.json is locked');
    expect(dir.json('machine.json')['accountId']).toBe('user_1');
  });

  test('the quiet sign-out removes auth.json and prints nothing', async () => {
    // Port 1 refuses: the revoke is best-effort.
    const issuer = 'http://127.0.0.1:1';
    const tokens = { accessToken: 'at' };
    saveAuth({ siteFqdn: 'agentage.io', issuer, clientId: 'c', tokens });
    const printed = await output(quietSignOut);
    expect(printed.lines).toEqual([]);
    expect(printed.stderr).toBe('');
    expect(readAuth()).toBeNull();
  });
});
