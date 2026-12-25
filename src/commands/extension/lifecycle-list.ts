import { existsSync } from 'node:fs';
import { type HostRow } from '../../lib/daemon/daemon-contract.js';
import { CliError, messageOf, WithMeta } from '../../lib/json-output.js';
import { type Market, type MarketListing } from '../../lib/net/market.js';
import { fromNpmLine, noSiteMarket } from '../../lib/net/market-error.js';
import { siteFqdn } from '../../lib/net/origins.js';
import { type RepoDeps } from '../../lib/market/repo-resolve.js';
import { printAll, repoRows } from './available.js';
import { pruneUnused, type LifecycleDeps } from './lifecycle.js';
import { repoMoves, repoOf, shortVersion, withMarket, type Move } from './lifecycle-repo.js';
import { table } from './table.js';

export { table } from './table.js';

export interface ListOptions {
  available?: boolean;
  json?: boolean;
}

export interface ExtensionUpdateOptions {
  id?: string;
  check?: boolean;
  json?: boolean;
}

export interface ListDeps extends LifecycleDeps {
  available: () => Promise<MarketListing>;
  market: () => Market;
  // A site with no market: the newest version on npm, by the 0.51 names.
  npmNewest: (id: string) => Promise<string>;
  // This machine's repo markets, fetched for --available and update.
  repo?: RepoDeps;
}

// The daemon's rows as they are; a folder entry says `folder` and keeps its path.
const shown = (row: HostRow): HostRow =>
  row.source === 'market' ? row : { ...row, source: 'folder', path: row.source };

const printRows = (rows: HostRow[]): void => {
  const cells = rows.map((r) => [
    r.id,
    r.version,
    String(r['market'] ?? r.source),
    r.state,
    r.error ?? '',
  ]);
  const lines = table([['ID', 'VERSION', 'SOURCE', 'STATE', ''], ...cells]);
  for (const line of rows.length > 0 ? lines : ['no extensions']) console.log(line);
};

// A silent market is one stderr line and an empty list (exit 0), never a failed command.
const available = async (deps: ListDeps): Promise<WithMeta> => {
  if (deps.repo && deps.repo.markets().length > 0)
    return printAll(await deps.available(), await repoRows(deps.repo));
  const { offered, skipped, down } = await deps.available();
  if (down) {
    console.error(down.message);
    return new WithMeta([], { skipped, down: { code: down.code, message: down.message } });
  }
  const lines = table([['ID', 'VERSION'], ...offered.map((o) => [o.id, o.version])]);
  for (const line of offered.length > 0 ? lines : ['the market lists nothing']) console.log(line);
  if (skipped.length > 0)
    console.error(`skipped ${skipped.map((s) => `${s.id} (${s.reason})`).join(', ')}`);
  return new WithMeta(offered, { skipped });
};

// A failed folder row whose folder is gone (a deleted worktree) can only be removed.
const goneHints = (rows: HostRow[]): void => {
  for (const r of rows)
    if (r.state === 'failed' && typeof r['path'] === 'string' && !existsSync(r['path']))
      console.error(
        `${r.id}: its folder is gone; remove the row: agentage extension remove ${r.id}`
      );
};

export const runList = async (opts: ListOptions, deps: ListDeps) => {
  if (opts.available) return available(deps);
  const rows = (await (await deps.host()).list()).map(shown).map(withMarket);
  printRows(rows);
  goneHints(rows);
  return rows;
};

// The market's newest. A market that answers without the id keeps the installed version (one
// line); only a site with no market asks npm, by the name the row was installed under.
const newestOf = async (row: HostRow, market: Market, deps: ListDeps): Promise<string | null> => {
  const to = (await market.latest(row.id))?.version;
  const down = market.down();
  if (to || (down && !noSiteMarket(down))) return to ?? null;
  if (down) return deps.npmNewest(row.id);
  console.error(`${row.id}: not in the market any more; ${row.version} stays`);
  return null;
};

// An id npm cannot resolve is named and skipped: the other ids still update.
const movesOf = async (rows: HostRow[], deps: ListDeps) => {
  const market = deps.market();
  const moves: Move[] = [];
  const failed: string[] = [];
  for (const row of rows) {
    const to = await newestOf(row, market, deps).catch((err: unknown) => {
      failed.push(`${row.id}: ${messageOf(err)}`);
      return null;
    });
    if (to && to !== row.version) moves.push({ id: row.id, from: row.version, to });
  }
  const down = market.down();
  if (down && !noSiteMarket(down)) throw down;
  if (down && rows.length > 0) console.error(fromNpmLine(siteFqdn(), 'newest versions'));
  return { moves, failed };
};

interface Moves {
  moves: Move[];
  failed: string[];
  outage?: CliError;
}

const siteMoves = (rows: HostRow[], deps: ListDeps): Promise<Moves> =>
  movesOf(rows, deps).catch((err: unknown) => ({
    moves: [],
    failed: [messageOf(err)],
    ...(err instanceof CliError && { outage: err }),
  }));

// With repo rows, a site outage is one failed line at the end and the repo markets still update.
const allMoves = async (rows: HostRow[], deps: ListDeps): Promise<Moves> => {
  const repo = deps.repo ? rows.filter((r) => repoOf(r) !== null) : [];
  const siteRows = rows.filter((r) => !repo.includes(r));
  if (repo.length === 0 || !deps.repo) return movesOf(siteRows, deps);
  const site = await siteMoves(siteRows, deps);
  const more = await repoMoves(repo, deps.repo);
  const failed = [...site.failed, ...more.failed];
  const outage = more.failed.length === 0 ? site.outage : undefined;
  return { moves: [...site.moves, ...more.moves], failed, outage };
};

const marketRows = async (opts: ExtensionUpdateOptions, rows: HostRow[]): Promise<HostRow[]> => {
  const chosen = rows.filter((r) => r.source === 'market' && (!opts.id || r.id === opts.id));
  if (opts.id && chosen.length === 0)
    throw new CliError('not_installed', `${opts.id} is not installed from the market`);
  return chosen;
};

// The market's newest version for each extension it installed (or one); --check changes nothing.
// On a site with no market, an id npm cannot resolve fails the run at the end (exit 1).
export const runUpdate = async (opts: ExtensionUpdateOptions, deps: ListDeps) => {
  const host = await deps.host();
  const { moves, failed, outage } = await allMoves(await marketRows(opts, await host.list()), deps);
  for (const { id, from, to } of moves) {
    if (!opts.check) await host.change(id, { version: to }).then(() => pruneUnused(id));
    const line = `${id} ${shortVersion(from)} to ${shortVersion(to)}`;
    console.log(`${line}${opts.check ? ' (available)' : ''}`);
  }
  if (moves.length === 0 && failed.length === 0)
    console.log('every extension is at its newest version');
  if (outage) throw outage;
  if (failed.length > 0)
    throw new CliError('extension_failed', `no newest version found:\n  ${failed.join('\n  ')}`);
  return moves.map((move) => ({ ...move, updated: !opts.check }));
};
