import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterEach, describe, expect, vi } from 'vitest';
import { run } from '../../program.js';
import { defaultDeps } from '../../program-deps.js';
import { test } from '../../test/config-dir.js';
import { agentDeps, runAgentList, type AgentDeps } from './agent.js';
import { runAgentRun } from './agent-run.js';

type Frame = [string, object];
const START: Frame = ['run.started', { run: 'run_9', where: 'local', model: { provider: 'fake' } }];
const END: Frame = ['run.completed', {}];
const ASK = ['run', 'memory/ask', 'backup?'];
let server: Server | undefined;
let headers: IncomingHttpHeaders = {};
let stop = (): void => undefined;

afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  vi.unstubAllEnvs();
});

// With no frames the request is never answered: Ctrl-C comes while the run has not started.
const daemon = async (frames?: Frame[]): Promise<number> => {
  server = createServer((req, res) => {
    headers = req.headers;
    if (!frames) return stop();
    res.writeHead(201, { 'content-type': 'text/event-stream' });
    res.end(frames.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(''));
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
};

const exec = async (args: string[], over: Partial<AgentDeps> = {}) => {
  let out = '';
  let err = '';
  const agent: AgentDeps = {
    ...agentDeps,
    write: (text) => void (out += text),
    onInterrupt: (fn) => ((stop = fn), () => undefined),
    ...over,
  };
  const code = await run(['node', 'agentage', 'agent', ...args], {
    ...defaultDeps,
    updateHint: () => null,
    refreshUpdateCache: async () => undefined,
    agent: {
      ...defaultDeps.agent,
      list: (o) => runAgentList(o, agent),
      run: (o) => runAgentRun(o, agent),
    },
    writeOut: (text) => void (out += text),
    writeErr: (text) => void (err += text),
  });
  return { code, out, err };
};

const ask = async (frames?: Frame[]) => {
  const port = await daemon(frames);
  return exec(ASK, { port: async () => port });
};

const started = (data: object): Frame => ['run.started', { run: 'run_9', ...data }];

describe('agent run host token', () => {
  test('is sent when daemon.json has one, else no header', async ({ dir }) => {
    await ask([START, END]);
    expect(headers.authorization).toBeUndefined();
    dir.write('daemon.json', { pid: process.pid, port: 1, hostToken: 'tok' });
    server?.close();
    const got = await ask([START, END]);
    expect(headers.authorization).toBe('Bearer tok');
    expect(headers['idempotency-key']).toBeDefined();
    expect(got.out + got.err).not.toMatch(/\btok\b/);
  });
});

describe('agent run odd events', () => {
  test('a provider or an event named like an object member is only a word', async () => {
    const got = await ask([
      started({ model: { provider: 'constructor' } }),
      ['__proto__', {}],
      ['constructor', {}],
      END,
    ]);
    expect(got.code).toBe(0);
    expect(got.out).toContain('constructor');
    expect(got.out).not.toContain('native code');
  });

  test('a model with no provider prints none', async () => {
    const got = await ask([started({ model: {} }), END]);
    expect(got.out).not.toContain('undefined');
  });

  test('a long argument keeps two spaces before the duration', async () => {
    const path = 'p'.repeat(45);
    const got = await ask([
      START,
      ['tool.started', { call: 'c1', tool: 'memory_read', args: { path } }],
      ['tool.completed', { call: 'c1', ok: false, ms: 1500 }],
      END,
    ]);
    expect(got.out).toContain(`${path}  1.5 s  failed\n`);
  });

  test('a cloud run; a run that waits for input and then expires', async () => {
    const got = await ask([
      started({ where: 'cloud', model: { provider: 'copilot' } }),
      ['input.required', { kind: 'approval' }],
      ['run.expired', { limit: 'turns' }],
    ]);
    expect(got.out).toContain('runs in the cloud.');
    expect(got.out).not.toContain('No text goes');
    expect(got.out).toContain('waits for a approval; Ctrl-C cancels the run');
    expect(got).toMatchObject({ code: 1, err: 'the run expired: the turns limit\n' });
  });

  test('Ctrl-C before run.started is a cancelled run, exit 1', async () => {
    expect(await ask()).toMatchObject({ code: 1, err: 'the run was cancelled\n' });
  });
});

describe('agent with the real port', () => {
  test('AGENTAGE_NO_DAEMON=1 is exit 3', async () => {
    vi.stubEnv('AGENTAGE_NO_DAEMON', '1');
    expect(await exec(['list'])).toMatchObject({ code: 3, err: 'AGENTAGE_NO_DAEMON=1 is set\n' });
  });

  test('no daemon.json is exit 3', async () => {
    vi.stubEnv('AGENTAGE_NO_DAEMON', '');
    const got = await exec(['list']);
    expect(got.code).toBe(3);
    expect(got.err).toContain('the daemon is not running');
  });
});
