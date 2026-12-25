import { describe, expect, vi } from 'vitest';
import { type MachineFile, NO_MACHINE } from '../../core/profile/machine.js';
import { fakeAccount, type FakeAccount } from '../../test/account.js';
import { output, test } from '../../test/config-dir.js';
import { type HostRow } from '../../lib/daemon/daemon-contract.js';
import { reportInstallations, reporting, type LastReport, type ReportDeps } from './report.js';

const MACHINE: MachineFile = { ...NO_MACHINE, id: 'm_0000beef', name: 'box', accountId: 'user_1' };
const ROWS: HostRow[] = [
  { id: 'notes', version: '1.2.0', source: 'market', state: 'running', enabled: true },
  { id: 'mine', version: '0.0.1', source: '/home/me/mine', state: 'failed', enabled: true },
];

const setup = (over: Partial<ReportDeps> = {}, account: FakeAccount = fakeAccount()) => {
  account.machines.set(MACHINE.id, { name: 'box' });
  let saved: LastReport | null = null;
  const deps: ReportDeps = {
    account: async () => account.account(),
    machine: () => MACHINE,
    rows: async () => ROWS,
    last: () => saved,
    save: (report) => void (saved = report),
    now: () => Date.parse('2026-12-13T10:00:00Z'),
    ...over,
  };
  return { account, deps, saved: () => saved };
};

describe('the installations report', () => {
  test('sends the whole list, id version mode state only, and keeps the time and count', async () => {
    const { account, deps, saved } = setup();
    expect(await reportInstallations('always', deps)).toBe(true);
    expect(account.requests).toHaveLength(1);
    expect(account.requests[0]).toMatchObject({
      method: 'PUT',
      path: '/v1/machines/m_0000beef/installations',
      body: {
        installations: [
          { id: 'mine', version: '0.0.1', mode: 'dev', state: 'failed' },
          { id: 'notes', version: '1.2.0', mode: 'release', state: 'running' },
        ],
      },
    });
    expect(JSON.stringify(account.requests[0]?.body)).not.toContain('/home/me');
    expect(saved()).toMatchObject({ at: '2026-12-13T10:00:00.000Z', count: 2 });
  });

  test('changed: skips an unchanged list within 12 h, sends it again when stale or changed', async () => {
    const { account, deps } = setup();
    await reportInstallations('always', deps);
    expect(await reportInstallations('changed', deps)).toBe(false);
    expect(account.requests).toHaveLength(1);
    const later = { ...deps, now: () => Date.parse('2026-12-14T00:00:00Z') };
    expect(await reportInstallations('changed', later)).toBe(true);
    const changed = { ...later, rows: async () => ROWS.slice(1) };
    expect(await reportInstallations('changed', changed)).toBe(true);
    expect(account.requests).toHaveLength(3);
  });

  test.for<[string, Partial<ReportDeps>]>([
    ['signed out', { account: async () => null }],
    ['machine not connected', { machine: () => ({ ...MACHINE, accountId: null }) }],
    ['no machine file', { machine: () => null }],
    ['no daemon', { rows: async () => null }],
  ])('%s: skips quietly and sends nothing', async ([, over]) => {
    const { account, deps } = setup(over);
    const run = await output(async () => {
      expect(await reportInstallations('always', deps)).toBe(false);
    });
    expect(account.requests).toHaveLength(0);
    expect(run).toMatchObject({ stdout: '', stderr: '', error: null });
  });

  test.for([503, 'network', 'timeout'] as const)(
    'the platform answers %s: one try, no throw, no output, nothing saved',
    async (how) => {
      const { account, deps, saved } = setup();
      account.fail('machines', how);
      const run = await output(async () => {
        expect(await reportInstallations('always', deps)).toBe(false);
      });
      expect(account.requests).toHaveLength(1);
      expect(saved()).toBeNull();
      expect(run).toMatchObject({ stdout: '', stderr: '', error: null });
    }
  );

  test("another signed-in account than the machine's: skips, sends nothing", async () => {
    const { account, deps } = setup({}, fakeAccount('user_2'));
    expect(await reportInstallations('always', deps)).toBe(false);
    expect(account.requests).toHaveLength(0);
  });

  test('a seam that never answers ends the report at 4 s with false', async () => {
    vi.useFakeTimers();
    try {
      const { account, deps } = setup({ rows: () => new Promise(() => undefined) });
      const done = reportInstallations('always', deps);
      await vi.advanceTimersByTimeAsync(4_000);
      expect(await done).toBe(false);
      expect(account.requests).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  test('rows that come after the 4 s stop the report before it calls the platform', async () => {
    vi.useFakeTimers();
    try {
      const late = (): Promise<HostRow[]> =>
        new Promise((resolve) => setTimeout(() => resolve(ROWS), 5_000));
      const { account, deps } = setup({ rows: late });
      const done = reportInstallations('always', deps);
      await vi.advanceTimersByTimeAsync(6_000);
      expect(await done).toBe(false);
      expect(account.requests).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a platform without the route (404) is tolerated', async () => {
    const { deps } = setup({
      account: async () => ({
        ...fakeAccount().account(),
        machines: async () =>
          new Response(JSON.stringify({ error: { code: 'NOT_FOUND' } }), { status: 404 }),
      }),
    });
    expect(await reportInstallations('always', deps)).toBe(false);
  });

  test('a throwing seam never reaches the command, and AGENTAGE_DEBUG=1 prints one line', async () => {
    const { deps } = setup({
      rows: async () => {
        throw new Error('daemon gone');
      },
    });
    process.env['AGENTAGE_DEBUG'] = '1';
    try {
      const run = await output(async () => {
        expect(await reportInstallations('always', deps)).toBe(false);
      });
      expect(run.stderr.trim()).toBe('report: daemon gone');
    } finally {
      delete process.env['AGENTAGE_DEBUG'];
    }
  });

  test('reporting runs the report after the command, a failed one too, and returns or throws what the command did', async () => {
    const report = vi.fn(async () => true);
    expect(
      await reporting(
        async (n: number) => n + 1,
        () => true,
        report
      )(1)
    ).toBe(2);
    const failing = reporting(
      async () => Promise.reject(new Error('install failed')),
      () => true,
      report
    );
    await expect(failing(undefined)).rejects.toThrow('install failed');
    expect(report).toHaveBeenCalledTimes(2);
    await reporting(
      async () => 1,
      () => false,
      report
    )(undefined);
    expect(report).toHaveBeenCalledTimes(2);
  });
});
