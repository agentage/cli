import { CliError } from '../json-output.js';
import { commitOf, CURRENT, syncRepo } from './repo-cache.js';
import { offersAt, type RepoOffer } from './repo-entries.js';
import { type Git } from './repo-git.js';
import { MARKET_NAME, SITE_MARKET } from './repo-manifest.js';
import { type RepoMarket } from './repo-markets-file.js';

export interface RepoDeps {
  git: Git;
  markets: () => RepoMarket[];
}

export interface Qualified {
  market: string;
  name: string;
}

// `acme/hello`: the market, then the rest (`hello`, `hello@1.0.0`); anything else is not one.
export const qualifiedOf = (name: string): Qualified | null => {
  const at = name.indexOf('/');
  const market = name.slice(0, at);
  return at > 0 && MARKET_NAME.test(market) ? { market, name: name.slice(at + 1) } : null;
};

// Each entry of a market at its newest ref, fetched now.
export const marketOffers = async (deps: RepoDeps, market: RepoMarket): Promise<RepoOffer[]> => {
  const { commit } = await syncRepo(deps.git, market.repo);
  return offersAt(deps.git, { name: market.name, repo: market.repo, commit });
};

// A market that cannot be fetched now answers from its last fetch, so it blocks no other install.
const lastOffers = async (deps: RepoDeps, market: RepoMarket): Promise<RepoOffer[]> => {
  const commit = await commitOf(deps.git, market.repo, CURRENT);
  if (!commit) return [];
  return offersAt(deps.git, { name: market.name, repo: market.repo, commit }).catch(() => []);
};

const installable = (offer: RepoOffer): string => {
  if (offer.problem || !offer.version)
    throw new CliError(
      'invalid_argument',
      `${offer.market}/${offer.id}: invalid entry (${offer.problem ?? 'no version'}); nothing installed`
    );
  return offer.version;
};

const noMarket = (name: string): CliError =>
  new CliError(
    'invalid_argument',
    `no market ${name} on this machine: agentage extension market add <owner/repo>`
  );

// The exact version to send for `<market>/<id>` (the site market's name is never a repo).
export const resolveQualified = async (deps: RepoDeps, market: string, id: string) => {
  if (market === SITE_MARKET) return null;
  const found = deps.markets().find((m) => m.name === market);
  if (!found) throw noMarket(market);
  const offer = (await marketOffers(deps, found)).find((o) => o.id === id);
  if (!offer) throw new CliError('invalid_argument', `the market ${market} has no ${id}`);
  return installable(offer);
};

// A bare id the site market does not know: the one repo market that lists it, else none.
export const resolveBare = async (
  deps: RepoDeps,
  id: string,
  siteKnows: () => Promise<boolean>
) => {
  const markets = deps.markets();
  if (markets.length === 0 || (await siteKnows())) return null;
  const offers = await Promise.all(
    markets.map((m) => marketOffers(deps, m).catch(() => lastOffers(deps, m)))
  );
  const hits = offers.flat().filter((o) => o.id === id);
  if (hits.length > 1) {
    const named = hits.map((o) => `${o.market}/${id}`).join(', ');
    throw new CliError('invalid_argument', `${id} is in more than one market: install ${named}`);
  }
  return hits[0] ? installable(hits[0]) : null;
};
