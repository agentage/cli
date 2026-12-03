import { type Command } from 'commander';
import { addJson } from '../../lib/json-output.js';
import {
  type MarketAddOptions,
  type MarketListOptions,
  type MarketRemoveOptions,
} from './market.js';

type Action<T> = (opts: T) => Promise<void>;

export interface MarketActions {
  add: Action<MarketAddOptions>;
  list: Action<MarketListOptions>;
  remove: Action<MarketRemoveOptions>;
}

const MARKET_HELP = `
A repo market is a GitHub repo with agentage-market.json at its root. Its extensions install by
id (the site market first) or as <market>/<id>, from the newest v* tag, else the default branch.
git's own credentials reach private repos (GH_TOKEN or GITHUB_TOKEN too); nothing is stored. An
extension with a build script is built on this machine: npm ci, then npm run build.`;

// `extension market add | list | remove`: this machine's repo markets, in markets.json.
export const addMarket = (group: Command, actions: MarketActions): void => {
  const market = group
    .command('market')
    .description('Add, list or remove the GitHub repos that offer extensions')
    .addHelpText('after', MARKET_HELP);
  addJson(
    market
      .command('add')
      .description('Add a GitHub repo as a market (clones it, reads its manifest)')
      .argument('<repo>', '<owner>/<repo>')
  ).action((repo: string, opts: { json?: boolean }) => actions.add({ ...opts, repo }));
  addJson(
    market.command('list').description('Show each repo market: name, repo, extensions')
  ).action(actions.list);
  addJson(
    market
      .command('remove')
      .description('Forget a repo market; its installed extensions keep running')
      .argument('<name>', 'the market name')
  ).action((name: string, opts: { json?: boolean }) => actions.remove({ ...opts, name }));
};
