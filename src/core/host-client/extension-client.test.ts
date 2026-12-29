import type { PartFailure } from '@agentage/extension/internal';
import { describe, expect, it } from 'vitest';
import { NotAllowedError } from '../../lib/auth/auth-errors.js';
import { codeOf } from '../../lib/json-output.js';
import { hostStub, useHostStub } from '../../test/host-stub.js';
import { collectRows } from './collect-rows.js';
import { extensionClient, type Part } from './extension-client.js';

useHostStub();

const access = (host: string) => ({ host, scope: 'logs:admin', token: async () => 'aga_short' });

// A client whose every call gives one result.
const clientWith = (result: unknown) => {
  const client = { listTools: async () => result, callTool: async () => result };
  const target = { id: 'logs', url: 'https://core.test/mcp/logs' };
  const open = async () => ({ client, target }) as unknown as Part;
  return extensionClient('logs', access('https://core.test'), open);
};

describe('extensionClient on a host', () => {
  it('lists the tools and calls one with the token and the arguments', async () => {
    const stub = await hostStub({ tool: () => ({ events: [] }) });
    const client = await extensionClient('logs', access(stub.origin));
    expect(await client.listTools()).toEqual([
      { name: 'logs_query', description: 'Log rows', inputSchema: { type: 'object' } },
    ]);
    expect(await client.callTool('logs_query', { q: 'x' })).toEqual({ events: [] });
    const params = { name: 'logs_query', arguments: { q: 'x' } };
    const call = { path: '/mcp/logs', bearer: 'Bearer aga_short', body: { params } };
    expect(stub.seen[1]).toMatchObject(call);
  });

  it.each([401, 403])('a host that answers %i is "not allowed"', async (status) => {
    const stub = await hostStub({ tool: () => status });
    const client = await extensionClient('logs', access(stub.origin));
    const err = await client.callTool('logs_query', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotAllowedError);
    expect(codeOf(err)).toBe('not_allowed');
  });
});

describe('the failures of a call', () => {
  it.each([
    [{ ok: false, kind: 'timeout' }, 'timeout', 'did not answer'],
    [{ ok: false, kind: 'unreachable' }, 'network_unavailable', 'is not reachable'],
    [{ ok: false, kind: 'too_large' }, 'error', 'no usable answer (too_large)'],
    [{ ok: false, kind: 'rpc_error', error: { code: -1, message: 'bad call' } }, 'error', 'bad'],
  ] as [PartFailure, string, string][])('%j has a code and a message', async (failure, ...want) => {
    const client = await clientWith(failure);
    const err = await client.callTool('logs_query', {}).catch((e: unknown) => e);
    expect([codeOf(err), (err as Error).message]).toEqual([
      want[0],
      expect.stringContaining(want[1]),
    ]);
  });

  it.each([
    [{ isError: true, structuredContent: { error: { message: 'bad since' } } }, 'bad since'],
    [{ isError: true, content: [{ type: 'text', text: 'bad level' }] }, 'bad level'],
    [{ isError: true }, 'the tool failed'],
    [{ content: [] }, 'the answer has no data'],
  ])('a tool result %j is an error with the words of the tool', async (value, message) => {
    const client = await clientWith({ ok: true, value });
    await expect(client.callTool('logs_query', {})).rejects.toThrow(`logs_query: ${message}`);
  });
});

describe('collectRows', () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ i }));
  const query = { tool: 'logs_query', args: { q: 'x' }, key: 'events' };
  // Pages of the asked size, for ever.
  const endless = () => {
    const seen: Record<string, unknown>[] = [];
    const callTool = async (_name: string, args: Record<string, unknown>) => {
      seen.push(args);
      return { events: rows(Number(args['limit'])), nextCursor: `c${seen.length}` };
    };
    return { seen, client: { listTools: async () => [], callTool } };
  };

  it('follows the cursor up to the limit and gives the next one', async () => {
    const { seen, client } = endless();
    const page = await collectRows(client, { ...query, limit: 1500 });
    expect([page.rows.length, page.nextCursor]).toEqual([1500, 'c2']);
    expect(seen).toEqual([
      { q: 'x', limit: 1000 },
      { q: 'x', limit: 500, cursor: 'c1' },
    ]);
  });

  it('ends with no cursor when the tool has no more; the cursor can be in meta', async () => {
    const pages = [
      { groups: rows(2), meta: { nextCursor: 'c1' } },
      { groups: rows(1), meta: {} },
    ];
    const callTool = async () => pages.shift() ?? {};
    const client = { listTools: async () => [], callTool };
    const page = await collectRows(client, { ...query, key: 'groups', limit: 10 });
    expect(page).toEqual({ rows: [{ i: 0 }, { i: 1 }, { i: 0 }] });
  });

  it('an answer without the rows is an error', async () => {
    const client = { listTools: async () => [], callTool: async () => ({}) };
    await expect(collectRows(client, { ...query, limit: 1 })).rejects.toThrow('has no events');
  });
});
