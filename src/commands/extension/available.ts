import { type CliError, messageOf, WithMeta } from '../../lib/json-output.js';
import { type RepoOffer } from '../../lib/market/repo-entries.js';
import { SITE_MARKET } from '../../lib/market/repo-manifest.js';
import { marketOffers, type RepoDeps } from '../../lib/market/repo-resolve.js';
import { parseRepoVersion } from '../../lib/market/repo-version.js';
import { type MarketListing } from '../../lib/net/market.js';
import { table } from './table.js';

export interface Skipped {
  id: string;
  reason: string;
}

export interface AvailableRow {
  id: string;
  version: string | null;
  market: string;
  commit?: string;
  description?: string;
  invalid?: string;
}

const rowOf = (offer: RepoOffer): AvailableRow => {
  const parsed = offer.version ? parseRepoVersion(offer.version) : null;
  return {
    id: offer.id,
    version: parsed?.version ?? null,
    market: offer.market,
    ...(parsed && { commit: parsed.commit }),
    ...(offer.description !== undefined && { description: offer.description }),
    ...(offer.problem !== undefined && { invalid: offer.problem }),
  };
};

// Every repo market at its newest ref; one that fails is skipped, named by the market.
export const repoRows = async (deps: RepoDeps) => {
  const rows: AvailableRow[] = [];
  const skipped: Skipped[] = [];
  for (const market of deps.markets())
    await marketOffers(deps, market).then(
      (offers) => rows.push(...offers.map(rowOf)),
      (err: unknown) => skipped.push({ id: `market ${market.name}`, reason: messageOf(err) })
    );
  return { rows, skipped };
};

const noteOf = (row: AvailableRow): string =>
  row.invalid ? `invalid: ${row.invalid}` : (row.description ?? '');

// The site market's rows and the repo markets' rows in one table (exit 0 when some are silent).
export const printAll = (site: MarketListing, repo: Awaited<ReturnType<typeof repoRows>>) => {
  const down: CliError | null = site.down;
  if (down) console.error(down.message);
  const offered = down ? [] : site.offered.map((o) => ({ ...o, market: SITE_MARKET }));
  const rows: AvailableRow[] = [...offered, ...repo.rows];
  const cells = rows.map((r) => [r.id, r.version ?? '-', r.market, noteOf(r)]);
  const lines = table([['ID', 'VERSION', 'MARKET', ''], ...cells]);
  for (const line of rows.length > 0 ? lines : ['the markets list nothing']) console.log(line);
  const skipped = [...site.skipped, ...repo.skipped];
  if (skipped.length > 0)
    console.error(`skipped ${skipped.map((s) => `${s.id} (${s.reason})`).join(', ')}`);
  const meta = { skipped, ...(down && { down: { code: down.code, message: down.message } }) };
  return new WithMeta(rows, meta);
};
