import { type Command } from 'commander';
import { addJson } from '../../lib/json-output.js';
import { type ExtensionCreateOptions, PARTS, TEMPLATE } from './create.js';

export const addCreate = (group: Command, create: (o: ExtensionCreateOptions) => Promise<void>) =>
  addJson(
    group
      .command('create')
      .description('Create ./extension-<id> from the extension template with the parts named')
      .argument('<id>', 'the extension id, also its host and contract name')
      .argument('[parts...]', `parts to keep (default: all eight): ${PARTS.join(', ')}`)
      .option(
        '--from <owner/repo[#branch][:folder]>',
        `the template repo and folder (default: ${TEMPLATE})`
      )
      .option('--no-install', 'build the folder, but do not give it to the daemon')
      .option(
        '--blank',
        'keep the parts but not the notes example (no effect on a template that is already blank)'
      )
      .option(
        '--into <dir>',
        'write <dir>/<id> for a shared repo (no repo files of its own); <dir> is its extensions folder'
      )
      .option('--yes', 'run code from another --from repo or branch without asking')
      .addHelpText(
        'after',
        '\nExample:\n  agentage extension create my-ext app api   (parts may also be app,api)'
      )
  ).action((id: string, parts: string[], o: Omit<ExtensionCreateOptions, 'id' | 'parts'>) =>
    create({ id, parts, ...o })
  );
