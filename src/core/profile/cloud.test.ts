import { describe, expect } from 'vitest';
import { fakeAccount } from '../../test/account.js';
import { test } from '../../test/config-dir.js';
import { pullProfile, type CloudFetch } from './cloud.js';

const HELLO = { version: 1, extensions: { '@agentage/fixture-hello': '^1.0.0' } };
const LOCK = { lockfileVersion: 3, packages: { '': {} } };

describe('pulling the profile from the account', () => {
  test('with the etag of the local copy, an unchanged profile answers 304: the local copy is current', async () => {
    const account = fakeAccount();
    const etag = account.store(HELLO);
    expect(await pullProfile(account.fetch, etag)).toEqual({ kind: 'current' });
    expect(account.requests).toMatchObject([
      { method: 'GET', path: '/v1/profile', headers: { 'if-none-match': etag }, status: 304 },
    ]);
  });

  test('a profile changed elsewhere comes back parsed, with its lock, npm major and new etag', async () => {
    const account = fakeAccount();
    account.store({ version: 0 });
    const etag = account.store(HELLO, LOCK, 10);
    const pulled = await pullProfile(account.fetch, '"etag-0001"');
    expect(pulled).toMatchObject({
      kind: 'found',
      doc: { etag, lock: LOCK, npmMajor: 10, readOnly: false },
    });
    expect(pulled.kind === 'found' && pulled.doc.profile.extensions).toEqual(HELLO.extensions);
  });

  test('without an etag no If-None-Match is sent, and an account without a profile is none', async () => {
    const account = fakeAccount();
    expect(await pullProfile(account.fetch, null)).toEqual({ kind: 'none' });
    expect(account.requests[0]?.headers).toEqual({});
  });

  test('a 404 other than PROFILE_NOT_FOUND, from an API without the profile route, is unavailable, not none', async () => {
    const answering =
      (body: string): CloudFetch =>
      async () =>
        new Response(body, { status: 404 });
    const noRoute = JSON.stringify({ error: { code: 'NOT_FOUND', message: 'no such endpoint' } });
    expect(await pullProfile(answering(noRoute), null)).toEqual({
      kind: 'unavailable',
      reason: '404 NOT_FOUND',
    });
    expect(await pullProfile(answering('<html>'), null)).toEqual({
      kind: 'unavailable',
      reason: '404',
    });
  });

  test('a newer profile version comes back read-only', async () => {
    const account = fakeAccount();
    account.store({ version: 2, extensions: {} });
    expect(await pullProfile(account.fetch, null)).toMatchObject({ doc: { readOnly: true } });
  });

  test('a 503, a dead network, a timeout or an invalid document is unavailable, saying why', async () => {
    const reasons = [];
    for (const how of [503, 'network', 'timeout'] as const) {
      const account = fakeAccount();
      account.fail('profile', how);
      reasons.push(await pullProfile(account.fetch, null, 2000));
      expect(account.requests[0]?.timeoutMs).toBe(2000);
    }
    const invalid = fakeAccount();
    invalid.store({ version: 1, extensions: { x: 'file:../x' } });
    reasons.push(await pullProfile(invalid.fetch, null));
    expect(reasons).toEqual([
      { kind: 'unavailable', reason: '503 INTERNAL' },
      { kind: 'unavailable', reason: 'fetch failed' },
      { kind: 'unavailable', reason: 'timed out' },
      {
        kind: 'unavailable',
        reason:
          'the profile in your account is invalid: extensions["x"]: file: specs are refused; use a semver range or an https: tarball URL',
      },
    ]);
  });
});
