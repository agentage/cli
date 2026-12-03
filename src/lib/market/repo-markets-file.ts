import { join } from 'node:path';
import { ensureConfigDir, getConfigDir } from '../fs/config.js';
import { isRecord, readJson, writeJsonAtomic } from '../fs/json-file.js';
import { MARKET_NAME } from './repo-manifest.js';

// One repo market of this machine: no token, no account call.
export interface RepoMarket {
  name: string;
  repo: string;
  added: string;
}

export const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_][A-Za-z0-9._-]*$/;

export const marketsPath = (): string => join(getConfigDir(), 'markets.json');

const isMarket = (value: unknown): value is RepoMarket =>
  isRecord(value) &&
  typeof value['name'] === 'string' &&
  MARKET_NAME.test(value['name']) &&
  typeof value['repo'] === 'string' &&
  REPO.test(value['repo']) &&
  typeof value['added'] === 'string';

// The valid rows of markets.json; a missing or broken file has none.
export const readMarkets = (): RepoMarket[] => {
  const doc = readJson(marketsPath(), isRecord);
  return Array.isArray(doc?.['markets']) ? doc['markets'].filter(isMarket) : [];
};

export const writeMarkets = (markets: RepoMarket[]): void => {
  ensureConfigDir();
  writeJsonAtomic(marketsPath(), { version: 1, markets });
};

export const marketNamed = (name: string): RepoMarket | null =>
  readMarkets().find((m) => m.name === name) ?? null;
