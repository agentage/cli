import { type Command } from 'commander';
import { daemonOff } from '../../lib/daemon/daemon-file.js';
import { setExit } from '../../lib/exit-code.js';
import { type AgentRow } from '../../lib/daemon/daemon-contract.js';
import { listAgents } from '../../lib/daemon/agent-client.js';
import { provenPort } from '../../lib/daemon/daemon-probe.js';
import { addJson, CliError, codeOf, isJsonRun, WithMeta } from '../../lib/json-output.js';
import { helpOrUnknown } from '../extension/list.js';
import { type ProgramDeps } from '../../program.js';
import { engineLine, engineOf } from './agent-engine.js';
import { type AgentRunsOptions } from './agent-runs.js';

export interface AgentDeps {
  port: () => Promise<number>;
  write: (text: string) => void;
  onInterrupt: (fn: () => void) => () => void;
  // None when stdout is not a terminal, and then nothing is cut.
  columns?: () => number | undefined;
}

export interface AgentListOptions {
  json?: boolean;
}

const USAGE = [
  'invalid_argument',
  'VALIDATION_ERROR',
  'AGENT_NOT_FOUND',
  'RUN_NOT_FOUND',
  'run_not_found',
];
const NO_DAEMON = ['daemon_unavailable', 'daemon_disabled', 'no_agent_runner'];

export const exiting = <T>(run: () => Promise<T>): Promise<T> =>
  run().catch((err: unknown) => {
    if (USAGE.includes(codeOf(err))) setExit(2);
    if ([...NO_DAEMON, 'ENGINE_UNAVAILABLE'].includes(codeOf(err))) setExit(3);
    throw err;
  });

const cells = (row: AgentRow): string[] => [
  row.id,
  row.title,
  `tools: ${row.tools?.length ?? 0}`,
  `writes: ${row.writes ? 'yes' : 'none'}`,
  `model: ${row.model}`,
];

const lines = (rows: string[][]): string[] => {
  const width = (i: number): number => Math.max(...rows.map((r) => r[i]?.length ?? 0));
  return rows.map((r) => r.map((cell, i) => cell.padEnd(width(i))).join('    '));
};

export const runAgentList = (_opts: AgentListOptions, deps: AgentDeps) =>
  exiting(async () => {
    const port = await deps.port();
    const rows = await listAgents(port);
    const engine = await engineOf(port, rows[0]?.id);
    const text = rows.length
      ? lines(rows.map(cells))
      : ['No extension on this machine has agents.'];
    if (engine) text.push(engineLine(engine));
    if (!isJsonRun()) for (const line of text) console.log(line);
    return engine ? new WithMeta(rows, { engine }) : rows;
  });

export const agentDeps: AgentDeps = {
  // Never starts a daemon, and sends a question only to the daemon of this config folder.
  port: async () => {
    if (daemonOff()) throw new CliError('daemon_disabled', 'AGENTAGE_NO_DAEMON=1 is set');
    const found = await provenPort();
    if (found) return found;
    throw new CliError('daemon_unavailable', 'the daemon is not running: agentage daemon start');
  },
  write: (text) => void process.stdout.write(text),
  columns: () => process.stdout.columns,
  onInterrupt: (fn) => {
    process.once('SIGINT', fn);
    return () => void process.off('SIGINT', fn);
  },
};

type Agent = ProgramDeps['agent'];
type Actions = { [K in keyof Agent]: (opts: Parameters<Agent[K]>[0]) => Promise<void> };

export const registerAgent = (program: Command, actions: Actions): void => {
  const group = program
    .command('agent')
    .description('List and run the agents of the extensions on this machine, and read their runs')
    .allowExcessArguments()
    .action(helpOrUnknown);
  addJson(
    group.command('list').description('Each agent: id, title, tools, model; then the engine')
  ).action((opts: AgentListOptions) => actions.list(opts));
  group
    .command('run')
    .description('Ask one agent a question and print its answer')
    .argument('<agent>', '<id>/<name>, as agent list shows it')
    .argument('<question>', 'the question, in quotes')
    .option('--json', 'one JSON object for each event, one on each line')
    .action((agent: string, question: string, opts: { json?: boolean }) =>
      actions.run({ agent, question, events: opts.json })
    );
  addRuns(group, actions);
};

const addRuns = (group: Command, actions: Actions): void => {
  addJson(
    group
      .command('runs')
      .description('The runs of all agents or of one, newest first')
      .argument('[agent]', '<id>/<name>, as agent list shows it')
      .option('--status <list>', 'only these statuses, with commas: failed,expired')
      .option('--limit <n>', 'how many runs, 20 if not set')
      .option('--all', 'every run')
  ).action((agent: string | undefined, opts: AgentRunsOptions) => actions.runs({ ...opts, agent }));
  addJson(
    group
      .command('show')
      .description('One run: its facts and its transcript')
      .argument('<run>', 'the run id, as agent runs shows it')
  ).action((run: string, opts: { json?: boolean }) => actions.show({ ...opts, run }));
};
