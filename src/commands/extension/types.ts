import { type Command } from 'commander';
import { installationRows } from '../../core/loader/installed.js';
import { addJson, CliError } from '../../lib/json-output.js';
import { loadKitTool, type LoadKitTool } from './kit-tool.js';

export interface ExtensionTypesOptions {
  dir?: string;
  check?: boolean;
  owner?: string[];
  json?: boolean;
}

// `<owner>.<key>` and `<owner>.<name>:write` name their owner before the first dot.
const ownerIds = (uses: Record<string, string[] | undefined> = {}): Set<string> =>
  new Set(
    Object.values(uses)
      .flat()
      .flatMap((entry) => (entry?.includes('.') ? [entry.slice(0, entry.indexOf('.'))] : []))
  );

// The folders of the used owners this machine has installed; the kit looks in node_modules after.
const installedOwners = async (tool: LoadKitTool, dir: string): Promise<string[]> => {
  const wanted = ownerIds((await (await tool()).readManifest(dir)).agentage.uses);
  return installationRows().flatMap((row) => (row.dir && wanted.has(row.id) ? [row.dir] : []));
};

const OUT_OF_DATE = /out of date/;

// Writes src/agentage-env.d.ts from the manifest and its owners; --check only compares.
export const runExtensionTypes = async (
  { dir = '.', check, owner }: ExtensionTypesOptions = {},
  tool: LoadKitTool = loadKitTool
) => {
  const owners = owner?.length ? owner : await installedOwners(tool, dir);
  const result = await (
    await tool()
  )
    .types({ dir, check: check === true, owners })
    .catch((err: unknown) => {
      const message = (err as Error).message;
      throw OUT_OF_DATE.test(message) ? new CliError('not_conforming', message) : err;
    });
  console.log(result.changed ? `wrote ${result.file}` : `${result.file} is up to date`);
  return { ...result, owners };
};

const TYPES_HELP = `
Writes src/agentage-env.d.ts from the manifest: the own settings, secrets and databases, and those
of each owner named in agentage.uses, so ctx.setting(), ctx.secret() and ctx.db() are typed. No
code of another extension runs. The owners come from each --owner folder, else from the
extensions installed on this machine, then from node_modules. --check writes nothing and exits 1
(not_conforming) when the file differs.`;

const collect = (value: string, all: string[] = []): string[] => [...all, value];

export const addTypes = (group: Command, types: (opts: ExtensionTypesOptions) => Promise<void>) =>
  addJson(
    group
      .command('types')
      .description('Write src/agentage-env.d.ts, the typed keys; --check only compares')
      .option('--dir <path>', 'the extension package folder (default: the current folder)')
      .option('--check', 'write nothing; exit 1 when the file differs')
      .option('--owner <dir>', 'the package folder of a used owner (repeatable)', collect)
  )
    .addHelpText('after', TYPES_HELP)
    .action(types);
