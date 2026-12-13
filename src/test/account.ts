/**
 * An account in memory for the unit tests: `fetch` answers /v1/machines the way the
 * machines routes do and logs every request; `fail` makes the route answer 503, fail like a dead
 * network, or time out. `account()` is the commands' `account` seam, signed in as `id`.
 */
import { type Account, type CloudFetch, type CloudInit } from '../core/profile/cloud.js';
import { npmFromFixtures } from './npm-fixtures.js';

export const PLATFORM = 'https://platform.test';

type Doc = Record<string, unknown>;

export interface FakeRequest {
  method: string;
  path: string;
  // null when the request failed before an answer.
  status: number | null;
  headers: Record<string, string>;
  body?: Doc;
  timeoutMs?: number;
}

export type Failure = 503 | 'network' | 'timeout';

export interface FakeAccount {
  account: () => Account;
  fetch: CloudFetch;
  requests: FakeRequest[];
  // `method` limits it to one method.
  fail: (route: 'machines', how: Failure, method?: string) => void;
  machines: Map<string, Doc>;
}

const answer = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers });

const failure = (status: number, code: string, details?: unknown) =>
  answer(status, { success: false, error: { code, message: code.toLowerCase(), details } });

const failed = (how: Failure): Promise<Response> => {
  if (how === 503) return Promise.resolve(failure(503, 'INTERNAL'));
  const error =
    how === 'timeout'
      ? new DOMException('timed out', 'TimeoutError')
      : new TypeError('fetch failed');
  return Promise.reject(error);
};

// The account's answer to one request, or the failure `fail` set for its route.
const answering =
  (fake: FakeAccount, failures: Map<string, Failure>): CloudFetch =>
  async (path, init = {}) => {
    const request = logged(fake, path, init);
    const how = failures.get('machines ') ?? failures.get(`machines ${request.method}`);
    const res = await (how === undefined ? Promise.resolve(answerTo(fake, request)) : failed(how));
    request.status = res.status;
    return res;
  };

export const fakeAccount = (id: string | null = 'user_1'): FakeAccount => {
  const failures = new Map<string, Failure>();
  const fake: FakeAccount = {
    account: () => ({
      machines: (path, init) => fake.fetch(`/v1/machines${path}`, init),
      platform: async () => PLATFORM,
      id: async () => id,
    }),
    requests: [],
    machines: new Map(),
    fail: (route, how, method = '') => void failures.set(`${route} ${method}`, how),
    fetch: (path, init) => answering(fake, failures)(path, init),
  };
  return fake;
};

const logged = (fake: FakeAccount, path: string, init: CloudInit): FakeRequest => {
  const headers = Object.fromEntries(
    Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])
  );
  const body = init.body === undefined ? undefined : (JSON.parse(init.body) as Doc);
  const request = {
    method: init.method ?? 'GET',
    path,
    status: null,
    headers,
    body,
    timeoutMs: init.timeoutMs,
  };
  fake.requests.push(request);
  return request;
};

const answerTo = (fake: FakeAccount, r: FakeRequest): Response => {
  const [, , , id, action] = r.path.split('/');
  const known = id !== undefined && fake.machines.has(id);
  if (action === 'installations') return putReport(fake, id, known, r.body ?? {});
  if (action === 'seen') return known ? answer(204) : failure(404, 'MACHINE_NOT_FOUND');
  if (r.method === 'PUT' && id) return putMachine(fake, id, r.body ?? {});
  if (!known || !id) return failure(404, 'MACHINE_NOT_FOUND');
  fake.machines.set(id, { ...fake.machines.get(id), ...r.body });
  return answer(200, { success: true, data: fake.machines.get(id) });
};

const putMachine = (fake: FakeAccount, id: string, body: Doc): Response => {
  const known = fake.machines.get(id);
  fake.machines.set(id, { ...body, name: known?.['name'] ?? body['name'] });
  return answer(known ? 200 : 201, { success: true, data: fake.machines.get(id) });
};

// The account seam of a machine that is not signed in.
export const noAccount = { account: async () => null };

// The seams of a profile edit with `account` signed in (null: signed out); npm plays fixtures/.
export const editDeps = (account: FakeAccount | null) => ({
  ...noAccount,
  npm: npmFromFixtures,
  account: async () => account?.account() ?? null,
});

const putReport = (fake: FakeAccount, id: string | undefined, known: boolean, body: Doc) => {
  if (!known || !id) return failure(404, 'MACHINE_NOT_FOUND');
  fake.machines.set(id, { ...fake.machines.get(id), installations: body['installations'] });
  return answer(200, { success: true, data: { machineId: id, ...body } });
};
