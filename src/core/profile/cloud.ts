import { isRecord } from '../../lib/fs/json-file.js';

export interface CloudInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

// A path under the platform in, the Response out; the bearer is the caller's.
export type CloudFetch = (path: string, init?: CloudInit) => Promise<Response>;

// The signed-in account as commands reach it.
export interface Account {
  // The machines routes: a path under `<platform>/api/platform/machines`.
  machines: CloudFetch;
  // The platform URL the site's discovery document names; null with no document, rejects on an invalid one.
  platform: () => Promise<string | null>;
  // The account id (the OAuth subject); null when it could not be verified just now.
  id: () => Promise<string | null>;
}

const bodyOf = async (res: Response): Promise<unknown> => {
  try {
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
};

// The code of the house error envelope, e.g. MACHINE_NOT_FOUND; null without one. Reads the body.
export const errorCode = async (res: Response): Promise<string | null> => {
  const body = await bodyOf(res);
  const error = isRecord(body) && isRecord(body['error']) ? body['error'] : {};
  return typeof error['code'] === 'string' ? error['code'] : null;
};
