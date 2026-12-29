import { CliError } from '../json-output.js';
import { discoverTarget } from '../net/discovery.js';
import { siteFqdn } from '../net/origins.js';
import { AuthRequiredError } from './auth-errors.js';
import { resolveAuth } from './credentials.js';
import { detectEnvMismatch } from './env-match.js';
import { cachedToken, requestExtensionToken, type Access } from './extension-token.js';

// Where an extension runs, and the short token for it.
export interface ExtensionAccess {
  host: string;
  scope: string;
  token: () => Promise<string>;
}

// The host is the platform that the discovery document of the site names, always on that site.
export const extensionAccess = async (
  extension: string,
  access: Access
): Promise<ExtensionAccess> => {
  const auth = resolveAuth();
  if (!auth) throw new AuthRequiredError('not signed in - run: agentage setup');
  const fqdn = siteFqdn();
  const { links, platform } = await discoverTarget(fqdn);
  if (detectEnvMismatch(auth, fqdn, links.auth))
    throw new AuthRequiredError(`signed in to ${auth.siteFqdn}, not to ${fqdn}`);
  if (!platform)
    throw new CliError('no_discovery', `the discovery document of ${fqdn} gave no platform`);
  const token = cachedToken(() => requestExtensionToken(auth, links, extension, access));
  return { host: platform.url, scope: `${extension}:${access}`, token };
};
