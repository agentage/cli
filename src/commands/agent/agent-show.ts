import {
  findRun,
  getRun,
  runEvents,
  type RunDetail,
  type RunEvent,
} from '../../lib/daemon/agent-client.js';
import { CliError, isJsonRun } from '../../lib/json-output.js';
import { exiting, type AgentDeps } from './agent.js';
import { duration, startTime } from './run-format.js';
import { ENDS, runView, whyOf } from './run-view.js';

export interface AgentShowOptions {
  run: string;
  json?: boolean;
}

const use = ({ usage = {} }: RunDetail): string => {
  const { turns = 0, toolCalls = 0, toolErrors = 0 } = usage;
  const { tokensIn = 0, tokensOut = 0, credits = 0 } = usage;
  const calls = `${turns} turns, ${toolCalls} tool calls (${toolErrors} failed)`;
  return `${calls}, ${tokensIn} tokens in, ${tokensOut} tokens out, ${credits} credits`;
};

const header = (run: RunDetail): string[] => [
  `${run.id}  ${run.agent}  ${run.status}`,
  `  where:    ${run.where}`,
  `  model:    ${run.model?.provider ?? '-'} ${run.model?.name ?? ''}`.trimEnd(),
  `  started:  ${startTime(run.startedAt)}`,
  `  duration: ${typeof run.ms === 'number' ? duration(run.ms) : '-'}`,
  `  use:      ${use(run)}`,
  '',
];

// Each event is printed as it comes, so a run that still goes on can be followed.
const transcript = async (
  agent: string,
  events: AsyncIterable<RunEvent>,
  write: AgentDeps['write']
): Promise<RunEvent[]> => {
  const show = isJsonRun() ? undefined : runView(agent, write, false);
  const seen: RunEvent[] = [];
  for await (const event of events) {
    seen.push(event);
    show?.(event);
  }
  const end = seen.find((event) => ENDS.includes(event.type));
  if (!end) throw new CliError('run_failed', 'the stream ended before the run did');
  const why = whyOf(end);
  if (show && why) write(`  ${why}\n`);
  return seen;
};

const read = async (run: string, port: number, write: AgentDeps['write']) => {
  const row = await findRun(port, run);
  const detail = await getRun(port, row);
  if (!isJsonRun()) write(`${header(detail).join('\n')}\n`);
  const events = await transcript(detail.agent, await runEvents(port, row), write);
  return { ...detail, steps: detail.steps ?? [], events };
};

export const runAgentShow = (opts: AgentShowOptions, deps: AgentDeps) =>
  exiting(async () => read(opts.run, await deps.port(), deps.write));
