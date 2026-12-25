import { installVersion } from '../../core/loader/installed.js';
import { newestFirst } from '../../core/semver-range.js';
import { type HostRow } from '../../lib/daemon/daemon-contract.js';
import { messageOf } from '../../lib/json-output.js';
import { type RepoOffer } from '../../lib/market/repo-entries.js';
import { marketOffers, type RepoDeps } from '../../lib/market/repo-resolve.js';
import { parseRepoVersion, type RepoVersion } from '../../lib/market/repo-version.js';

export interface Move {
  id: string;
  from: string;
  to: string;
}

export interface Moves {
  moves: Move[];
  failed: string[];
}

// A repo-market row: its installation.json version names the market and the commit.
export const repoOf = (row: HostRow): RepoVersion | null =>
  row.source === 'market' ? parseRepoVersion(installVersion(row.id) ?? '') : null;

// The row with its market and commit; the daemon's own fields stay as they are.
export const withMarket = (row: HostRow): HostRow => {
  const repo = repoOf(row);
  return repo ? { ...row, market: repo.market, commit: repo.commit } : row;
};

// `1.0.0+acme.<commit>` as a person reads it.
export const shortVersion = (version: string): string => {
  const repo = parseRepoVersion(version);
  return repo ? `${repo.version} (${repo.market} ${repo.commit.slice(0, 7)})` : version;
};

type Offers = (name: string) => Promise<RepoOffer[]> | null;

// Each market fetched once per run; null for a market no longer on this machine.
const offersOnce = (deps: RepoDeps): Offers => {
  const seen = new Map<string, Promise<RepoOffer[]>>();
  return (name) => {
    const market = deps.markets().find((m) => m.name === name);
    if (!market) return null;
    const got = seen.get(name) ?? marketOffers(deps, market);
    seen.set(name, got);
    return got;
  };
};

const plain = (version: string): string => parseRepoVersion(version)?.version ?? version;

// Forward only: a newer version, or the same version at another commit; never back to an older one.
const choose = (offer: RepoOffer, from: string, into: Moves): void => {
  const to = offer.version;
  if (offer.problem || !to) into.failed.push(`${offer.id}: ${offer.problem}`);
  else if (newestFirst(plain(from), plain(to)) < 0)
    console.error(
      `${offer.id}: the newest ref of ${offer.market} is ${plain(to)}, older than the installed ${plain(from)}; it stays`
    );
  else if (to !== from) into.moves.push({ id: offer.id, from, to });
};

const moveOf = async (row: HostRow, offers: Offers, into: Moves): Promise<void> => {
  const repo = repoOf(row);
  const from = installVersion(row.id) ?? row.version;
  const listed = repo && offers(repo.market);
  if (!repo || !listed) {
    console.error(`${row.id}: the market ${repo?.market} is gone; ${shortVersion(from)} stays`);
    return;
  }
  const offer = (await listed).find((o) => o.id === row.id);
  if (!offer) console.error(`${row.id}: not in the market ${repo.market} any more; it stays`);
  else choose(offer, from, into);
};

// The newest ref of each row's market; a market that fails names the row, the others go on.
export const repoMoves = async (rows: HostRow[], deps: RepoDeps): Promise<Moves> => {
  const into: Moves = { moves: [], failed: [] };
  const offers = offersOnce(deps);
  for (const row of rows)
    await moveOf(row, offers, into).catch((err: unknown) => {
      into.failed.push(`${row.id}: ${messageOf(err)}`);
    });
  return into;
};
