import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ensureConfigDir, getConfigDir } from '../fs/config.js';
import { withFileLock } from '../fs/file-lock.js';
import { isRecord, readJson, writeJsonAtomic } from '../fs/json-file.js';
import { CliError } from '../json-output.js';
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

// Every row for a rewrite: a row the reader would drop is someone's edit, never written away.
export const marketsToWrite = (): RepoMarket[] => {
  if (!existsSync(marketsPath())) return [];
  const rows = readJson(marketsPath(), isRecord)?.['markets'];
  if (Array.isArray(rows) && rows.every(isMarket)) return rows;
  throw new CliError(
    'market_failed',
    `${marketsPath()} holds rows this cli cannot read; fix or remove them (nothing changed)`
  );
};

export const writeMarkets = (markets: RepoMarket[]): void => {
  ensureConfigDir();
  writeJsonAtomic(marketsPath(), { version: 1, markets });
};

// A read-modify-write of markets.json: under its lock, from the file as it is now.
export const withMarkets = <T>(fn: (markets: RepoMarket[]) => T): Promise<T> => {
  ensureConfigDir();
  return withFileLock(marketsPath(), () => fn(marketsToWrite()));
};

export const marketNamed = (name: string): RepoMarket | null =>
  readMarkets().find((m) => m.name === name) ?? null;
