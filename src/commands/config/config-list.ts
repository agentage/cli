import { type SecretRow, type SettingRow, type ValueRow } from '../../lib/daemon/values.types.js';
import { isJsonRun } from '../../lib/json-output.js';
import { type ConfigDeps } from './config-keys.js';

export interface ConfigListOptions {
  owner?: string;
  json?: boolean;
}

// Text as typed; anything else as JSON, so `"5"` and `5` read apart.
export const shown = (value: unknown): string =>
  value === undefined ? '(none)' : typeof value === 'string' ? value : JSON.stringify(value);

// One last cell: the share mode, and for a shared.<key> who declares it.
const note = (row: { share?: string; declaredBy?: string[] }): string =>
  [row.share && `share ${row.share}`, row.declaredBy && `declared by ${row.declaredBy.join(', ')}`]
    .filter(Boolean)
    .join('; ');

const settingCells = (s: SettingRow): string[] => [
  s.key,
  s.type,
  shown(s.value),
  s.source,
  note(s),
];

// A secret is its name and whether it is set, never a value.
const secretCells = (s: SecretRow): string[] => [
  s.key,
  'secret',
  s.set ? '***' : '(not set)',
  s.set ? 'set' : '',
  note(s),
];

const lines = (rows: string[][]): string[] => {
  const widths = rows[0]?.map((_, i) => Math.max(...rows.map((r) => (r[i] ?? '').length))) ?? [];
  return rows.map((r) =>
    r
      .map((cell, i) => cell.padEnd(widths[i] ?? 0))
      .join('  ')
      .trimEnd()
  );
};

const conflicts = (rows: ValueRow[]): string[] =>
  rows.flatMap((row) =>
    row.settings.flatMap((s) => (s.conflict ? [`conflict: ${s.conflict}`] : []))
  );

export const runConfigList = async (opts: ConfigListOptions, deps: ConfigDeps) => {
  const rows = await (await deps.host()).values(opts.owner);
  const cells = rows.flatMap((row) => [
    ...row.settings.map(settingCells),
    ...row.secrets.map(secretCells),
  ]);
  const text = cells.length ? lines(cells) : ['no settings'];
  // With --json the rows are the answer: no table on stderr.
  if (!isJsonRun()) for (const line of [...text, ...conflicts(rows)]) console.log(line);
  return rows;
};
