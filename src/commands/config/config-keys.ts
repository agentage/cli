import { type HostClient } from '../../lib/daemon/host-client.js';
import { type ValueRow } from '../../lib/daemon/values.types.js';
import { CliError } from '../../lib/json-output.js';
import { type SecretInput } from '../extension/configure.js';

export interface ConfigDeps {
  host: () => Promise<HostClient>;
  input: SecretInput;
}

export type KeyKind = 'setting' | 'secret';

// An extension id has no dot, so the first dot ends the owner (D125.2).
export const ownerOf = (qualified: string): string => {
  const dot = qualified.indexOf('.');
  if (dot <= 0 || dot === qualified.length - 1)
    throw new CliError(
      'invalid_argument',
      `${qualified}: expected <owner>.<key>, the owner an extension id or shared`
    );
  return qualified.slice(0, dot);
};

// Every key the daemon knows, by qualified key: only the list tells a secret from a setting.
export const kindsOf = (rows: ValueRow[]): Map<string, KeyKind> =>
  new Map<string, KeyKind>([
    ...rows.flatMap((row) => row.settings.map((s) => [s.key, 'setting'] as const)),
    ...rows.flatMap((row) => row.secrets.map((s) => [s.key, 'secret'] as const)),
  ]);

export const LIST_HINT = 'agentage config list shows the keys';

export const secretRefused = (key: string, why: string): CliError =>
  new CliError('secret_refused', `${key} is a secret: ${why}`);
