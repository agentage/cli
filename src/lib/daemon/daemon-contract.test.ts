import * as kit from '@agentage/extension/contracts';
import { afterEach, describe, expect } from 'vitest';
import { runDaemonStatus, settled } from '../../commands/daemon/daemon.js';
import { installationsOf } from '../../core/profile/installations.js';
import { output, test } from '../../test/config-dir.js';
import { serve, type Served } from '../../test/serve.js';
import { DAEMON_SERVICE, PROTOCOL } from './daemon-contract.js';
import { provenPort } from './daemon-probe.js';
import { stopDaemon } from './daemon-stop.js';
import { hostClient } from './host-client.js';

let served: Served | undefined;
afterEach(async () => {
  await served?.close();
  served = undefined;
});

const ROW = { id: 'probe', version: '0.7.0', state: 'running' };
const HEALTH = {
  status: 'ok',
  service: DAEMON_SERVICE,
  pid: process.pid,
  version: '9.0.0',
  protocol: PROTOCOL,
  extensions: [ROW],
};
const LISTED = { ...ROW, source: 'market', enabled: true };

const statusOf = async () => {
  let status: unknown;
  const { lines } = await output(async () => (status = await runDaemonStatus()));
  return { lines, status };
};

describe('the daemon contract of the kit', () => {
  test('the constants are the ones of the kit, and its schemas take what these tests send', () => {
    expect([PROTOCOL, DAEMON_SERVICE]).toEqual([kit.DAEMON_PROTOCOL, kit.DAEMON_SERVICE]);
    expect(kit.DaemonHealthSchema.parse(HEALTH)).toEqual(HEALTH);
    expect(kit.DaemonExtensionRowSchema.parse(LISTED)).toEqual(LISTED);
  });

  test('a key of a newer daemon passes through to --json', async ({ dir }) => {
    const health = { ...HEALTH, mood: 'fine', extensions: [{ ...ROW, cpu: 3 }] };
    served = await serve((req) => [
      200,
      req.url === '/health' ? health : { success: true, data: [{ ...LISTED, cpu: 3 }] },
    ]);
    dir.write('daemon.json', { pid: process.pid, port: served.port, mood: 'fine' });
    expect((await statusOf()).status).toMatchObject({ running: true, ...health });
    expect(await hostClient(served.port).list()).toEqual([{ ...LISTED, cpu: 3 }]);
  });

  test('a state of a newer daemon is shown as it is: still ours, not failed, not waited for', async ({
    dir,
  }) => {
    const paused = { ...ROW, state: 'paused' };
    const health = { ...HEALTH, status: 'degraded', extensions: [paused] };
    expect(kit.DaemonHealthSchema.safeParse(health).success).toBe(false);
    served = await serve(() => [200, health]);
    dir.write('daemon.json', { pid: process.pid, port: served.port });
    const { lines, status } = await statusOf();
    expect(lines.slice(1)).toEqual([
      '  probe 0.7.0 paused',
      '  degraded: the daemon gave no reason',
    ]);
    expect(status).toMatchObject({ running: true, extensions: [paused] });
    expect(await settled(served.port)).toEqual([]);
    expect(installationsOf([{ ...LISTED, state: 'paused' }])[0]?.state).toBe('stopped');
  });

  test('a daemon.json whose port answers as another service is not ours: nothing is signalled', async ({
    dir,
  }) => {
    served = await serve(() => [200, { ...HEALTH, service: 'other-daemon' }]);
    dir.write('daemon.json', { pid: process.pid, port: served.port });
    expect(await provenPort()).toBeNull();
    expect((await statusOf()).lines).toEqual([
      `daemon: not running (pid ${process.pid} of daemon.json lives, but 127.0.0.1:${served.port} answers as another program)`,
    ]);
    expect(await stopDaemon()).toEqual({ stale: process.pid });
    expect(dir.exists('daemon.json')).toBe(false);
  });
});
