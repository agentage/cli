import { describe, expect } from 'vitest';
import { daemon, exec, useDaemonStub, type Reply } from '../../test/agent-daemon.js';
import { test } from '../../test/config-dir.js';
import { duration } from './run-format.js';
import { runView } from './run-view.js';

useDaemonStub();

const host: [number, unknown] = [
  200,
  { extensions: [{ agents: [{ id: 'memory/ask', title: 'Ask', tools: [], model: 'fast' }] }] },
];
const withMeta =
  (meta?: object): Reply =>
  (url) =>
    url.pathname === '/agent/memory' ? [200, { success: true, data: [], meta }] : host;
const list = async (reply: Reply, args: string[] = []) =>
  exec(await daemon(reply), ['list', ...args]);

describe('agent list engine', () => {
  const engine = { provider: 'copilot', ready: false, problem: 'sign in to Copilot' };

  test('one line after the table; --json has meta.engine', async () => {
    const ready = await list(withMeta({ engine: { provider: 'copilot', ready: true } }));
    expect(ready.out).toMatch(/\nEngine: Copilot sign-in, ready\.\n$/);
    const not = await list(withMeta({ engine }));
    expect(not.out).toContain('Engine: Copilot sign-in, not ready: sign in to Copilot\n');
    const json = await list(withMeta({ engine }), ['--json']);
    expect(JSON.parse(json.out).meta).toEqual({ engine });
  });

  test('a daemon with no engine, or with no such route, gives no line', async () => {
    const gone: Reply = (url) => (url.pathname === '/agent/memory' ? [404, {}] : host);
    for (const reply of [withMeta(), gone]) {
      const got = await list(reply);
      expect(got.code).toBe(0);
      expect(got.out).not.toContain('Engine');
    }
    expect(JSON.parse((await list(withMeta(), ['--json'])).out)).not.toHaveProperty('meta');
  });
});

describe('agent run --json refusal', () => {
  const refusal =
    (status: number, code?: string): Reply =>
    () => [status, code ? { success: false, error: { code, message: 'No.' } } : {}];
  const ask = async (reply: Reply, args = ['--json']) =>
    exec(await daemon(reply), ['run', 'probe/nope', 'ping', ...args]);

  test.each([
    [404, 'AGENT_NOT_FOUND', 2],
    [400, 'VALIDATION_ERROR', 2],
    [409, 'AGENT_REFUSED', 1],
    [503, 'ENGINE_UNAVAILABLE', 3],
  ])('%i %s is one JSON line, the sentence and exit %i', async (status, code, exit) => {
    const got = await ask(refusal(status, code));
    expect(got).toMatchObject({ code: exit, err: 'No.\n' });
    expect(got.out).toBe(`{"success":false,"error":{"code":"${code}","message":"No."}}\n`);
  });

  test('no runner is one line too; without --json stdout stays empty', async () => {
    const none = await ask(refusal(404));
    expect(none.code).toBe(3);
    expect(JSON.parse(none.out).error.code).toBe('no_agent_runner');
    expect((await ask(refusal(404, 'AGENT_NOT_FOUND'), [])).out).toBe('');
  });
});

describe('agent run lines', () => {
  const place = (model: object, where = 'local'): string => {
    let out = '';
    runView('memory/ask', (text) => void (out += text))({ type: 'run.started', where, model });
    return out.split('\n')[0]!.trim();
  };
  const head = 'memory/ask runs on this machine. The prompt and the text that it reads';

  test('the place line names the agent, the place and who gets the text', () => {
    expect(place({ provider: 'copilot', name: 'm-1' })).toBe(`${head} go to GitHub Copilot (m-1).`);
    expect(place({ provider: 'own-key', name: 'm-1' })).toBe(
      `${head} go to the model provider of your key (m-1).`
    );
    expect(place({ provider: 'local', name: 'm-1' })).toBe(`${head} stay on this machine (m-1).`);
    expect(place({ provider: 'host' }, 'cloud')).toContain('runs in the cloud.');
  });

  test('a time under one second is in ms, else in s', () => {
    expect([31, 999.6, 1400].map(duration)).toEqual(['31 ms', '1.0 s', '1.4 s']);
  });
});
