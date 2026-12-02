import { type Command } from 'commander';
import { addJson } from '../../lib/json-output.js';
import { helpOrUnknown } from '../extension/list.js';
import { type ConfigGetOptions } from './config-get.js';
import { type ConfigListOptions } from './config-list.js';
import { type ConfigSetOptions, type ConfigUnsetOptions } from './config-set.js';

type Action<T> = (opts: T) => Promise<void>;

export interface ConfigActions {
  list: Action<ConfigListOptions>;
  get: Action<ConfigGetOptions>;
  set: Action<ConfigSetOptions>;
  unset: Action<ConfigUnsetOptions>;
}

const CONFIG_HELP = `
A key is <owner>.<key>: the owner is an extension id, or shared for a value every extension that
declares shared.<key> reads (agentage config set shared.userNickName=ann). The daemon checks each
value against the manifests, stores it, and restarts the extensions that read it; it starts when
none runs. A secret is never printed: config set <owner>.<name> with no =value reads it from stdin,
or asks for it on a terminal; a secret given as <key>=<value> is refused.`;

const addList = (group: Command, list: ConfigActions['list']): void => {
  addJson(
    group
      .command('list')
      .description('Each key with its type, value and source (default or set)')
      .argument('[owner]', 'only this extension id, or shared')
  ).action((owner: string | undefined, opts: { json?: boolean }) => list({ ...opts, owner }));
};

const addGet = (group: Command, get: ConfigActions['get']): void => {
  addJson(
    group
      .command('get')
      .description('Print one value; never a secret')
      .argument('<key>', '<owner>.<key>')
  ).action((key: string, opts: { json?: boolean }) => get({ ...opts, key }));
};

const addSet = (group: Command, { set, unset }: ConfigActions): void => {
  addJson(
    group
      .command('set')
      .description('Set values: <owner>.<key>=<value>, or <owner>.<secret> alone to type it')
      .argument('<pairs...>', '<owner>.<key>=<value>, one or more')
  ).action((pairs: string[], opts: { json?: boolean }) => set({ ...opts, pairs }));
  addJson(
    group
      .command('unset')
      .description('Remove stored values: the declared default applies again')
      .argument('<keys...>', '<owner>.<key>, one or more')
  ).action((keys: string[], opts: { json?: boolean }) => unset({ ...opts, keys }));
};

// Bare `config` prints its help, an unknown subcommand is usage; the values live in settings.json and secrets.json (D125.7).
export const registerConfig = (program: Command, actions: ConfigActions): void => {
  const group = program
    .command('config')
    .description('Settings and secrets of the extensions on this machine')
    .addHelpText('after', CONFIG_HELP)
    .allowExcessArguments()
    .action(helpOrUnknown);
  addList(group, actions.list);
  addGet(group, actions.get);
  addSet(group, actions);
};
