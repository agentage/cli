import { kitIdProblem } from '../../core/kit-id.js';
import { isRecord } from '../fs/json-file.js';
import { CliError } from '../json-output.js';
import { oneLine } from './repo-text.js';

export const MANIFEST_FILE = 'agentage-market.json';
export const MARKET_NAME = /^[a-z][a-z0-9-]*$/;
// The site's own market: no repo may take its name.
export const SITE_MARKET = 'agentage';

export interface MarketEntry {
  id: string;
  path: string;
  description?: string;
}

export interface MarketManifest {
  name: string;
  extensions: MarketEntry[];
}

const invalid = (field: string, why: string): CliError =>
  new CliError('invalid_manifest', `${MANIFEST_FILE}: ${field ? `${field} ` : ''}${why}`);

// `.` or a relative folder that never leaves the repo; git refuses a symlink in the way.
export const pathProblem = (path: string): string | null => {
  if (path === '.') return null;
  if (oneLine(path, Infinity) !== path) return 'has a control character';
  if (/^([/\\]|[A-Za-z]:)/.test(path)) return 'is an absolute path';
  const parts = path.replace(/\/$/, '').split(/[/\\]/);
  if (parts.includes('..')) return 'leaves the repo';
  if (parts.some((part) => part === '' || part === '.')) return 'is not a plain folder path';
  return null;
};

const nameOf = (doc: Record<string, unknown>): string => {
  const name = doc['name'];
  if (typeof name !== 'string' || !MARKET_NAME.test(name))
    throw invalid('name', 'must match ^[a-z][a-z0-9-]*$');
  if (name === SITE_MARKET) throw invalid('name', `${SITE_MARKET} is reserved for the site market`);
  return name;
};

const entryOf = (raw: unknown, at: number): MarketEntry => {
  const field = `extensions[${at}]`;
  if (!isRecord(raw)) throw invalid(field, 'is not an object');
  const { id, path, description } = raw;
  if (typeof id !== 'string' || !MARKET_NAME.test(id) || kitIdProblem(id))
    throw invalid(`${field}.id`, 'is not an extension id');
  if (typeof path !== 'string') throw invalid(`${field}.path`, 'is missing');
  const problem = pathProblem(path);
  if (problem) throw invalid(`${field}.path`, problem);
  if (description !== undefined && typeof description !== 'string')
    throw invalid(`${field}.description`, 'is not text');
  const text = description === undefined ? {} : { description: oneLine(description) };
  return { id, path: path.replace(/\/$/, ''), ...text };
};

const entriesOf = (raw: unknown): MarketEntry[] => {
  if (!Array.isArray(raw)) throw invalid('extensions', 'is not a list');
  const entries = raw.map(entryOf);
  const twice = entries.find((e, at) => entries.findIndex((o) => o.id === e.id) !== at);
  if (twice) throw invalid('extensions', `lists ${twice.id} twice`);
  return entries;
};

// The manifest at the repo root; a bad one is refused naming the field.
export const parseManifest = (text: string): MarketManifest => {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw invalid('', 'is not JSON');
  }
  if (!isRecord(doc)) throw invalid('', 'is not an object');
  if (doc['version'] !== 1) throw invalid('version', 'must be 1');
  return { name: nameOf(doc), extensions: entriesOf(doc['extensions']) };
};
