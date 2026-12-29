import { InvalidArgumentError, Option, type Command } from 'commander';
import { collectRows, type RowPage } from '../../core/host-client/collect-rows.js';
import { extensionClient, type ExtensionClient } from '../../core/host-client/extension-client.js';
import { NotAllowedError } from '../../lib/auth/auth-errors.js';
import { extensionAccess } from '../../lib/auth/extension-access.js';
import { logLines } from './logs-table.js';

interface LogsFlags {
  extension?: string;
  part?: string;
  since?: string;
  until?: string;
  level?: string;
  kind?: string;
  q?: string;
  fields?: string[];
  trace?: string;
  host?: string;
  apphost?: string;
  order?: 'asc' | 'desc';
  limit: number;
}

// Not `json`: that name makes the shared wrapper print its envelope, and errors, on stdout.
export interface LogsOptions extends LogsFlags {
  format: 'table' | 'json' | 'jsonl';
}

export interface LogsDeps {
  client: () => Promise<ExtensionClient>;
  write: (text: string) => void;
  // None when stdout is not a terminal, and then nothing is cut.
  columns: () => number | undefined;
}

const DEFAULT_LIMIT = 100;
const SINCE = '1h';
// Log rows live 30 days.
const TRACE_SINCE = '30d';

export const logsDeps: LogsDeps = {
  client: async () => extensionClient('logs', await extensionAccess('logs', 'admin')),
  write: (text) => void process.stdout.write(text),
  columns: () => process.stdout.columns,
};

// The flags as the arguments of the tool logs_query; the tool checks the values.
export const logsArgs = (flags: LogsFlags): Record<string, unknown> => {
  const { trace, fields, extension, part, until, level, kind, q, host, apphost } = flags;
  const args = {
    ...{ extension, part, level, kind, q, host, apphost, until },
    since: flags.since ?? (trace ? TRACE_SINCE : SINCE),
    order: flags.order ?? (trace ? 'asc' : 'desc'),
    fields: fields?.join(','),
    agcid: trace,
  };
  return Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));
};

const tableText = ({ rows, nextCursor }: RowPage, columns?: number): string[] => {
  if (rows.length === 0) return ['No row matches.'];
  const more = nextCursor ? [`${rows.length} rows, and there are more: --limit <n>.`] : [];
  return [...logLines(rows, columns), ...more];
};

const textOf = (page: RowPage, format: LogsOptions['format'], columns?: number): string[] => {
  if (format === 'json') return [JSON.stringify(page)];
  if (format === 'jsonl') return page.rows.map((row) => JSON.stringify(row));
  return tableText(page, columns);
};

const adminsOnly = (err: unknown): never => {
  if (err instanceof NotAllowedError) throw new Error('agentage logs is for admins only.');
  throw err;
};

export const runLogs = async (opts: LogsOptions, deps: LogsDeps = logsDeps): Promise<void> => {
  const { limit, format } = opts;
  const query = { tool: 'logs_query', key: 'events', args: logsArgs(opts), limit };
  const page = await deps
    .client()
    .then((client) => collectRows(client, query))
    .catch(adminsOnly);
  for (const line of textOf(page, format, deps.columns())) deps.write(`${line}\n`);
};

const limitOf = (text: string): number => {
  if (/^[1-9]\d*$/.test(text)) return Number(text);
  throw new InvalidArgumentError('It is not a number above 0.');
};

const EXAMPLES = `
Only for admins. Times are UTC. Examples:
  the last pass of the catalog worker:
    agentage logs --extension catalog --part worker --since 2h
  one request on every host, in time order:
    agentage logs --trace <agcid>
  the errors of one extension:
    agentage logs --extension memory --level error --since 1d`;

type Parsed = LogsFlags & { json?: boolean; jsonl?: boolean };

export const registerLogs = (program: Command, run: (opts: LogsOptions) => Promise<void>) =>
  program
    .command('logs')
    .description('Search the logs of the extensions on the hosts (admins only)')
    .option('--extension <id>', 'only this extension')
    .option('--part <name>', 'only this part: api, mcp, worker')
    .option('--since <time>', 'from: 30m, 1h, 7d or an ISO time (default: 1h, --trace: 30d)')
    .option('--until <time>', 'to: 30m, 1h, 7d or an ISO time')
    .option('--level <level>', 'only this level: info, warn, error')
    .option('--kind <kind>', 'only this kind: http, mcp, job, span, error, log, event')
    .option('--q <text>', 'only rows with this text in the message')
    .option('--fields <key:value...>', 'only rows with these fields, at most 4; needs --extension')
    .option('--trace <agcid>', 'one request by its id, oldest row first')
    .option('--host <name>', 'only this machine')
    .option('--apphost <name>', 'only this app host')
    .addOption(new Option('--order <order>', 'newest first: desc').choices(['asc', 'desc']))
    .option('--limit <n>', 'how many rows', limitOf, DEFAULT_LIMIT)
    .addOption(new Option('--json', 'one JSON object: { rows, nextCursor? }').conflicts('jsonl'))
    .option('--jsonl', 'one JSON object for each row, one on each line')
    .addHelpText('after', EXAMPLES)
    .action(({ json, jsonl, ...flags }: Parsed) =>
      run({ ...flags, format: json ? 'json' : jsonl ? 'jsonl' : 'table' })
    );
