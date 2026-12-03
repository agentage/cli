import { rmSync } from 'node:fs';
import { CliError } from '../../lib/json-output.js';
import {
  cacheDir,
  CURRENT,
  manifestAt,
  syncLocked,
  withCloneLock,
} from '../../lib/market/repo-cache.js';
import { offersAt } from '../../lib/market/repo-entries.js';
import { type Git } from '../../lib/market/repo-git.js';
import {
  marketsToWrite,
  readMarkets,
  REPO,
  withMarkets,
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
  const { commit } = await syncLocked(deps.git, repo, async (at) => {
    name = (await manifestAt(deps.git, { repo, commit: at })).name;
    claimed(markets, name, repo);
  });
  return { commit, name };
};

const dropClone = (repo: string): void => rmSync(cacheDir(repo), { recursive: true, force: true });

// The row, written under the lock from the file as it is now; another add may have landed first.
const record = (repo: string, name: string, now: Date) =>
  withMarkets((markets) => {
    const had = markets.find((m) => sameRepo(m.repo, repo));
    if (had) return { row: had, already: true };
    claimed(markets, name, repo);
    const row = { name, repo, added: now.toISOString() };
    writeMarkets([...markets, row]);
    return { row, already: false };
  });

// Under the clone lock, then the markets.json lock (one order everywhere): row and clone together.
const addLocked = async (repo: string, deps: MarketCmdDeps) => {
  const markets = marketsToWrite();
  const fresh = !markets.some((m) => sameRepo(m.repo, repo));
  const { commit, name } = await nameAt(repo, markets, deps);
  const recorded = await record(repo, name, deps.now?.() ?? new Date()).catch((err: unknown) => {
    if (fresh && !readMarkets().some((m) => sameRepo(m.repo, repo))) dropClone(repo);
    throw err;
  });
  return { ...recorded, commit };
};

// Clones the repo, reads its manifest; the same repo again changes nothing.
export const runMarketAdd = async (opts: MarketAddOptions, deps: MarketCmdDeps) => {
  const repo = repoOf(opts.repo);
  marketsToWrite();
  const { row, already, commit } = await withCloneLock(repo, () => addLocked(repo, deps));
  const offers = await offersAt(deps.git, { name: row.name, repo, commit });
  console.log(
    `market ${row.name} ${repo}: ${offers.length} extensions${already ? ' (already added)' : ''}`
  );
  console.error(BUILD_NOTE);
  return { ...row, extensions: offers.length, already };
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

const noMarket = (name: string): CliError =>
  new CliError('not_installed', `no market ${name} on this machine`);

// Forgets the market and its clone, both under the clone lock; installed extensions keep running.
export const runMarketRemove = async (opts: MarketRemoveOptions) => {
  const named = marketsToWrite().find((m) => m.name === opts.name);
  if (!named) throw noMarket(opts.name);
  const gone = await withCloneLock(named.repo, () =>
    withMarkets((markets) => {
      const found = markets.find((m) => m.name === opts.name && sameRepo(m.repo, named.repo));
      if (!found) throw noMarket(opts.name);
      writeMarkets(markets.filter((m) => m !== found));
      dropClone(found.repo);
      return found;
    })
  );
  console.log(`removed market ${gone.name} (${gone.repo}); its installed extensions stay`);
  return { name: gone.name, repo: gone.repo };
};
