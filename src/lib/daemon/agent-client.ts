import { randomUUID } from 'node:crypto';
import { isRecord } from '../fs/json-file.js';
import { CliError, messageOf } from '../json-output.js';
import { daemonFailure } from './daemon-answer.js';
import { readHostToken } from './daemon-file.js';

export interface AgentRow {
  id: string;
  title: string;
  tools: string[];
  model: 'fast' | 'balanced' | 'strong';
  writes?: boolean;
}

// The `data` of one stream event, with the SSE event name as `type`.
export interface RunEvent {
  type: string;
  [key: string]: unknown;
}

export interface AgentRef {
  id: string;
  name: string;
}

export type RunUse = 'turns' | 'toolCalls' | 'toolErrors' | 'tokensIn' | 'tokensOut' | 'credits';

export interface RunRow {
  id: string;
  agent: string;
  version: string;
  status: 'queued' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled' | 'expired';
  trigger: 'manual' | 'cron' | 'change' | 'api';
  where: 'local' | 'cloud';
  model: { provider: string; name: string };
  startedAt: string;
  ms?: number;
  usage?: Partial<Record<RunUse, number>>;
  title?: string;
}

export interface RunDetail extends RunRow {
  output?: string;
  steps?: { call: string; tool: string; ok: boolean; ms: number }[];
}

export interface RunQuery {
  ref?: AgentRef;
  status?: string;
  limit: number;
  cursor?: string;
}

export interface RunPage {
  rows: RunRow[];
  nextCursor: string | null;
  total?: number;
}

const READ_MS = 10_000;
const FIND_PAGES = 10;
export const PAGE_SIZE = 100;

const runsPath = ({ id, name }: AgentRef): string => `/agent/${id}/${name}/runs`;

const request = (port: number, path: string, init: RequestInit = {}): Promise<Response> => {
  const headers = new Headers(init.headers);
  const token = readHostToken();
  if (token) headers.set('authorization', `Bearer ${token}`);
  const sent: RequestInit = { redirect: 'error', ...init, headers };
  return fetch(`http://127.0.0.1:${port}${path}`, sent).catch((err: unknown) => {
    const why = `the daemon on 127.0.0.1:${port} is not reachable: ${messageOf(err)}`;
    throw new CliError('daemon_unavailable', why);
  });
};

export const listAgents = async (port: number): Promise<AgentRow[]> => {
  const signal = AbortSignal.timeout(READ_MS);
  const res = await request(port, '/.well-known/agentage-host.json', { signal });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok || !isRecord(body) || !Array.isArray(body['extensions']))
    throw new CliError('daemon_unavailable', `127.0.0.1:${port} gave no agentage host document`);
  return body['extensions'].flatMap((entry: unknown) =>
    isRecord(entry) && Array.isArray(entry['agents']) ? (entry['agents'] as AgentRow[]) : []
  );
};

// The runner names an unknown agent or run; any other 404 is a daemon with no runner.
const refusal = async (res: Response): Promise<Error> => {
  const err = daemonFailure(res.status, await res.json().catch(() => null));
  if (res.status !== 404 || ['AGENT_NOT_FOUND', 'RUN_NOT_FOUND'].includes(err.code)) return err;
  return new CliError('no_agent_runner', 'the daemon has no agent runner; run agentage update');
};

// One `data:` line for each message, as the daemon writes it.
async function* messages(body: AsyncIterable<Uint8Array>) {
  const decoder = new TextDecoder();
  let text = '';
  for await (const chunk of body) {
    text += decoder.decode(chunk, { stream: true });
    const blocks = text.split(/\r?\n\r?\n/);
    text = blocks.pop() ?? '';
    for (const block of blocks) {
      const event = /^event: ?(.*?)\r?$/m.exec(block)?.[1];
      const data = /^data: ?(.*?)\r?$/m.exec(block)?.[1];
      if (event && data) yield { event, data };
    }
  }
}

async function* events(body: AsyncIterable<Uint8Array>): AsyncGenerator<RunEvent> {
  for await (const { event, data } of messages(body)) {
    const parsed: unknown = JSON.parse(data);
    yield { ...(isRecord(parsed) ? parsed : {}), type: event };
  }
}

export const startRun = async (
  port: number,
  ref: AgentRef,
  question: string,
  signal: AbortSignal
): Promise<AsyncGenerator<RunEvent>> => {
  const res = await request(port, runsPath(ref), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() },
    body: JSON.stringify({ input: { question }, stream: true }),
    signal,
  });
  return stream(res);
};

const stream = async (res: Response): Promise<AsyncGenerator<RunEvent>> => {
  if (!res.ok) throw await refusal(res);
  if (!res.body || !res.headers.get('content-type')?.includes('text/event-stream'))
    throw new CliError('run_failed', 'the daemon did not answer with an event stream');
  return events(res.body);
};

export const cancelRun = async (port: number, ref: AgentRef, run: string): Promise<void> => {
  const path = `${runsPath(ref)}/${encodeURIComponent(run)}/cancel`;
  const res = await request(port, path, { method: 'POST', signal: AbortSignal.timeout(READ_MS) });
  if (!res.ok) throw await refusal(res);
};

export const read = async (port: number, path: string): Promise<Record<string, unknown>> => {
  const res = await request(port, path, { signal: AbortSignal.timeout(READ_MS) });
  if (!res.ok) throw await refusal(res);
  const body: unknown = await res.json().catch(() => null);
  if (isRecord(body) && body['success'] === true) return body;
  throw new CliError('daemon_unavailable', `127.0.0.1:${port} gave no agent runner answer`);
};

// The path of one agent takes no filter, so a status filter goes to the list of all runs.
const listPath = ({ ref, status, limit, cursor }: RunQuery): string => {
  const own = ref && !status ? runsPath(ref) : undefined;
  const query = new URLSearchParams({ limit: String(limit) });
  if (cursor) query.set('cursor', cursor);
  if (status) query.set('status', status);
  if (ref && !own) query.set('agent', `${ref.id}/${ref.name}`);
  return `${own ?? '/agent/_runs'}?${query.toString()}`;
};

export const listRuns = async (port: number, query: RunQuery): Promise<RunPage> => {
  const { data, meta } = await read(port, listPath(query));
  const { nextCursor, total } = isRecord(meta) ? meta : {};
  return {
    rows: Array.isArray(data) ? (data as RunRow[]) : [],
    nextCursor: typeof nextCursor === 'string' ? nextCursor : null,
    ...(typeof total === 'number' && { total }),
  };
};

// The one lookup of a run by its id alone.
export const findRun = async (port: number, run: string): Promise<RunRow> => {
  let cursor: string | undefined;
  for (let page = 0; page < FIND_PAGES; page++) {
    const { rows, nextCursor } = await listRuns(port, { limit: PAGE_SIZE, cursor });
    const found = rows.find((row) => row.id === run);
    if (found) return found;
    if (!nextCursor) throw new CliError('run_not_found', `${run} is not a run on this machine`);
    cursor = nextCursor;
  }
  const why = `${run} is not in the newest ${FIND_PAGES * PAGE_SIZE} runs of this machine`;
  throw new CliError('run_not_found', why);
};

const runPath = ({ agent, id }: RunRow): string => {
  const [owner = '', name = ''] = agent.split('/');
  return `${runsPath({ id: owner, name })}/${encodeURIComponent(id)}`;
};

export const getRun = async (port: number, row: RunRow): Promise<RunDetail> => {
  const { data } = await read(port, runPath(row));
  if (!isRecord(data)) throw new CliError('daemon_unavailable', `127.0.0.1:${port} gave no run`);
  return data as unknown as RunDetail;
};

// No time limit: a run that still goes on streams until it ends.
export const runEvents = async (port: number, row: RunRow): Promise<AsyncGenerator<RunEvent>> =>
  stream(await request(port, `${runPath(row)}/events`));
