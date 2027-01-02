import type { ExtensionPackage } from '@agentage/extension/tool';
import type { Exec } from './release-guard.js';
import { fail, step } from './release-steps.js';

// The kit refuses unknown keys under `agentage`: the opt-in is a top-level package.json key.
export const OPT_IN = 'agentagePublishFromPrivateRepo';

export const amber = (line: string): void => console.log(`AMBER ${line}`);

export const optedIn = (pkg: ExtensionPackage): boolean => {
  const config = pkg['publishConfig'] as { access?: unknown } | undefined;
  return config?.access === 'public' && pkg[OPT_IN] === true;
};

const howTo = `set publishConfig.access to "public" and ${OPT_IN} to true to publish it`;

export type NpmSource = { refusal?: string; privateRepo: boolean };

// Only a repo GitHub names public, or an opt-in, goes to npm; no clear answer stops the release.
export const npmSource = async (
  run: Exec,
  repo: string,
  pkg: ExtensionPackage
): Promise<NpmSource> => {
  const read = await run('gh', ['api', `repos/${repo}`, '--jq', '.private']);
  const answer = read.out.trim();
  if (read.ok && answer === 'false') return { privateRepo: false };
  if (!read.ok || answer !== 'true')
    fail(`npm: cannot read whether ${repo} is private (${read.err || answer || 'no answer'})`);
  if (!optedIn(pkg))
    return { refusal: `${repo} is a private repo: npm skipped; ${howTo}`, privateRepo: true };
  step(`npm: ${repo} is private, ${pkg.name} opts in to public npm`);
  return { privateRepo: true };
};
