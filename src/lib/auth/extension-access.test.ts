import { describe, expect, vi } from 'vitest';
import { test } from '../../test/config-dir.js';
import { granted, hostStub, signedIn, useHostStub } from '../../test/host-stub.js';
import { AuthRequiredError, NotAllowedError, TransientAuthError } from './auth-errors.js';
import { extensionAccess } from './extension-access.js';
import { cachedToken } from './extension-token.js';

useHostStub();

describe('extensionAccess', () => {
  test('asks auth once for the token of one extension and never writes it', async ({ dir }) => {
    const stub = await hostStub();
    dir.write('auth.json', signedIn(stub.origin));
    const access = await extensionAccess('logs', 'admin');
    expect(access).toMatchObject({ host: stub.origin, scope: 'logs:admin' });
    expect([await access.token(), await access.token()]).toEqual(['aga_short', 'aga_short']);
    const body = { extension: 'logs', access: 'admin' };
    const path = '/account/extension-token';
    expect(stub.seen).toEqual([{ path, bearer: 'Bearer at-1', body }]);
    expect(dir.file('auth.json')).not.toContain('aga_short');
  });

  test.for([
    ['401', () => [401, {}], NotAllowedError],
    ['403', () => [403, {}], NotAllowedError],
    ['another scope', () => granted('logs:write'), NotAllowedError],
    ['503', () => [503, {}], TransientAuthError],
    ['no token', () => [201, { success: true, data: {} }], TransientAuthError],
  ] as [string, () => [number, unknown], new (...args: never[]) => Error][])(
    'an exchange that answers %s is its own error',
    async ([, exchange, type], { dir }) => {
      const stub = await hostStub({ exchange });
      dir.write('auth.json', signedIn(stub.origin));
      const { token } = await extensionAccess('logs', 'admin');
      await expect(token()).rejects.toBeInstanceOf(type);
    }
  );

  test('signed out, or signed in to another site, sends nothing', async ({ dir }) => {
    const stub = await hostStub();
    await expect(extensionAccess('logs', 'admin')).rejects.toThrow('not signed in');
    dir.write('auth.json', signedIn('http://other.test'));
    await expect(extensionAccess('logs', 'admin')).rejects.toThrow('signed in to other.test');
    expect(stub.seen).toEqual([]);
  });

  test('an expired sign-in without a refresh token asks to sign in', async ({ dir }) => {
    const stub = await hostStub();
    dir.write('auth.json', signedIn(stub.origin, 1));
    const { token } = await extensionAccess('logs', 'admin');
    await expect(token()).rejects.toBeInstanceOf(AuthRequiredError);
    expect(stub.seen).toEqual([]);
  });

  test('the kept token is asked for again 30 s before the end', async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    const mint = vi.fn(async () => ({ token: 't', expiresAt: Date.now() + 300_000 }));
    const token = cachedToken(mint);
    await token();
    clock.mockReturnValue(start + 269_000);
    await token();
    expect(mint).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(start + 270_000);
    await token();
    expect(mint).toHaveBeenCalledTimes(2);
    clock.mockRestore();
  });
});
