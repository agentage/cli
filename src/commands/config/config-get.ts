import { CliError, isJsonRun } from '../../lib/json-output.js';
import { type ConfigDeps, LIST_HINT, ownerOf, secretRefused } from './config-keys.js';
import { shown } from './config-list.js';

export interface ConfigGetOptions {
  key: string;
  json?: boolean;
}

// One value; a secret is refused by name and never printed.
export const runConfigGet = async (opts: ConfigGetOptions, deps: ConfigDeps) => {
  const owner = ownerOf(opts.key);
  const rows = await (await deps.host()).values(owner);
  const all = rows.flatMap((row) => row.settings);
  if (rows.some((row) => row.secrets.some((s) => s.key === opts.key)))
    throw secretRefused(opts.key, 'config get never prints one; config list shows if it is set');
  const found = all.find((s) => s.key === opts.key);
  if (!found)
    throw new CliError(
      'invalid_argument',
      `${opts.key}: ${owner} declares no such key; ${LIST_HINT}`
    );
  if (!isJsonRun()) console.log(shown(found.value));
  return { key: found.key, type: found.type, value: found.value, source: found.source };
};
