import { rmSync } from 'node:fs';
import { CliError } from '../../lib/json-output.js';
import { cacheDir, CURRENT, syncRepo, withCloneLock } from '../../lib/market/repo-cache.js';
import { manifestAt, offersAt } from '../../lib/market/repo-entries.js';
import { type Git } from '../../lib/market/repo-git.js';
import {
  readMarkets,
  REPO,
  writeMarkets,
  type RepoMarket,
} from '../../lib/market/repo-markets-file.js';
import { table } from './table.js';

export interface MarketCmdDeps {
  git: Git;
  now?: () => Date;
}

export interface MarketAddOptions {
  repo: string;
  json?: boolean;
}

export interface MarketListOptions {
  json?: boolean;
}

export interface MarketRemoveOptions {
  name: string;
  json?: boolean;
}

// The three runs of `extension market`, as the program's deps hold them.
export interface MarketRuns {
  add: (opts: MarketAddOptions) => Promise<unknown>;
  list: (opts: MarketListOptions) => Promise<unknown>;
  remove: (opts: MarketRemoveOptions) => Promise<unknown>;
}

export const BUILD_NOTE =
  'installs from this market run its build scripts as you, outside the seal, with your files in reach; add only a market you trust';

const repoOf = (input: string): string => {
  const repo = input.replace(/\.git$/, '');
  if (!REPO.test(repo)) throw new CliError('invalid_argument', `${input}: not <owner>/<repo>`);
  return repo;
};

const sameRepo = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

const claimed = (markets: RepoMarket[], name: string, repo: string): void => {
  const other = markets.find((m) => m.name === name && !sameRepo(m.repo, repo));
  if (other)
    throw new CliError(
      'invalid_argument',
      `the market name ${name} is taken by ${other.repo}; nothing added`
    );
};

// The manifest name, read at the newest ref; a failed first add leaves no clone behind.
const nameAt = async (repo: string, markets: RepoMarket[], deps: MarketCmdDeps) => {
  let name = '';
  const { commit } = await syncRepo(deps.git, repo, async (at) => {
    name = (await manifestAt(deps.git, { repo, commit: at })).name;
    claimed(markets, name, repo);
  });
  return { commit, name };
};

// Clones the repo, reads its manifest; the same repo again changes nothing.
export const runMarketAdd = async (opts: MarketAddOptions, deps: MarketCmdDeps) => {
  const repo = repoOf(opts.repo);
  const markets = readMarkets();
  const had = markets.find((m) => sameRepo(m.repo, repo));
  const { commit, name } = await nameAt(repo, markets, deps);
  const row = had ?? { name, repo, added: (deps.now?.() ?? new Date()).toISOString() };
  if (!had) writeMarkets([...markets, row]);
  const offers = await offersAt(deps.git, { name: row.name, repo, commit });
  console.log(
    `market ${row.name} ${repo}: ${offers.length} extensions${had ? ' (already added)' : ''}`
  );
  console.error(BUILD_NOTE);
  return { ...row, extensions: offers.length, already: had !== undefined };
};

// The count at the last fetched ref: no network.
const countOf = async (market: RepoMarket, git: Git): Promise<number | null> =>
  manifestAt(git, { repo: market.repo, commit: CURRENT }).then(
    (m) => m.extensions.length,
    () => null
  );

export const runMarketList = async (_opts: MarketListOptions, deps: MarketCmdDeps) => {
  const rows = await Promise.all(
    readMarkets().map(async (m) => ({ ...m, extensions: await countOf(m, deps.git) }))
  );
  const cells = rows.map((r) => [r.name, r.repo, String(r.extensions ?? '?')]);
  const lines = table([['NAME', 'REPO', 'EXTENSIONS'], ...cells]);
  for (const line of rows.length > 0 ? lines : ['no repo markets']) console.log(line);
  return rows;
};

// Forgets the market and its clone; installed extensions from it keep running.
export const runMarketRemove = async (opts: MarketRemoveOptions) => {
  const markets = readMarkets();
  const gone = markets.find((m) => m.name === opts.name);
  if (!gone) throw new CliError('not_installed', `no market ${opts.name} on this machine`);
  writeMarkets(markets.filter((m) => m !== gone));
  await withCloneLock(gone.repo, async () =>
    rmSync(cacheDir(gone.repo), { recursive: true, force: true })
  );
  console.log(`removed market ${gone.name} (${gone.repo}); its installed extensions stay`);
  return { name: gone.name, repo: gone.repo };
};
