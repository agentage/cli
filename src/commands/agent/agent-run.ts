import {
  cancelRun,
  startRun,
  type AgentRef,
  type RunEvent,
} from '../../lib/daemon/agent-client.js';
import { CliError, codeOf, writeError } from '../../lib/json-output.js';
import { exiting, type AgentDeps } from './agent.js';
import { ENDS, runView, whyOf } from './run-view.js';

export interface AgentRunOptions {
  agent: string;
  question: string;
  // Not `json`: stdout holds one object for each event, and errors stay on stderr.
  events?: boolean;
}

export const refOf = (agent: string): AgentRef => {
  const [, id, name] = /^([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(agent) ?? [];
  if (!id || !name) throw new CliError('invalid_argument', `${agent} is not <id>/<name>`);
  return { id, name };
};

const ended = (last: RunEvent | undefined): void => {
  if (!last) throw new CliError('run_failed', 'the stream ended before the run did');
  if (last.type === 'run.completed') return;
  const why = whyOf(last);
  throw new CliError('run_failed', `the run ${last.type.slice('run.'.length)}${why && `: ${why}`}`);
};

const REFUSALS = [
  'AGENT_NOT_FOUND',
  'VALIDATION_ERROR',
  'AGENT_REFUSED',
  'ENGINE_UNAVAILABLE',
  'no_agent_runner',
];

// A script reads the code on stdout; the sentence still goes to stderr.
const refused = (err: unknown, opts: AgentRunOptions, deps: AgentDeps): never => {
  if (opts.events && REFUSALS.includes(codeOf(err))) writeError({ writeOut: deps.write }, err);
  throw err;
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
    : runView(opts.agent, deps.write);
  let last: RunEvent | undefined;
  try {
    const events = await startRun(port, ref, opts.question, abort.signal).catch((err: unknown) => {
      if (abort.signal.aborted) throw err;
      return refused(err, opts, deps);
    });
    for await (const event of events) {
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
