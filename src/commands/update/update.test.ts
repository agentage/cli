import { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';
import { CliError, DaemonError } from '../../lib/json-output.js';
import type { UpdateInfo } from '../../lib/update/update-check.js';
import { installLatest, registerUpdate, runUpdate, type UpdateDeps } from './update.js';

const moved = [{ id: 'probe', from: '1.0.0', to: '1.1.0', updated: true }];

const stepDeps = (logs: string[], order: string[]) => ({
  present: vi.fn(() => true),
  inProcess: vi.fn(async (_opts: { check?: boolean }): Promise<unknown> => {
    order.push('extensions');
    return moved;
  }),
  child: vi.fn(async (_opts: { json?: boolean }): Promise<{ data: unknown } | null> => {
    order.push('child');
    return { data: moved };
  }),
  daemonOff: vi.fn(() => false),
  report: vi.fn(async (_when: string) => {}),
  log: (m: string) => void logs.push(m),
});

const makeDeps = (status: UpdateInfo['status'], over: Partial<UpdateDeps> = {}) => {
  const logs: string[] = [];
  const order: string[] = [];
  const extensions = stepDeps(logs, order);
  const install = over.install ?? vi.fn(async () => {});
  const releaseLock = over.releaseLock ?? vi.fn(() => {});
  const restartDaemon = over.restartDaemon ?? vi.fn(async () => true);
  const deps: UpdateDeps = {
    restartDaemon,
    check: async () => ({ status, message: null }),
    install,
    acquireLock: over.acquireLock ?? (() => true),
    releaseLock,
    log: (m) => logs.push(m),
    extensions,
  };
  return { deps, logs, order, extensions, install, releaseLock, restartDaemon };
};

describe('update', () => {
  it('installs (and releases the lock) when an update is available', async () => {
    const h = makeDeps({ kind: 'update-available', latest: '0.0.9' });
    await runUpdate({}, h.deps);
    expect(h.install).toHaveBeenCalledOnce();
    expect(h.logs.join()).toContain('Updated');
    expect(h.releaseLock).toHaveBeenCalledOnce();
    expect(h.restartDaemon).toHaveBeenCalledOnce();
  });

  it('a daemon that cannot restart after the install fails nothing and says so', async () => {
    const restartDaemon = vi.fn(async () => Promise.reject(new Error('port 4243 is in use')));
    const h = makeDeps({ kind: 'update-available', latest: '0.0.9' }, { restartDaemon });
    expect(await runUpdate({}, h.deps)).toMatchObject({ updated: true });
    expect(h.logs).toContain('daemon not restarted: port 4243 is in use');
  });

  it('installs when the running version is unsupported', async () => {
    const h = makeDeps({ kind: 'unsupported', latest: '0.0.9', minSupported: '0.0.5' });
    await runUpdate({}, h.deps);
    expect(h.install).toHaveBeenCalledOnce();
  });

  it('does not install when already current', async () => {
    const h = makeDeps({ kind: 'current' });
    await runUpdate({}, h.deps);
    expect(h.install).not.toHaveBeenCalled();
    expect(h.restartDaemon).not.toHaveBeenCalled();
    expect(h.logs.join()).toContain('latest');
  });

  it('does not install when the registry is unreachable', async () => {
    const h = makeDeps({ kind: 'unknown' });
    await runUpdate({}, h.deps);
    expect(h.install).not.toHaveBeenCalled();
  });

  it('--check reports without installing, even when behind', async () => {
    const h = makeDeps({ kind: 'update-available', latest: '0.0.9' });
    await runUpdate({ check: true }, h.deps);
    expect(h.install).not.toHaveBeenCalled();
    expect(h.logs.join()).toContain('Update available');
  });

  it('refuses to install when another update holds the lock', async () => {
    const h = makeDeps({ kind: 'update-available', latest: '0.0.9' }, { acquireLock: () => false });
    await runUpdate({}, h.deps);
    expect(h.install).not.toHaveBeenCalled();
    expect(h.logs.join()).toContain('in progress');
    expect(h.releaseLock).not.toHaveBeenCalled();
  });

  it('releases the lock when the install throws (finally path)', async () => {
    const h = makeDeps(
      { kind: 'update-available', latest: '0.0.9' },
      {
        install: vi.fn(async () => {
          throw new Error('npm exploded');
        }),
      }
    );
    await expect(runUpdate({}, h.deps)).rejects.toThrow('npm exploded');
    expect(h.releaseLock).toHaveBeenCalledOnce();
  });
});

describe('update and the extensions', () => {
  const behind: UpdateInfo['status'] = { kind: 'update-available', latest: '0.0.9' };

  it('a current cli: the cli step, then the extension step in this process', async () => {
    const h = makeDeps({ kind: 'current' });
    const result = await runUpdate({}, h.deps);
    expect(result.extensions).toEqual(moved);
    expect(h.extensions.inProcess).toHaveBeenCalledExactlyOnceWith({ check: undefined });
    expect(h.extensions.child).not.toHaveBeenCalled();
    expect(h.logs[0]).toContain('latest version');
  });

  it('a new cli: restarts the daemon, then runs the child, not the in-process step', async () => {
    const h = makeDeps(behind);
    h.restartDaemon = vi.fn(async () => h.order.push('restart'));
    h.deps.restartDaemon = h.restartDaemon;
    h.deps.install = async () => void h.order.push('install');
    expect((await runUpdate({ json: true }, h.deps)).extensions).toEqual(moved);
    expect(h.order).toEqual(['install', 'restart', 'child']);
    expect(h.extensions.child).toHaveBeenCalledWith({ json: true });
    expect(h.extensions.inProcess).not.toHaveBeenCalled();
  });

  it('a child that cannot start: one line, then the step in this process', async () => {
    const h = makeDeps(behind);
    h.extensions.child.mockResolvedValue(null);
    expect((await runUpdate({}, h.deps)).extensions).toEqual(moved);
    expect(h.extensions.inProcess).toHaveBeenCalledOnce();
    expect(h.logs.join()).toContain('did not start');
  });

  it('--check reports both and changes nothing', async () => {
    const h = makeDeps(behind);
    expect((await runUpdate({ check: true }, h.deps)).extensions).toEqual(moved);
    expect(h.extensions.inProcess).toHaveBeenCalledExactlyOnceWith({ check: true });
    expect(h.extensions.child).not.toHaveBeenCalled();
    expect(h.install).not.toHaveBeenCalled();
  });

  it('--no-extensions updates only the cli', async () => {
    const h = makeDeps(behind);
    const result = await runUpdate({ extensions: false }, h.deps);
    expect(result).toMatchObject({ updated: true, extensions: null });
    expect(h.order).toEqual([]);
    expect(h.extensions.present).not.toHaveBeenCalled();
  });

  it('no market extension: one line, nothing runs', async () => {
    const h = makeDeps({ kind: 'current' });
    h.extensions.present.mockReturnValue(false);
    expect((await runUpdate({}, h.deps)).extensions).toBeNull();
    expect(h.logs).toContain('no extensions to update');
    expect(h.order).toEqual([]);
  });

  it('a failed extension step keeps the cli result and fails the run', async () => {
    const h = makeDeps(behind);
    h.extensions.child.mockRejectedValue(new CliError('extension_failed', 'probe: no version'));
    const error = await runUpdate({}, h.deps).catch((e: unknown) => e);
    expect(error).toMatchObject({
      code: 'extension_failed',
      message: 'extensions not updated: probe: no version',
      details: { cli: { updated: true, latest: '0.0.9' } },
    });
    expect(h.logs.join()).toContain('Updated.');
  });

  it("keeps the daemon's code and details beside the cli result", async () => {
    const h = makeDeps({ kind: 'current' });
    const error = new DaemonError('INSTALL_FAILED', 'no probe', 502, { id: 'probe' });
    h.extensions.inProcess.mockRejectedValue(error);
    await expect(runUpdate({}, h.deps)).rejects.toMatchObject({
      code: 'INSTALL_FAILED',
      details: { id: 'probe', cli: { updated: false } },
    });
  });

  it('a switched off daemon skips the step with one line and says why', async () => {
    for (const status of [behind, { kind: 'current' } as const]) {
      const h = makeDeps(status);
      h.extensions.daemonOff.mockReturnValue(true);
      const result = await runUpdate({}, h.deps);
      expect(result).toMatchObject({ extensions: null, skipped: 'daemon_disabled' });
      expect(h.logs).toContain('extensions not updated: the daemon is off');
      expect(h.order.filter((s) => s !== 'extensions')).toEqual([]);
      expect(h.extensions.inProcess).not.toHaveBeenCalled();
      expect(h.extensions.report).not.toHaveBeenCalled();
    }
  });

  it.each([
    ['in process', { kind: 'current' } as const, 'always'],
    ['after a child', behind, 'changed'],
  ])('reports once %s, and never with --check', async (_name, status, when) => {
    const h = makeDeps(status);
    await runUpdate({}, h.deps);
    expect(h.extensions.report).toHaveBeenCalledExactlyOnceWith(when);
    const check = makeDeps(status);
    await runUpdate({ check: true }, check.deps);
    expect(check.extensions.report).not.toHaveBeenCalled();
  });

  it('reports once when the step fails, and when the child cannot start', async () => {
    const failed = makeDeps(behind);
    failed.extensions.child.mockRejectedValue(new Error('boom'));
    await expect(runUpdate({}, failed.deps)).rejects.toThrow('boom');
    expect(failed.extensions.report).toHaveBeenCalledOnce();
    const fallback = makeDeps(behind);
    fallback.extensions.child.mockResolvedValue(null);
    await runUpdate({}, fallback.deps);
    expect(fallback.extensions.report).toHaveBeenCalledExactlyOnceWith('always');
  });

  it('a failed cli step runs no extension step', async () => {
    const h = makeDeps(behind, { install: async () => Promise.reject(new Error('npm failed')) });
    await expect(runUpdate({}, h.deps)).rejects.toThrow('npm failed');
    expect(h.order).toEqual([]);
    const locked = makeDeps(behind, { acquireLock: () => false });
    expect((await runUpdate({}, locked.deps)).extensions).toBeNull();
    expect(locked.order).toEqual([]);
  });

  it('registers --check, --no-extensions and the description', async () => {
    const action = vi.fn(async (_opts: unknown) => {});
    const program = new Command();
    registerUpdate(program, action);
    await program.parseAsync(['update', '--no-extensions'], { from: 'user' });
    expect(action.mock.calls[0]?.[0]).toEqual({ extensions: false });
    expect(program.commands[0]?.description()).toContain('each market extension');
  });
});

describe('installLatest', () => {
  const ok = async (): Promise<string> => '10.9.0';

  it('runs a global npm install of the latest CLI', async () => {
    const run = vi.fn(async () => ({ code: 0, stdout: 'added 1 package', stderr: '' }));
    await installLatest(run, ok);
    expect(run).toHaveBeenCalledWith(['install', '-g', '@agentage/cli@latest'], {
      timeoutMs: 300_000,
    });
  });

  it("surfaces npm's last lines when the install fails", async () => {
    const stderr = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n');
    const run = vi.fn(async () => ({ code: 243, stdout: '', stderr }));
    const message = await installLatest(run, ok).then(
      () => '',
      (e: unknown) => String(e)
    );
    expect(message).toContain('npm install failed (exit 243)');
    expect(message).toContain('line 29');
    expect(message).not.toContain('line 19');
  });

  it('refuses before installing when npm is older than 10', async () => {
    const run = vi.fn();
    const old = async (): Promise<string> => {
      throw new Error('npm 10 or newer is required (found 9.8.1)');
    };
    await expect(installLatest(run, old)).rejects.toThrow('found 9.8.1');
    expect(run).not.toHaveBeenCalled();
  });

  it('returns the result for --json: installed, status, latest, updated', async () => {
    const h = makeDeps({ kind: 'update-available', latest: '0.0.9' });
    expect(await runUpdate({ json: true }, h.deps)).toMatchObject({
      status: 'update-available',
      latest: '0.0.9',
      updated: true,
    });
    const check = makeDeps({ kind: 'current' });
    expect(await runUpdate({ check: true }, check.deps)).toMatchObject({
      status: 'current',
      latest: null,
      updated: false,
    });
  });
});
