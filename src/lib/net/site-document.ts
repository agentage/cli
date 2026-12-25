import type { SITE_DISCOVERY_PATH, SiteDiscovery } from '@agentage/extension/contracts';
import { isRecord } from '../fs/json-file.js';

// Types only: the kit is never loaded at startup. A path the kit changes fails the type-check.
const PATH: typeof SITE_DISCOVERY_PATH = '/.well-known/agentage.json';

export const siteDocumentUrl = (site: string): string => `${site}${PATH}`;

// The keys of the kit with unchecked values: each reader checks only the origin it uses, so a bad
// `markets` never stops a sign-in, nor a bad `platform` an install.
export type SiteDocument = { readonly [K in keyof SiteDiscovery]: unknown };

export const siteDocumentOf = (body: unknown): SiteDocument | null =>
  isRecord(body) ? body : null;
