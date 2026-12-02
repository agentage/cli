import { type ValuesDone, type ValuesPatch } from '../../lib/daemon/values.types.js';
import { CliError } from '../../lib/json-output.js';
import { secretValue } from '../extension/configure.js';
import {
  type ConfigDeps,
  kindsOf,
  type KeyKind,
  LIST_HINT,
  ownerOf,
  secretRefused,
} from './config-keys.js';

export interface ConfigSetOptions {
  pairs: string[];
  json?: boolean;
}

export interface ConfigUnsetOptions {
  keys: string[];
  json?: boolean;
}

type Kinds = Map<string, KeyKind>;

const HISTORY = 'a value on the command line stays in the shell history';

const bareKey = (key: string, kinds: Kinds): string => {
  if (kinds.get(key) === 'secret') return key;
  throw new CliError(
    'invalid_argument',
    `${key}: expected ${key}=<value>; only a declared secret reads its value from stdin or a prompt`
  );
};

// `<owner>.<key>=<value>` pairs are settings; one bare key of a declared secret is read, never typed.
const split = (pairs: string[], kinds: Kinds) => {
  const settings: Record<string, string> = {};
  const bare: string[] = [];
  for (const pair of pairs) {
    const at = pair.indexOf('=');
    const key = at < 0 ? pair : pair.slice(0, at);
    ownerOf(key);
    if (at < 0) bare.push(bareKey(key, kinds));
    else if (kinds.get(key) === 'secret')
      throw secretRefused(
        key,
        `${HISTORY}; run agentage config set ${key} and type it, or pipe it`
      );
    else settings[key] = pair.slice(at + 1);
  }
  return { settings, bare };
};

const secretsOf = async (bare: string[], deps: ConfigDeps): Promise<Record<string, string>> => {
  if (bare.length > 1)
    throw new CliError('invalid_argument', `one secret at a time: ${bare.join(', ')}`);
  const [key] = bare;
  if (key === undefined) return {};
  const value = await secretValue(key, deps.input);
  if (!value)
    throw new CliError('invalid_argument', `${key}: empty value; agentage config unset ${key}`);
  return { [key]: value };
};

// The keys and each restarted extension; a restart that failed exits 1 with its reason.
const report = (verb: string, done: ValuesDone): ValuesDone => {
  console.log(`${verb}: ${done.changed.join(', ')}`);
  for (const r of done.restarted)
    console.log(['restarted:', r.id, r.version, r.state].filter(Boolean).join(' '));
  const failed = done.restarted.filter((r) => r.state === 'failed');
  if (failed.length)
    throw new CliError(
      'extension_failed',
      failed.map((r) => `${r.id} failed: ${r.error ?? 'no reason given'}`).join('; '),
      { changed: done.changed }
    );
  return done;
};

const patched = async (
  deps: ConfigDeps,
  verb: string,
  build: (kinds: Kinds) => Promise<ValuesPatch>
) => {
  const host = await deps.host();
  const patch = await build(kindsOf(await host.values()));
  return report(verb, await host.patchValues(patch));
};

export const runConfigSet = (opts: ConfigSetOptions, deps: ConfigDeps) =>
  patched(deps, 'set', async (kinds) => {
    const { settings, bare } = split(opts.pairs, kinds);
    const secrets = await secretsOf(bare, deps);
    return { ...(Object.keys(settings).length && { settings }), ...(bare.length && { secrets }) };
  });

const unsetKind = (key: string, kinds: Kinds): KeyKind => {
  ownerOf(key);
  const kind = kinds.get(key);
  if (!kind)
    throw new CliError(
      'invalid_argument',
      `${key}: not declared by an installed extension; ${LIST_HINT}`
    );
  return kind;
};

export const runConfigUnset = (opts: ConfigUnsetOptions, deps: ConfigDeps) =>
  patched(deps, 'unset', async (kinds) => {
    const patch: Required<ValuesPatch> = { settings: {}, secrets: {} };
    for (const key of opts.keys) patch[`${unsetKind(key, kinds)}s`][key] = null;
    return patch;
  });
