import { describe, expect } from 'vitest';
import { fakeAccount, type FakeAccount } from '../../test/account.js';
import { test } from '../../test/config-dir.js';
import { readMachine } from '../../core/profile/machine.js';
import { type LastReport, type ReportDeps } from '../extension/report.js';
import { summaryLines } from '../extension/row-lines.js';
import { gatherWithAccount } from './account-status.js';

describe('agentage status and the account', () => {
  test('machine.registered: false before setup registered it, true after, null when unreachable or signed out', async ({
    dir,
  }) => {
    dir.machine();
    const account = fakeAccount();
    const registered = async (a: FakeAccount | null) =>
      (await gatherWithAccount(a?.account() ?? null)).status.machine.registered;
    expect(await registered(account)).toBe(false);
    account.machines.set('m_0000beef', { name: 'box' });
    expect(await registered(account)).toBe(true);
    expect(await registered(null)).toBeNull();
    account.fail('machines', 503);
    expect(await registered(account)).toBeNull();
  });

  test('with no platform, machine.registered is null and no route is called', async ({ dir }) => {
    dir.machine();
    const account = fakeAccount();
    const none = { ...account.account(), platform: async () => null };
    expect((await gatherWithAccount(none)).status.machine).toMatchObject({
      registered: null,
      platform: null,
    });
    expect(account.requests).toEqual([]);
  });

  test('the profile line shows the local copy and asks the account only whether it knows the machine', async ({
    dir,
  }) => {
    dir.profile({ extensions: {} });
    dir.machine({}, { profileSource: 'file' });
    const account = fakeAccount();
    const { status } = await gatherWithAccount(account.account());
    expect(summaryLines(status).find((line) => line.startsWith('profile'))).toBe(
      'profile    version 1 (source: file)'
    );
    expect(account.requests.map((r) => r.path)).toEqual(['/v1/machines/m_0000beef/seen']);
  });

  test('machine.reported and the reported line show the last report; without one there is none', async ({
    dir,
  }) => {
    dir.machine();
    const account = fakeAccount();
    account.machines.set('m_0000beef', { name: 'box' });
    const before = (await gatherWithAccount(account.account())).status;
    expect(before.machine.reported).toBeNull();
    expect(summaryLines(before)).toHaveLength(3);
    dir.write(
      'installations-report.json',
      JSON.stringify({ at: '2026-12-13T10:00:00.000Z', count: 2, digest: 'x' })
    );
    const { status } = await gatherWithAccount(account.account());
    expect(status.machine.reported).toEqual({ at: '2026-12-13T10:00:00.000Z', count: 2 });
    expect(summaryLines(status)[3]).toContain('2 to your account at 2026-12-13T10:00:00.000Z');
  });

  test('status reports what the machine runs when it changed, and not again while it is the same', async ({
    dir,
  }) => {
    dir.machine({}, { accountId: 'user_1' });
    const account = fakeAccount();
    account.machines.set('m_0000beef', { name: 'box' });
    let saved: LastReport | null = null;
    const deps: ReportDeps = {
      account: async () => account.account(),
      machine: () => readMachine(),
      rows: async () => [
        { id: 'notes', version: '1.0.0', source: 'market', state: 'running', enabled: true },
      ],
      last: () => saved,
      save: (report) => void (saved = report),
      now: Date.now,
    };
    const put = () => account.requests.filter((r) => r.path.endsWith('/installations'));
    const first = (await gatherWithAccount(account.account(), deps)).status;
    expect(put()).toHaveLength(1);
    expect(first.machine.reported).toMatchObject({ count: 1 });
    await gatherWithAccount(account.account(), deps);
    expect(put()).toHaveLength(1);
  });
});
