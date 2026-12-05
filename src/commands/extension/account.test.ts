import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterEach, describe, expect } from 'vitest';
import { test } from '../../test/config-dir.js';
import { signedInAccount } from './account.js';

interface Seen {
  method?: string;
  url?: string;
  headers: IncomingHttpHeaders;
}

// A loopback site answering get-session with a user, and anything else with 204; it names itself
// the platform when `discovery` is on.
const site = async (seen: Seen[], discovery = false): Promise<{ server: Server; fqdn: string }> => {
  const server = createServer((req, res) => {
    if (req.url === '/.well-known/agentage.json') {
      const doc = { platform: `http://${req.headers.host}` };
      return void res.writeHead(discovery ? 200 : 404).end(discovery ? JSON.stringify(doc) : '');
    }
    seen.push({ method: req.method, url: req.url, headers: req.headers });
    if (req.url !== '/api/auth/mcp/get-session') return void res.writeHead(204).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"userId":"user_1"}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, fqdn: `127.0.0.1:${(server.address() as AddressInfo).port}` };
};

const servers: Server[] = [];

afterEach(() => {
  delete process.env['AGENTAGE_SITE_FQDN'];
  for (const server of servers.splice(0)) server.close();
});

describe('the account the commands reach', () => {
  test('signed out, or signed in to another environment, there is none', async ({ dir }) => {
    // A loopback target: the default site would make discovery a real request to the internet.
    const { server, fqdn } = await site([]);
    servers.push(server);
    process.env['AGENTAGE_SITE_FQDN'] = fqdn;
    expect(await signedInAccount()).toBeNull();
    dir.write('auth.json', {
      siteFqdn: 'dev.agentage.io',
      clientId: 'c',
      tokens: { accessToken: 'a' },
    });
    expect(await signedInAccount()).toBeNull();
  });

  test('reads the account id, and a site with no discovery document names no platform', async ({
    dir,
  }) => {
    const seen: Seen[] = [];
    const { server, fqdn } = await site(seen);
    servers.push(server);
    process.env['AGENTAGE_SITE_FQDN'] = fqdn;
    dir.write('auth.json', { siteFqdn: fqdn, clientId: 'c', tokens: { accessToken: 'at_1' } });
    const account = await signedInAccount();
    expect(await account?.id()).toBe('user_1');
    expect(await account?.platform()).toBeNull();
    await expect(account?.machines('/m_0000beef')).rejects.toThrow('names no platform');
    expect(seen.map((r) => r.url)).toEqual(['/api/auth/mcp/get-session']);
  });

  test('a personal access token in --token is the bearer, sent with x-client-type: cli to the platform', async () => {
    const seen: Seen[] = [];
    const { server, fqdn } = await site(seen, true);
    servers.push(server);
    process.env['AGENTAGE_SITE_FQDN'] = fqdn;
    const account = await signedInAccount({ token: 'aga_unit' });
    await account?.machines('/m_0000beef/seen', { method: 'POST' });
    expect(seen[0]).toMatchObject({
      method: 'POST',
      url: '/api/platform/machines/m_0000beef/seen',
      headers: { authorization: 'Bearer aga_unit', 'x-client-type': 'cli' },
    });
  });
});
