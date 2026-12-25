import { createServer, type RequestListener, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterEach, describe, expect, vi } from 'vitest';
import { run } from '../../program.js';
import { defaultDeps } from '../../program-deps.js';
import { test } from '../../test/config-dir.js';
import { runAgentList } from './agent.js';
import { runAgentRun } from './agent-run.js';

const ROW = { id: 'memory/ask', title: 'Ask your memory', tools: ['a', 'b'], model: 'balanced' };
const ASK = ['run', 'memory/ask', 'backup?'];
type Frame = [string, object];
const START: Frame = ['run.started', { run: 'run_9', where: 'local', model: { provider: 'fake' } }];
const DONE: Frame[] = [
  START,
  ['tool.started', { call: 'c1', tool: 'memory_search', args: { query: 'backup' } }],
  ['tool.completed', { call: 'c1', ok: true, ms: 310 }],
  ['message.delta', { text: 'Daily copies.' }],
  ['message', { text: 'Daily copies.' }],
  ['run.completed', { usage: { turns: 3, toolCalls: 1, credits: 4 } }],
];
const sse = (frames: Frame[]): string =>
  frames.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');
let server: Server | undefined;
let seen: { url?: string; key?: unknown; body: string };
afterEach(() => void server?.close());
const listen = async (handler: RequestListener): Promise<number> => {
  server?.close();
  server = createServer(handler);
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
};

const daemon = (reply: Frame[] | object, status = 201, rows: object[] = [ROW]) =>
  listen((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += String(chunk)));
    req.on('end', () => {
      seen = { url: req.url, key: req.headers['idempotency-key'], body };
      const stream = req.method === 'POST' && Array.isArray(reply);
      const doc = req.method === 'GET' ? { extensions: [{ agents: rows }, {}] } : reply;
      res.writeHead(req.method === 'GET' ? 200 : status, {
        'content-type': stream ? 'text/event-stream' : 'application/json',
      });
      res.end(stream ? sse(reply as Frame[]) : JSON.stringify(doc));
    });
  });

const exec = async (port: number, args: string[], interrupt = false) => {
  let out = '';
  let err = '';
  let stop = (): void => undefined;
  const write = (text: string): void => {
    out += text;
    if (interrupt) stop();
  };
  const onInterrupt = (fn: () => void) => ((stop = fn), () => undefined);
  const agent = { port: async () => port, write, onInterrupt };
  const log = vi.spyOn(console, 'log').mockImplementation((t) => write(`${t}\n`));
  const code = await run(['node', 'agentage', 'agent', ...args], {
    ...defaultDeps,
    updateHint: () => null,
    refreshUpdateCache: async () => undefined,
    agent: {
      ...defaultDeps.agent,
      list: (o) => runAgentList(o, agent),
      run: (o) => runAgentRun(o, agent),
    },
    writeOut: write,
    writeErr: (text) => void (err += text),
  });
  log.mockRestore();
  return { code, out, err };
};

describe('agent list and run', () => {
  test('list: a line each, a sentence for none, --json rows', async () => {
    const two = [ROW, { ...ROW, id: 'memory/tidy', writes: true }];
    const { out } = await exec(await daemon([], 201, two), ['list']);
    expect(out).toContain('memory/ask     Ask your memory    tools: 2    writes: none    model:');
    expect(out).toContain('writes: yes');
    expect((await exec(await daemon([], 201, []), ['list'])).out).toMatch(/has agents\.\n$/);
    const json = await exec(await daemon([]), ['list', '--json']);
    expect(JSON.parse(json.out)).toEqual({ success: true, data: [ROW] });
  });

  test('run: sends the question; the place, the tool, the answer, the summary', async () => {
    const { out } = await exec(await daemon(DONE), ASK);
    expect(out.split('\n')).toEqual([
      '  memory/ask runs on this machine. The prompt and the text that it reads go nowhere (test engine).',
      `  memory_search  ${'"backup"'.padEnd(40)}310 ms`,
      'Daily copies.',
      'run_9  completed  3 turns  1 tool calls  4 credits',
      '',
    ]);
    expect(seen).toMatchObject({ url: '/agent/memory/ask/runs', key: expect.any(String) });
    expect(seen.body).toBe('{"input":{"question":"backup?"},"stream":true}');
  });

  test('--json: one event a line; a failed, expired or cut run is exit 1', async () => {
    const json = await exec(await daemon(DONE), [...ASK, '--json']);
    expect(json.out.trim().split('\n')).toHaveLength(DONE.length);
    const error = { error: 'model', message: 'no quota' };
    const failed = await exec(await daemon([['run.failed', error]]), ASK);
    expect(failed).toMatchObject({ code: 1, err: 'the run failed: model: no quota\n' });
    const late = await exec(await daemon([['run.expired', { limit: 'time' }]]), ASK);
    expect(late).toMatchObject({ code: 1, err: 'the run expired: the time limit\n' });
    const cut = await exec(await daemon([START]), ASK);
    expect(cut.err).toBe('the stream ended before the run did\n');
  });

  test('exit 2: a bad name or unknown agent; exit 3: no runner or no daemon', async () => {
    const unknown = { success: false, error: { code: 'AGENT_NOT_FOUND', message: 'no such' } };
    const port = await daemon(unknown, 404);
    expect((await exec(port, ['run', 'memory', 'q'])).code).toBe(2);
    expect(await exec(port, ASK)).toMatchObject({ code: 2, err: 'no such\n' });
    expect((await exec(await daemon({}, 404), ASK)).code).toBe(3);
    const off = { success: false, error: { code: 'ENGINE_UNAVAILABLE', message: 'Set a key.' } };
    expect(await exec(await daemon(off, 503), ASK)).toMatchObject({ code: 3, err: 'Set a key.\n' });
    server?.close();
    expect((await exec(port, ASK)).code).toBe(3);
  });

  test('Ctrl-C cancels the run and waits for run.cancelled', async () => {
    let end = (): void => undefined;
    const port = await listen((req, res) => {
      if (req.url?.endsWith('/runs/run_9/cancel')) return (end(), void res.end('{}'));
      res.writeHead(201, { 'content-type': 'text/event-stream' });
      res.write(sse([START]));
      end = () => void res.end(sse([['run.cancelled', {}]]));
    });
    const got = await exec(port, ASK, true);
    expect(got).toMatchObject({ code: 1, err: 'the run cancelled\n' });
    expect(got.out).toContain('run_9  cancelled  0 turns');
  });
});
