import { beforeEach, describe, expect, vi } from 'vitest';
import { DaemonError } from '../../lib/json-output.js';
import { fakeHost, marketRow } from '../../test/host.js';
import { editDeps, fakeAccount, type FakeAccount } from '../../test/account.js';
import { MACHINE_ID, output, test } from '../../test/config-dir.js';
import { type SetupOptions } from '../auth/setup.js';
import { runExtensionSetup, type ExtensionSetupDeps } from './setup.js';

// The profile's extensions go to the daemon (a fake here), as `extension install` sends them.
const HELLO_OK = 'hello 0.7.0 running';
const HELLO_PKG = '@agentage/extension-hello';
const HELLO = { [HELLO_PKG]: '^1.0.0' };

const NO_PLATFORM = 'FAIL discovery: https://x.test/.well-known/agentage.json has no "platform"';

let daemon = fakeHost();

// Signed in already; besides the daemon, the account is all this flow reaches.
const setup = (
  account: FakeAccount | null,
  opts: SetupOptions = {},
  more: Partial<ExtensionSetupDeps> = {}
) =>
  output(() =>
    runExtensionSetup(opts, {
      ensureSignedIn: async () => 'already',
      signOut: async () => console.log('(signed out)'),
      printStatus: async () => undefined,
      startDaemon: async () => 4243,
      host: async () => daemon.host,
      updateExtensions: async () => undefined,
      ...editDeps(account),
      ...more,
    })
  );

beforeEach(() => {
  daemon = fakeHost();
});

describe('agentage setup, signed in, and the local profile', () => {
  test('a site whose discovery names no platform fails setup with the document URL, registering nothing', async () => {
    const account = fakeAccount();
    const failing = async () => ({
      ...account.account(),
      platform: () => Promise.reject(new Error(NO_PLATFORM)),
    });
    const run = await setup(account, {}, { account: failing });
    expect(run.error).toBe(NO_PLATFORM);
    expect(account.requests).toEqual([]);
  });

  test('a site with no discovery document registers nothing and setup still succeeds', async () => {
    const account = fakeAccount();
    const none = async () => ({ ...account.account(), platform: async () => null });
    const run = await setup(account, {}, { account: none });
    expect(run.error).toBeNull();
    expect(run.lines.some((l) => l.startsWith('registered'))).toBe(false);
    expect(account.requests).toEqual([]);
  });

  test('setup --disconnect with no platform calls no machines route and still forgets the account', async ({
    dir,
  }) => {
    dir.machine({}, { accountId: 'user_1' });
    const account = fakeAccount();
    const none = async () => ({ ...account.account(), platform: async () => null });
    expect((await setup(account, { disconnect: true }, { account: none })).error).toBeNull();
    expect(account.requests).toEqual([]);
    expect(dir.json('machine.json')).toMatchObject({ accountId: null });
  });

  test('installs the local profile.json through the daemon, records the account and calls only the machines routes', async ({
    dir,
  }) => {
    dir.profile({ extensions: HELLO });
    const account = fakeAccount();
    const run = await setup(account);
    expect(run.lines).toEqual([
      HELLO_OK,
      expect.stringMatching(/^registered m_[0-9a-f]{8} at https:\/\/platform\.test$/),
      'daemon running on 127.0.0.1:4243',
    ]);
    expect(daemon.host.add).toHaveBeenCalledWith({ id: 'hello' });
    expect(account.requests.every((r) => r.path.startsWith('/v1/machines'))).toBe(true);
    expect(dir.json('machine.json')).toMatchObject({ accountId: 'user_1' });
  });

  test('with no local profile.json, installs nothing, says so on one line and succeeds', async ({
    dir,
  }) => {
    const run = await setup(fakeAccount());
    expect(run).toMatchObject({
      lines: [expect.stringMatching(/^registered /), 'daemon running on 127.0.0.1:4243'],
      error: null,
    });
    expect(run.stderr).toBe('no local profile.json, nothing installed');
    expect(dir.exists('profile.json')).toBe(false);
    expect(dir.exists('extensions')).toBe(false);
  });

  test('once per machine: an extension installed before is left as it is; the next setup installs nothing', async ({
    dir,
  }) => {
    dir.profile({ extensions: HELLO });
    const account = fakeAccount();
    daemon = fakeHost([marketRow('hello', '0.7.0')]);
    dir.write('installation.json', {
      host: 'local',
      extensions: [{ id: 'hello', version: '0.7.0' }],
    });
    expect((await setup(account)).lines).toContain('hello already installed');
    expect(daemon.host.change).not.toHaveBeenCalled();
    expect(daemon.rows).toEqual([marketRow('hello', '0.7.0')]);
    expect(dir.exists('setup.profile-installed')).toBe(true);
    expect((await setup(account)).lines).toContain(
      'extensions the profile was installed here already; setup installs nothing (agentage extension install)'
    );
  });

  // The bundled kit lists installDisabled: an off entry never starts, and needs no disable after.
  test("this machine's off entries install disabled: enabled: false on the add", async ({
    dir,
  }) => {
    dir.machine({});
    dir.profile({
      extensions: HELLO,
      machines: { [MACHINE_ID]: { off: [HELLO_PKG], config: {} } },
    });
    await setup(fakeAccount());
    expect(daemon.host.add).toHaveBeenCalledWith({ id: 'hello', enabled: false });
    expect(daemon.host.change).not.toHaveBeenCalled();
  });

  test('a profile entry the daemon refuses fails setup naming it; a package that is no extension is skipped', async ({
    dir,
  }) => {
    dir.profile({ extensions: { [HELLO_PKG]: '^1', '@other/thing': '^1' } });
    vi.mocked(daemon.host.add).mockRejectedValueOnce(new DaemonError('NOT_FOUND', 'no hello'));
    const run = await setup(fakeAccount());
    expect(run).toMatchObject({ code: 'extension_failed' });
    expect(run.error).toBe(
      'not installed:\n  hello: no hello\nthe next setup tries those entries again'
    );
    expect(run.lines).toContain('@other/thing: not an extension, skipped');
  });

  test('with the daemon off, setup installs nothing', async ({ dir }) => {
    dir.profile({ extensions: HELLO });
    const run = await setup(fakeAccount(), { daemon: false });
    expect(run.lines).toContain('extensions the daemon is off, nothing installed');
    expect(daemon.host.add).not.toHaveBeenCalled();
  });

  test('an invalid local profile.json fails setup naming the problem', async ({ dir }) => {
    dir.write('profile.json', { version: 0 });
    expect((await setup(fakeAccount())).error).toBe(
      'profile.json is invalid:\n  version: must be 1 (got 0)'
    );
  });

  test('a profile from a file (setup --profile): a later setup says so and installs it', async ({
    dir,
  }) => {
    dir.write('profile.json', { version: 1, extensions: HELLO });
    dir.machine({}, { profileSource: 'file' });
    const run = await setup(fakeAccount());
    expect(run.lines[0]).toBe('profile    from a file (setup --profile)');
    expect(run.lines).toContain(HELLO_OK);
  });

  test('setup --profile makes no call to the account at all', async ({ dir }) => {
    const account = fakeAccount();
    const file = dir.profile({ extensions: {} }, 'p.json');
    expect((await setup(account, { profile: file })).error).toBeNull();
    expect(account.requests).toEqual([]);
  });

  test('signed in to another account than the one this machine is connected to: fails naming both, calling nothing', async ({
    dir,
  }) => {
    const other = fakeAccount('user_2');
    dir.profile({ extensions: HELLO });
    dir.machine({}, { accountId: 'user_1' });
    expect((await setup(other)).error).toBe(
      'this machine is connected to account user_1, but you are signed in as user_2; ' +
        'run agentage setup --disconnect, then agentage setup'
    );
    expect(other.requests).toEqual([]);
  });
});
