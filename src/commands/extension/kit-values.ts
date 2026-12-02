import { readFileSync } from 'node:fs';
import { join } from 'node:path';
// Type only: startup never loads the kit.
import type { ResolvedShared, SharedBuckets } from '@agentage/extension/tool';
import { installationRows } from '../../core/loader/installed.js';
import { getConfigDir } from '../../lib/fs/config.js';
import { isRecord } from '../../lib/fs/json-file.js';
import { CliError, messageOf } from '../../lib/json-output.js';
import { type KitTool } from './kit-tool.js';

type Rows = Record<string, Record<string, unknown>>;
type Agentage = Awaited<ReturnType<KitTool['readManifest']>>['agentage'];

export interface KitValues {
  shared: ResolvedShared;
  owners: Record<string, string>;
}

// The daemon writes these files by rename, so a plain read sees one whole version, as its own reads do.
const rowsOf = (kind: 'settings' | 'secrets'): Rows => {
  let text: string;
  try {
    text = readFileSync(join(getConfigDir(), `${kind}.json`), 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw err;
  }
  let all: unknown;
  try {
    all = JSON.parse(text);
  } catch {
    throw new Error(`${kind}.json is not valid JSON`);
  }
  if (!isRecord(all) || !Object.values(all).every(isRecord))
    throw new Error(`${kind}.json is not an object of rows by id`);
  return all as Rows;
};

// Every installed folder with a readable manifest, the daemon's set of owners; disabled rows too.
const installedOwners = async (tool: KitTool, own: string) => {
  const manifests = new Map<string, Agentage>();
  const dirs: Record<string, string> = {};
  for (const { id, dir } of installationRows()) {
    if (id === own || dir === null) continue;
    const pkg = await tool.readManifest(dir).catch(() => undefined);
    if (pkg) (manifests.set(id, pkg.agentage), (dirs[id] = dir));
  }
  return { manifests, dirs };
};

const resolve = async (tool: KitTool, dir: string): Promise<KitValues> => {
  const { agentage } = await tool.readManifest(dir);
  const { manifests, dirs } = await installedOwners(tool, agentage.id);
  const buckets = {
    settings: rowsOf('settings'),
    secrets: rowsOf('secrets') as SharedBuckets['secrets'],
  };
  return { shared: tool.resolveShared(agentage, manifests, buckets, process.env), owners: dirs };
};

const codeOf = (err: unknown): string => {
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? ` (${code})` : '';
};

// What ctx.settings, ctx.secrets, setting(), secret() and db() read, as the daemon resolves them.
export const kitValues = (tool: KitTool, dir: string, command: string): Promise<KitValues> =>
  resolve(tool, dir).catch((err: unknown) => {
    const why = `${messageOf(err)}${codeOf(err)}`;
    throw new CliError('extension_failed', `${command}: cannot resolve its values: ${why}`);
  });
