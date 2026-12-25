import {
  listRuns,
  PAGE_SIZE,
  type RunPage,
  type RunQuery,
  type RunRow,
} from '../../lib/daemon/agent-client.js';
import { CliError, isJsonRun, WithMeta } from '../../lib/json-output.js';
import { table } from '../extension/table.js';
import { refOf } from './agent-run.js';
import { exiting, type AgentDeps } from './agent.js';
import { duration, startTime } from './run-format.js';

export interface AgentRunsOptions {
  agent?: string;
  status?: string;
  limit?: string;
  all?: boolean;
  json?: boolean;
}

const DEFAULT_LIMIT = 20;

const wanted = ({ all, limit }: AgentRunsOptions): number => {
  if (all) return Infinity;
  if (limit === undefined) return DEFAULT_LIMIT;
  if (/^[1-9]\d*$/.test(limit)) return Number(limit);
  throw new CliError('invalid_argument', `--limit ${limit} is not a number above 0`);
};

const collect = async (port: number, query: Omit<RunQuery, 'limit'>, want: number) => {
  const rows: RunRow[] = [];
  let cursor: string | undefined;
  let page: RunPage;
  do {
    const limit = Math.min(want - rows.length, PAGE_SIZE);
    page = await listRuns(port, { ...query, limit, cursor });
    rows.push(...page.rows);
    cursor = page.nextCursor ?? undefined;
  } while (cursor && page.rows.length && rows.length < want);
  return { ...page, rows };
};

const cells = (row: RunRow): string[] => [
  row.id,
  row.agent,
  row.status,
  row.trigger,
  row.model?.provider ?? '-',
  startTime(row.startedAt),
  typeof row.ms === 'number' ? duration(row.ms) : '-',
];

const cut = (text: string, room: number): string => {
  const chars = Array.from(text);
  if (chars.length <= room) return text;
  return room > 3 ? `${chars.slice(0, room - 3).join('')}...` : '';
};

// One width for the last cell, so that every title starts in the same column.
const aligned = (rows: string[][]): string[][] => {
  const width = Math.max(...rows.map((row) => row.at(-1)?.length ?? 0));
  return rows.map((row) => [...row.slice(0, -1), (row.at(-1) ?? '').padStart(width)]);
};

const lines = (rows: RunRow[], columns = Infinity): string[] =>
  table(aligned(rows.map(cells))).map((line, i) => {
    const title = (rows[i]?.title ?? '').replace(/\p{Cc}+/gu, ' ');
    return `${line}  ${cut(title, columns - line.length - 2)}`.trimEnd();
  });

const footer = ({ rows, total, nextCursor }: RunPage): string[] => {
  const count = total === undefined ? '' : `The latest ${rows.length} of ${total} runs.`;
  const more = nextCursor ? 'More: --limit <n> or --all.' : '';
  const text = [count, more].filter(Boolean).join(' ');
  return text ? [text] : [];
};

const report = (page: RunPage, filtered: boolean, columns?: number): string[] => {
  if (page.rows.length) return [...lines(page.rows, columns), ...footer(page)];
  return [filtered ? 'No run matches.' : 'No agent has run on this machine yet.'];
};

export const runAgentRuns = (opts: AgentRunsOptions, deps: AgentDeps) =>
  exiting(async () => {
    const ref = opts.agent === undefined ? undefined : refOf(opts.agent);
    const want = wanted(opts);
    const page = await collect(await deps.port(), { ref, status: opts.status }, want);
    if (!isJsonRun()) {
      const text = report(page, Boolean(ref ?? opts.status), deps.columns?.());
      for (const line of text) console.log(line);
    }
    const { rows, nextCursor, total } = page;
    return new WithMeta(rows, { nextCursor, ...(total !== undefined && { total }) });
  });
