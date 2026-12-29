import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterEach, vi } from 'vitest';

type Doc = Record<string, unknown>;
type Reply = [number, unknown];

export interface HostStubOptions {
  // The answer of the token exchange.
  exchange?: () => Reply;
  // The data of one tool call, or the HTTP status that refuses it.
  tool?: (args: Doc) => Doc | number;
}

export const granted = (scope = 'logs:admin'): Reply => {
  const expiresAt = new Date(Date.now() + 300_000).toISOString();
  return [201, { success: true, data: { token: 'aga_short', scopes: [scope], expiresAt } }];
};

const TOOL = { name: 'logs_query', description: 'Log rows', inputSchema: { type: 'object' } };

const rpc = ({ id, method, params }: Doc, tool: HostStubOptions['tool']): Reply => {
  const answer = (result: Doc): Reply => [200, { jsonrpc: '2.0', id, result }];
  if (method === 'tools/list') return answer({ tools: [TOOL] });
  const data = tool?.((params as { arguments: Doc }).arguments) ?? {};
  return typeof data === 'number' ? [data, {}] : answer({ content: [], structuredContent: data });
};

const servers: Server[] = [];

// One origin that is the site, auth and the host of the extension `logs`; its MCP answers are SSE.
export const hostStub = async ({ exchange = granted, tool }: HostStubOptions = {}) => {
  const stub = { origin: '', seen: [] as { path: string; bearer: string; body: Doc }[] };
  const replyTo = (path: string, body: Doc): Reply => {
    if (path === '/account/extension-token') return exchange();
    if (path === '/mcp/logs') return rpc(body, tool);
    return path.startsWith('/.well-known') ? [200, { platform: stub.origin }] : [404, {}];
  };
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += String(chunk);
    const [path, bearer] = [req.url ?? '', req.headers.authorization ?? ''];
    const body = text.startsWith('{') ? (JSON.parse(text) as Doc) : {};
    if (bearer) stub.seen.push({ path, bearer, body });
    const [status, reply] = replyTo(path, body);
    const sse = path === '/mcp/logs' && status === 200;
    res.writeHead(status, { 'content-type': sse ? 'text/event-stream' : 'application/json' });
    res.end(sse ? `data: ${JSON.stringify(reply)}\n\n` : JSON.stringify(reply));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const fqdn = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.stubEnv('AGENTAGE_SITE_FQDN', fqdn);
  return Object.assign(stub, { origin: `http://${fqdn}` });
};

export const signedIn = (origin: string, expiresAt = Date.now() + 3_600_000) => ({
  siteFqdn: origin.replace('http://', ''),
  clientId: 'c1',
  tokens: { accessToken: 'at-1', expiresAt },
});

export const useHostStub = (): void =>
  void afterEach(() => {
    vi.unstubAllEnvs();
    for (const server of servers.splice(0)) server.close();
  });
