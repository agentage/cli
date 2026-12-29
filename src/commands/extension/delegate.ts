import { type Command } from 'commander';
import { type DiscoveredExtension } from '../../core/loader/discover.js';
import { loadExtensions } from '../../core/loader/load.js';
import { loadOrder } from '../../core/loader/order.js';
import { installedExtensions } from '../../core/loader/installed.js';
import { loadSet, scan } from '../../core/loader/scan.js';
import { claimVerbs, commandNames, readHeld, type Verbs } from '../../core/loader/verbs.js';
import { NO_MACHINE, readMachine } from '../../core/profile/machine.js';
import { hasCommand, registerKit, stub } from './kit-commands.js';
import { kitCheck, loadKitTool, type LoadKitTool } from './kit-tool.js';

type Run = (opts: unknown) => Promise<void>;

// The CLI's own error handling around a stub's action.
type Wrap = (fn: () => Promise<void>) => Run;

// Loads the command's extension and its peers only, then hands it the whole command line.
const runDelegated = async (
  ext: DiscoveredExtension,
  name: string,
  extensions: DiscoveredExtension[],
  program: Command,
  argv: string[]
): Promise<void> => {
  const session = await loadExtensions(loadOrder([ext], extensions), program, kitCheck());
  try {
    const loaded = session.loaded.get(ext.id ?? '');
    const run = session.outcomes.get(ext.pkg);
    if (!loaded) throw new Error(`extension ${ext.id} ${run?.state}: ${run?.error}`);
    if (!loaded.program.commands.some((command) => command.name() === name))
      throw new Error(`extension ${ext.id} did not add the command ${name}`);
    await loaded.program.parseAsync(argv);
  } finally {
    await session.dispose();
  }
};

// Usage, exit 2: the core commands, then one line per extension with what it contributes.
const unknownCommand =
  (program: Command, core: string[], extensions: DiscoveredExtension[], verbs: Verbs) =>
  (operands: string[]): void => {
    const lines = [`error: unknown command '${operands[0]}'`, `core: ${core.join(', ')}`];
    for (const ext of extensions.filter((e) => e.commands.length > 0))
      lines.push(`${ext.id}: ${commandNames(ext, verbs).join(', ')}`);
    program.error(lines.join('\n'), { code: 'commander.unknownCommand', exitCode: 2 });
  };

const registerApi = (program: Command, ext: DiscoveredExtension, run: (name: string) => Run) => {
  for (const name of ext.commands.filter((n) => !hasCommand(program, n)))
    stub(program, name, `from the ${ext.id} extension`, run(name)).helpGroup(`${ext.id}:`);
};

// Manifests only, never code: each stub hands the command line, --help included, to the extension.
export const registerDelegates = (
  program: Command,
  argv: string[],
  wrap: Wrap,
  tool: LoadKitTool = loadKitTool
): void => {
  // Hidden commands (auth, for local clients) stay out of the usage line.
  const shown = program.createHelp().visibleCommands(program);
  const core = shown.map((command) => command.name()).filter((name) => name !== 'help');
  // The daemon's installation once it exists; before the one-time move, the old lists.
  const extensions = installedExtensions() ?? loadSet(scan(readMachine() ?? NO_MACHINE));
  const verbs = claimVerbs(extensions, readHeld());
  for (const ext of extensions) {
    if (ext.kind === 'kit') registerKit(program, ext, verbs, { argv, wrap, tool });
    else
      registerApi(program, ext, (name) =>
        wrap(() => runDelegated(ext, name, extensions, program, argv))
      );
  }
  program.on('command:*', unknownCommand(program, core, extensions, verbs));
};
