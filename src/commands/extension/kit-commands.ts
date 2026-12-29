import { join } from 'node:path';
import { CommanderError, type Command } from 'commander';
import { getConfigDir } from '../../lib/fs/config.js';
import { type DiscoveredExtension } from '../../core/loader/discover.js';
import { type Verbs } from '../../core/loader/verbs.js';
import { type LoadKitTool } from './kit-tool.js';
import { kitValues } from './kit-values.js';
import { helpOrUnknown } from './list.js';

// A kit command's own exit code: the program returns it as the CLI's.
export const KIT_EXIT = 'agentage.kitExit';

type Run = (opts: unknown) => Promise<void>;

export interface KitRegistration {
  argv: string[];
  wrap: (fn: () => Promise<void>) => Run;
  tool: LoadKitTool;
}

const HELP = ['--help', '-h'];

const dashes = (argv: string[]): number => {
  const at = argv.indexOf('--');
  return at < 0 ? argv.length : at;
};

// The kit parses args and owns --json and --help; the token never reaches extension code.
const runKit = async (load: LoadKitTool, dir: string, command: string, argv: string[]) => {
  const tool = await load();
  delete process.env['AGENTAGE_TOKEN'];
  const help = argv.slice(0, dashes(argv)).some((arg) => HELP.includes(arg));
  const values = help ? {} : await kitValues(tool, dir, command);
  const dataDir = join(getConfigDir(), 'data');
  const code = await tool.runCommand({ dir, command, argv, dataDir, ...values });
  if (code !== 0) throw new CommanderError(code, KIT_EXIT, `${command} exited ${code}`);
};

// A stub per command: help from the manifest, the rest of the line to the extension's own code.
export const stub = (parent: Command, name: string, summary: string, run: Run): Command =>
  parent
    .command(name)
    .description(summary)
    .helpOption(false)
    .allowUnknownOption()
    .allowExcessArguments()
    .action(run);

export const hasCommand = (program: Command, name: string): boolean =>
  program.commands.some((command) => command.name() === name);

// `agentage {id}` alone prints its commands from the manifest; an unknown one is usage.
const groupOf = (program: Command, id: string): Command =>
  program
    .command(id)
    .description(`the commands of the ${id} extension`)
    .helpGroup(`${id}:`)
    .helpCommand(false)
    .allowExcessArguments()
    .action(helpOrUnknown);

// `agentage {id} {command}` always; `agentage {command}` where the verb is its own.
export const registerKit = (
  program: Command,
  ext: DiscoveredExtension,
  verbs: Verbs,
  { argv, wrap, tool }: KitRegistration
): void => {
  const id = ext.id ?? '';
  // An extension may have the id of a core command (logs): the core command keeps the name.
  const group = hasCommand(program, id) ? undefined : groupOf(program, id);
  const run = (name: string, words: number) =>
    wrap(() => runKit(tool, ext.dir, name, argv.slice(2 + words)));
  for (const { name, summary } of ext.kitCommands) {
    if (group) stub(group, name, summary, run(name, 2));
    if (verbs.top.get(name) === ext.pkg)
      stub(program, name, summary, run(name, 1)).helpGroup(`${id}:`);
  }
};
