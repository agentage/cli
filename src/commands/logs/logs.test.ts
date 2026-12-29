import { describe, expect } from 'vitest';
import { run } from '../../program.js';
import { defaultDeps } from '../../program-deps.js';
import { test, type ConfigDir } from '../../test/config-dir.js';
import { hostStub, signedIn, useHostStub, type HostStubOptions } from '../../test/host-stub.js';
import { logsDeps, runLogs } from './logs.js';

useHostStub();

const TRACE = '0123456789abcdef0123456789abcdef';
const ROWS = [
  {
    ...{ id: 'a', ts: '2026-12-29T20:23:01.123Z', level: 'info', kind: 'job', msg: 'job done' },
    ...{ extension: 'catalog', part: 'worker', status: 0, ms: 1500 },
    fields: { ms: 1500, job: 'enrich', agentage: { apphost: 'catalog' }, empty: '' },
  },
  {
    ...{ id: 'b', ts: '2026-12-29T20:22:00.000Z', level: 'error', kind: 'error', status: 0, ms: 0 },
    ...{ extension: 'memory', part: 'api', msg: 'boom\n\u001b[31mred' },
    fields: { exception: { type: 'TypeError', message: 'x' } },
  },
];

const page = (data: object = { events: ROWS }) => ({ tool: () => ({ ...data }) });

// `agentage logs <args>` through the real program and a signed-in session, against the stub.
const logs = async (dir: ConfigDir, options: HostStubOptions, args: string[], columns?: number) => {
  const stub = await hostStub(options);
  dir.write('auth.json', signedIn(stub.origin));
  const [out, err]: string[][] = [[], []];
  const write = (text: string) => void out?.push(text);
  const code = await run(['node', 'agentage', 'logs', ...args], {
    ...defaultDeps,
    updateHint: () => null,
    refreshUpdateCache: async () => undefined,
    logs: (opts) => runLogs(opts, { ...logsDeps, write, columns: () => columns }),
    writeOut: write,
    writeErr: (text) => void err?.push(text),
  });
  const calls = stub.seen.filter(({ path }) => path === '/mcp/logs');
  const sent = calls.map(({ body }) => body['params'] as { name: string; arguments: object });
  return { code, out: out?.join('') ?? '', err: err?.join('') ?? '', sent, seen: stub.seen };
};

describe('agentage logs: the arguments of the tool', () => {
  test('the default is the last hour, newest first, 100 rows, with an admin token', async ({
    dir,
  }) => {
    const { code, sent, seen } = await logs(dir, page(), []);
    expect(code).toBe(0);
    const args = { since: '1h', order: 'desc', limit: 100 };
    expect(sent).toEqual([{ name: 'logs_query', arguments: args }]);
    expect(seen[0]?.body).toEqual({ extension: 'logs', access: 'admin' });
  });

  test('every filter has the name of the tool; the fields are one list', async ({ dir }) => {
    const same = { extension: 'catalog', part: 'worker', since: '2h', until: '1h', level: 'error' };
    const more = { ...same, kind: 'job', q: 'a b', host: 'n1', apphost: 'core', order: 'asc' };
    const flags = Object.entries(more).flatMap(([key, value]) => [`--${key}`, value]);
    const fields = ['--fields', 'job:enrich', 'ok:true', '--fields', 'n:1', '--limit', '5'];
    const { sent } = await logs(dir, page(), [...flags, ...fields]);
    expect(sent[0]?.arguments).toEqual({ ...more, fields: 'job:enrich,ok:true,n:1', limit: 5 });
  });

  test('--trace reads one request, oldest first, over 30 days', async ({ dir }) => {
    const { sent } = await logs(dir, page(), ['--trace', TRACE]);
    const args = { agcid: TRACE, order: 'asc', since: '30d', limit: 100 };
    expect(sent[0]?.arguments).toEqual(args);
  });

  test('a bad limit or order, or both JSON forms, is usage and asks nothing', async ({ dir }) => {
    for (const args of [
      ['--limit', '0'],
      ['--order', 'up'],
      ['--jsonl', '--fields'],
    ]) {
      const { code, seen } = await logs(dir, page(), args);
      expect([code, seen]).toEqual([2, []]);
    }
    const both = await logs(dir, page(), ['--json', '--jsonl']);
    expect([both.code, both.seen]).toEqual([1, []]);
  });
});

describe('agentage logs: the output', () => {
  test('a table; no control character of a message reaches the terminal', async ({ dir }) => {
    const { out } = await logs(dir, page(), []);
    expect(out.split('\n')).toEqual([
      'TIME      LEVEL  SOURCE          MESSAGE       FIELDS',
      '20:23:01  info   catalog/worker  job done      ms=1500 job=enrich',
      '20:22:00  error  memory/api      boom [31mred  error=TypeError',
      '',
    ]);
  });

  test('a terminal cuts each line to its width, and a field still shows', async ({ dir }) => {
    const events = [{ ...ROWS[0], msg: 'word '.repeat(60) }];
    const { out } = await logs(dir, page({ events }), [], 80);
    const lines = out.trimEnd().split('\n');
    expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(80);
    expect(lines[1]).toMatch(/word \.\.\. +ms=1500/);
  });

  test('no row and more rows each have one line', async ({ dir }) => {
    expect((await logs(dir, page({ events: [] }), [])).out).toBe('No row matches.\n');
    const { out } = await logs(dir, page({ events: ROWS, nextCursor: 'c' }), ['--limit', '2']);
    expect(out).toContain('2 rows, and there are more: --limit <n>.\n');
  });

  test('--json is one document and --jsonl one row a line, nothing else', async ({ dir }) => {
    const more = page({ events: ROWS, nextCursor: 'c' });
    const { out, err } = await logs(dir, more, ['--json', '--limit', '2']);
    expect([JSON.parse(out), err]).toEqual([{ rows: ROWS, nextCursor: 'c' }, '']);
    const lines = (await logs(dir, page(), ['--jsonl'])).out.trimEnd().split('\n');
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual(ROWS);
  });
});

describe('agentage logs: who may read', () => {
  const refused = { success: false, error: { code: 'insufficient_scope', message: 'no' } };

  test('a refusal of auth or of the host is one line on stderr and exit 1', async ({ dir }) => {
    for (const options of [{ exchange: () => [403, refused] }, { tool: () => 401 }])
      for (const args of [[], ['--json'], ['--jsonl']]) {
        const got = await logs(dir, options as HostStubOptions, args);
        const err = expect.stringContaining('agentage logs is for admins only.') as string;
        expect(got).toMatchObject({ code: 1, out: '', err });
      }
  });
});
