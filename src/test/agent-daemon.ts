import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, vi } from 'vitest';
import { runAgentList } from '../commands/agent/agent.js';
import { runAgentRun } from '../commands/agent/agent-run.js';
import { runAgentRuns } from '../commands/agent/agent-runs.js';
import { runAgentShow } from '../commands/agent/agent-show.js';
import { run } from '../program.js';
import { defaultDeps } from '../program-deps.js';

export const row = (n: number, more: object = {}) => ({
  id: `run_${n}`,
  agent: 'memory/ask',
  version: '1.0.0',
  status: 'completed',
  trigger: 'manual',
  where: 'local',
  model: { provider: 'fake', name: 'small' },
  startedAt: '2026-03-04T05:06:00.000Z',
  ms: 1500,
  usage: { turns: 2, toolCalls: 1, toolErrors: 0, tokensIn: 10, tokensOut: 5, credits: 3 },
  title: 'Where is\nthe backup of my notes?',
  ...more,
});
export const FRAMES: [string, object][] = [
  ['run.started', { run: 'run_2', where: 'local', model: { provider: 'fake' } }],
  ['tool.started', { call: 'c1', tool: 'memory_search', args: { query: 'backup' } }],
  ['tool.completed', { call: 'c1', ok: true, ms: 310 }],
  ['input.required', { kind: 'approval' }],
  ['message', { text: 'Daily copies.' }],
  ['run.expired', { limit: 'time', usage: { turns: 2, toolCalls: 1, credits: 3 } }],
];
const sseOf = (frames: [string, object][]): string =>
  frames.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');

let server: Server | undefined;
export const urls: string[] = [];

// Local start times are printed, so each test file runs in UTC; the server closes after each test.
export const useDaemonStub = (): void => {
  let zone: string | undefined;
  beforeAll(() => {
    zone = process.env['TZ'];
    process.env['TZ'] = 'UTC';
  });
  afterAll(() => {
    if (zone === undefined) delete process.env['TZ'];
    else process.env['TZ'] = zone;
  });
  afterEach(() => void server?.close());
};

export type Reply = (url: URL) => [number, unknown];

// Two pages of one run each: run_1, then run_2.
export const answer: Reply = (url) => {
  if (url.pathname.endsWith('_runs') || url.pathname.endsWith('/runs')) {
    const second = url.searchParams.get('cursor') === 'next';
    const meta = { nextCursor: second ? null : 'next', total: 2 };
    return [200, { success: true, data: [row(second ? 2 : 1)], meta }];
  }
  return [200, { success: true, data: row(2, { status: 'expired', output: 'Daily copies.' }) }];
};

export const daemon = async (reply = answer, frames = FRAMES): Promise<number> => {
  server?.close();
  urls.length = 0;
  server = createServer((req, res) => {
    urls.push(req.url ?? '');
    const url = new URL(req.url ?? '', 'http://daemon');
    if (url.pathname.endsWith('/events')) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      return void res.end(sseOf(frames));
    }
    const [status, body] = reply(url);
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
};

export const exec = async (port: number, args: string[], columns?: number) => {
  let out = '';
  let err = '';
  const write = (text: string): void => void (out += text);
  const agent = {
    port: async () => port,
    write,
    onInterrupt: () => () => undefined,
    columns: () => columns,
  };
  const log = vi.spyOn(console, 'log').mockImplementation((t) => write(`${t}\n`));
  const code = await run(['node', 'agentage', 'agent', ...args], {
    ...defaultDeps,
    updateHint: () => null,
    refreshUpdateCache: async () => undefined,
    agent: {
      ...defaultDeps.agent,
      list: (o) => runAgentList(o, agent),
      run: (o) => runAgentRun(o, agent),
      runs: (o) => runAgentRuns(o, agent),
      show: (o) => runAgentShow(o, agent),
    },
    writeOut: write,
    writeErr: (text) => void (err += text),
  });
  log.mockRestore();
  return { code, out, err };
};
