import { installVersion } from '../../core/loader/installed.js';
import { CliError } from '../../lib/json-output.js';
import { SITE_MARKET } from '../../lib/market/repo-manifest.js';
import {
  qualifiedOf,
  resolveBare,
  resolveQualified,
  type RepoDeps,
} from '../../lib/market/repo-resolve.js';
import { specOf } from './install-spec.js';
import { type IdBody } from './install-once.js';

export interface RepoInstallDeps {
  repo: RepoDeps;
  // True when the site market lists the id; a market outage throws its reason.
  siteKnows: (id: string) => Promise<boolean>;
}

// No repo market configured: a qualified name finds none.
const none: RepoDeps = {
  git: async () => ({ code: 1, stdout: '', stderr: '' }),
  markets: () => [],
};

const pinned = (name: string, version: string): CliError =>
  new CliError(
    'invalid_argument',
    `${name}: a repo market installs its newest ref, so drop @${version}`
  );

// `acme/hello` is that market's; a bare id the site market lacks may come from one repo market.
export const installSpec = async (name: string, deps?: RepoInstallDeps): Promise<IdBody> => {
  const qualified = qualifiedOf(name);
  const spec = specOf(qualified?.name ?? name);
  if (qualified && qualified.market !== SITE_MARKET) {
    if (spec.version) throw pinned(name, spec.version);
    const version = await resolveQualified(deps?.repo ?? none, qualified.market, spec.id);
    return version ? { id: spec.id, version } : spec;
  }
  if (qualified || spec.version || !deps) return spec;
  // An installed id answers from installation.json: no network, as with no repo market.
  if (installVersion(spec.id) !== null) return spec;
  const version = await resolveBare(deps.repo, spec.id, () => deps.siteKnows(spec.id));
  return version ? { id: spec.id, version } : spec;
};
