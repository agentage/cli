// The account's profile at /v1/profile: one ETag over the profile, npm's lock and the npm major.
import { json, type Reply } from './http.js';
import { mintEtag, type StubAccount, type StubProfile } from './state.js';

// The house error envelope.
export const failure = (status: number, code: string, message: string, details?: unknown): Reply =>
  json(status, {
    success: false,
    error: { code, message, ...(details === undefined ? {} : { details }) },
  });

const resource = ({ etag: _etag, ...stored }: StubProfile) => stored;

const served = (status: number, stored: StubProfile): Reply => ({
  ...json(status, { success: true, data: resource(stored), meta: { etag: stored.etag } }),
  headers: { etag: stored.etag },
});

export const getProfile = (account: StubAccount, ifNoneMatch?: string): Reply => {
  const stored = account.profile;
  if (!stored) return failure(404, 'PROFILE_NOT_FOUND', 'no profile for this account');
  if (ifNoneMatch === stored.etag) return { status: 304, headers: { etag: stored.etag } };
  return served(200, stored);
};

export const storeProfile = (account: StubAccount, write: Record<string, unknown>): StubProfile => {
  account.profile = {
    version: write['version'] as number,
    profile: write['profile'] as Record<string, unknown>,
    lock: (write['lock'] ?? null) as Record<string, unknown> | null,
    npmMajor: (write['npmMajor'] ?? null) as number | null,
    updatedAt: new Date().toISOString(),
    etag: mintEtag(),
  };
  return account.profile;
};
