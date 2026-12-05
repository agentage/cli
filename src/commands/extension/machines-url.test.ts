import { afterEach, describe, expect, it, vi } from 'vitest';
import { signedInAccount } from './account.js';

vi.mock('../../lib/auth/credentials.js', () => ({
  resolveAuth: () => ({ kind: 'pat', accessToken: 't' }),
}));
vi.mock('../../lib/auth/env-match.js', () => ({
  detectEnvMismatch: () => null,
  credentialLinks: () => ({ auth: 'https://auth.test' }),
}));
const authed = vi.fn(async () => new Response(null, { status: 204 }));
vi.mock('../../lib/auth/api.js', () => ({
  authedFetch: (...a: unknown[]) => authed(...(a as [])),
}));
vi.mock('../../lib/net/discovery.js', () => ({
  discoverTarget: async () => ({
    links: { site: 'https://next.test', auth: 'https://auth.test' },
    platform: {
      url: 'https://platform.next.test',
      machines: 'https://platform.next.test/api/platform/machines',
    },
  }),
}));

describe('signedInAccount', () => {
  afterEach(() => authed.mockClear());

  it('sends machines calls to <platform>/api/platform/machines', async () => {
    const account = await signedInAccount();
    await account?.machines('/m_0000beef/seen', { method: 'POST' });
    const urls = authed.mock.calls.map((c) => (c as unknown as unknown[])[2]);
    expect(urls).toEqual(['https://platform.next.test/api/platform/machines/m_0000beef/seen']);
  });
});
