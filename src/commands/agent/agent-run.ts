import {
  cancelRun,
  startRun,
  type AgentRef,
  type RunEvent,
} from '../../lib/daemon/agent-client.js';
import { isRecord } from '../../lib/fs/json-file.js';
import { CliError } from '../../lib/json-output.js';
import { exiting, type AgentDeps } from './agent.js';

export interface AgentRunOptions {
  agent: string;
  question: string;
  // Not `json`: stdout holds one object for each event, and errors stay on stderr.
  events?: boolean;
}

// Where the prompt and the notes that the agent reads go, by model provider.
const VENDORS: Record<string, string> = {
  copilot: 'Copilot (your sign-in). The prompt and the notes it reads go to GitHub Copilot.',
  'own-key': 'your own key. The prompt and the notes it reads go to the vendor of that key.',
  local: 'local. The prompt and the notes it reads go to your local model.',
  host: 'the host model. The prompt and the notes it reads go to the vendor of the host.',
  fake: 'fake (for tests). No model vendor is called.',
};

const placeLines = ({ where, model }: RunEvent): string[] => {
  const named = isRecord(model) ? model['provider'] : '';
  const provider = typeof named === 'string' ? named : '';
  const vendor = Object.hasOwn(VENDORS, provider) ? VENDORS[provider] : provider;
  const place = where === 'cloud' ? 'runs in the cloud.' : 'runs on this machine.';
  const own = where !== 'cloud' && ['copilot', 'own-key', 'local'].includes(provider);
  const first = `  ${place}${vendor && ` Model: ${vendor}`}`;
  return own ? [first, '  No text goes to agentage.'] : [first];
};

const argOf = (args: unknown): string => {
  if (!isRecord(args)) return '';
  if (typeof args['query'] === 'string') return JSON.stringify(args['query']);
  if (typeof args['path'] === 'string') return args['path'];
  return JSON.stringify(args);
};

const toolLine = (start: RunEvent | undefined, done: RunEvent): string => {
  const secs = `${(Number(done['ms'] ?? 0) / 1000).toFixed(1)} s`;
  const tool = String(start?.['tool'] ?? done['call']).padEnd(13);
  return `  ${tool}  ${argOf(start?.['args']).padEnd(38)}  ${secs}${done['ok'] === false ? '  failed' : ''}`;
};

const ENDS = ['run.completed', 'run.failed', 'run.cancelled', 'run.expired'];

const runView = (write: (text: string) => void) => {
  const calls = new Map<unknown, RunEvent>();
  let run = '';
  let midLine = false;
  let streamed = false;
  const line = (text: string): void => {
    write(`${midLine ? '\n' : ''}${text}\n`);
    midLine = false;
  };
  const delta = (event: RunEvent): void => {
    const text = String(event['text'] ?? '');
    write(text);
    streamed = true;
    midLine = !text.endsWith('\n');
  };
  const message = (event: RunEvent): void => {
    if (!streamed) delta(event);
    if (midLine) write('\n');
    midLine = streamed = false;
  };
  const summary = ({ type, usage }: RunEvent): void => {
    const { turns = 0, toolCalls = calls.size, credits = 0 } = isRecord(usage) ? usage : {};
    const counts = `${turns} turns  ${toolCalls} tool calls  ${credits} credits`;
    line(`${run}  ${type.slice('run.'.length)}  ${counts}`);
  };
  const handlers: Record<string, (event: RunEvent) => void> = {
    'run.started': (e) => {
      run = String(e['run'] ?? '');
      for (const text of placeLines(e)) line(text);
    },
    'tool.started': (e) => void calls.set(e['call'], e),
    'tool.completed': (e) => line(toolLine(calls.get(e['call']), e)),
    'message.delta': delta,
    message,
    'input.required': (e) => line(`  waits for a ${String(e['kind'])}; Ctrl-C cancels the run`),
    ...Object.fromEntries(ENDS.map((type) => [type, summary])),
  };
  return (event: RunEvent): void => {
    if (Object.hasOwn(handlers, event.type)) handlers[event.type]?.(event);
  };
};

export const refOf = (agent: string): AgentRef => {
  const [, id, name] = /^([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(agent) ?? [];
  if (!id || !name) throw new CliError('invalid_argument', `${agent} is not <id>/<name>`);
  return { id, name };
};

const ended = (last: RunEvent | undefined): void => {
  if (!last) throw new CliError('run_failed', 'the stream ended before the run did');
  if (last.type === 'run.completed') return;
  const { error, message, limit } = last;
  const why = [error, message, limit && `the ${String(limit)} limit`].filter(Boolean).join(': ');
  throw new CliError('run_failed', `the run ${last.type.slice('run.'.length)}${why && `: ${why}`}`);
};

const follow = async (opts: AgentRunOptions, deps: AgentDeps): Promise<void> => {
  const ref = refOf(opts.agent);
  const port = await deps.port();
  const abort = new AbortController();
  let run = '';
  // With a run id the stream goes on to run.cancelled; with none, only the request stops.
  const off = deps.onInterrupt(() => {
    if (!run) return abort.abort();
    void cancelRun(port, ref, run).catch(() => abort.abort());
  });
  const show = opts.events
    ? (e: RunEvent) => deps.write(`${JSON.stringify(e)}\n`)
    : runView(deps.write);
  let last: RunEvent | undefined;
  try {
    for await (const event of await startRun(port, ref, opts.question, abort.signal)) {
      if (event.type === 'run.started') run = String(event['run'] ?? '');
      if (ENDS.includes(event.type)) last = event;
      show(event);
    }
  } catch (err) {
    if (abort.signal.aborted) throw new CliError('cancelled', 'the run was cancelled');
    throw err;
  } finally {
    off();
  }
  ended(last);
};

export const runAgentRun = (opts: AgentRunOptions, deps: AgentDeps) =>
  exiting(() => follow(opts, deps));
