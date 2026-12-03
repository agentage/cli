/**
 * Reads of a machine with repo markets, shared by the market-repo specs: the JSON a command
 * printed, the rows of `installation.json` and `markets.json`, and the installed trees.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { type Machine, type Run } from './cli.js';

export interface Failure {
  code: string;
  message: string;
}

// The `data` of a `--json` run that succeeded.
export const dataOf = <T = Record<string, unknown>>(run: Run): T =>
  (JSON.parse(run.stdout) as { data: T }).data;

// The `error` of a `--json` run that failed.
export const errorOf = (run: Run): Failure => (JSON.parse(run.stdout) as { error: Failure }).error;

export const rowsOf = (cli: Machine): { id: string; version: string }[] =>
  cli.exists('installation.json')
    ? (cli.json('installation.json')['extensions'] as { id: string; version: string }[])
    : [];

export const marketsOf = (cli: Machine): { name: string; repo: string }[] =>
  cli.exists('markets.json')
    ? (cli.json('markets.json')['markets'] as { name: string; repo: string }[])
    : [];

// The installed trees, `<id>@<version>`.
export const treesOf = (cli: Machine): string[] =>
  cli.list('extensions/packages/trees').filter((name) => !name.startsWith('.'));

// Every file under a folder, for a search of what must never be written.
export const filesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });

export const textOf = (path: string): string => readFileSync(path, 'latin1');

const b64 = (text: string): string => Buffer.from(text).toString('base64');

// The token as text and in each form a Basic or extraheader value carries it.
export const tokenForms = (token: string, user = 'x-access-token'): string[] => [
  token,
  b64(`${user}:${token}`),
  b64(`x-access-token:${token}`),
  b64(token),
];

// The files that hold the token in any of its forms.
export const leakedIn = (files: string[], token: string, user?: string): string[] =>
  files.filter((f) => tokenForms(token, user).some((form) => textOf(f).includes(form)));
