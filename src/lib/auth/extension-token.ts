import { type AuthState } from '../fs/config.js';
import { isRecord } from '../fs/json-file.js';
import { type Links } from '../net/origins.js';
import { authedFetch, refreshOrThrow } from './api.js';
import { NotAllowedError, TransientAuthError } from './auth-errors.js';

export type Access = 'read' | 'write' | 'admin';

export interface ExtensionToken {
  token: string;
  // Epoch milliseconds.
  expiresAt: number;
}

const EARLY_MS = 30_000;

const tokenIn = (body: unknown, scope: string): ExtensionToken => {
  const data = isRecord(body) && isRecord(body['data']) ? body['data'] : {};
  const { token, scopes, expiresAt } = data;
  const until = Date.parse(String(expiresAt));
  if (typeof token !== 'string' || Number.isNaN(until))
    throw new TransientAuthError(`auth gave no ${scope} token`);
  if (!Array.isArray(scopes) || !scopes.includes(scope)) throw new NotAllowedError(scope);
  return { token, expiresAt: until };
};

// A dead sign-in is told apart here: later, a 401 only says that the scope is refused.
const refreshExpired = async (auth: AuthState, links: Links): Promise<void> => {
  const { expiresAt } = auth.tokens;
  if (auth.kind !== 'pat' && expiresAt !== undefined && expiresAt <= Date.now())
    await refreshOrThrow(auth, links);
};

// The token exchange of auth: a short token for one extension.
export const requestExtensionToken = async (
  auth: AuthState,
  links: Links,
  extension: string,
  access: Access
): Promise<ExtensionToken> => {
  const scope = `${extension}:${access}`;
  await refreshExpired(auth, links);
  const res = await authedFetch(auth, links, `${links.auth}/account/extension-token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ extension, access }),
  });
  if (res.status === 201) return tokenIn(await res.json().catch(() => null), scope);
  await res.body?.cancel();
  if (res.status === 401 || res.status === 403) throw new NotAllowedError(scope);
  throw new TransientAuthError(`auth gave no ${scope} token (${res.status})`);
};

// Kept in memory only, and asked again 30 s before it ends.
export const cachedToken = (mint: () => Promise<ExtensionToken>): (() => Promise<string>) => {
  let kept: ExtensionToken | undefined;
  return async () => {
    if (!kept || kept.expiresAt - EARLY_MS <= Date.now()) kept = await mint();
    return kept.token;
  };
};
