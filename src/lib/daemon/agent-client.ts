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

const READ_MS = 10_000;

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

// The runner names an unknown agent; any other 404 is a daemon with no runner.
const refusal = async (res: Response): Promise<Error> => {
  const err = daemonFailure(res.status, await res.json().catch(() => null));
  if (res.status !== 404 || err.code === 'AGENT_NOT_FOUND') return err;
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
