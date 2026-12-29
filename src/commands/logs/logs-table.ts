import { type HostRow } from '../../core/host-client/collect-rows.js';
import { isRecord } from '../../lib/fs/json-file.js';
import { cut } from '../extension/table.js';

const HEAD = ['TIME', 'LEVEL', 'SOURCE', 'MESSAGE', 'FIELDS'];
const VALUE_MAX = 40;
// Without a terminal nothing is cut, and one long message does not push every field away.
const PAD_MAX = 80;

// A log line is foreign text: no control character of it reaches the terminal.
const clean = (value: unknown): string =>
  String(value ?? '')
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .trim();

// `2026-12-29T20:23:01.123Z`: the stored time is UTC.
const timeOf = (ts: unknown): string => clean(ts).slice(11, 19);

const sourceOf = (row: HostRow): string =>
  [row['extension'], row['part']].map(clean).filter(Boolean).join('/');

const isShort = ([key, value]: [string, unknown]): boolean =>
  !key.startsWith('agentage.') &&
  !key.startsWith('exception.') &&
  ['string', 'number', 'boolean'].includes(typeof value) &&
  value !== '';

const errorType = (fields: Record<string, unknown>): unknown => {
  const { exception } = fields;
  return fields['exception.type'] ?? (isRecord(exception) ? exception['type'] : undefined);
};

// What the row says beside its message: the result first, then the short fields of the line.
const fieldsOf = (row: HostRow): string => {
  const fields = isRecord(row['fields']) ? row['fields'] : {};
  const result = { status: row['status'] || '', ms: row['ms'] || '', error: errorType(fields) };
  const short = Object.fromEntries(Object.entries(fields).filter(isShort));
  return Object.entries({ ...result, ...short })
    .filter(isShort)
    .map(([key, value]) => `${clean(key)}=${cut(clean(value), VALUE_MAX)}`)
    .join(' ');
};

const cellsOf = (row: HostRow): string[] => [
  timeOf(row['ts']),
  clean(row['level']),
  sourceOf(row),
  clean(row['msg']),
  fieldsOf(row),
];

const widest = (rows: string[][], at: number): number =>
  Math.max(...rows.map((row) => row[at]?.length ?? 0));

// The message takes at most 60 percent of the room, so a field always shows beside it.
export const logLines = (rows: HostRow[], columns?: number): string[] => {
  const all = [HEAD, ...rows.map(cellsOf)];
  const widths = [0, 1, 2].map((at) => widest(all, at));
  const used = widths.reduce((sum, width) => sum + width + 2, 0);
  const room = columns === undefined ? undefined : Math.max(columns - used, 0);
  const share = room === undefined ? PAD_MAX : Math.floor(room * 0.6);
  const message = Math.min(widest(all, 3), share);
  return all.map((cells) => {
    const [text = '', fields = ''] = cells.slice(3);
    const start = widths.map((width, at) => (cells[at] ?? '').padEnd(width));
    const shown = room === undefined ? text : cut(text, message);
    const line = [...start, shown.padEnd(message), fields].join('  ').trimEnd();
    return columns === undefined ? line : cut(line, columns);
  });
};
