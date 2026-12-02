import { vi } from 'vitest';
import { type ValueRow } from '../lib/daemon/values.types.js';
import { type SecretInput } from '../commands/extension/configure.js';
import { fakeHost } from './host.js';

export const ROWS: ValueRow[] = [
  {
    owner: 'keeper',
    settings: [
      { key: 'keeper.color', type: 'string', value: 'blue', source: 'default', share: 'read' },
      { key: 'keeper.limit', type: 'integer', value: 5, source: 'set' },
    ],
    secrets: [{ key: 'keeper.token', set: true, share: 'read' }],
  },
  {
    owner: 'shared',
    settings: [
      {
        key: 'shared.userNickName',
        type: 'string',
        value: 'ann',
        source: 'set',
        declaredBy: ['keeper', 'reader'],
      },
    ],
    secrets: [{ key: 'shared.apiKey', set: false, declaredBy: ['keeper'] }],
  },
];

export const input = (over: Partial<SecretInput> = {}): SecretInput => ({
  isTTY: false,
  readStdin: vi.fn(async () => 's3cret\n'),
  prompt: vi.fn(async () => 'typed'),
  ...over,
});

export const setup = (rows: ValueRow[] = ROWS) => {
  const { host, deps } = fakeHost();
  vi.mocked(host.values).mockImplementation(async (owner) =>
    owner ? rows.filter((r) => r.owner === owner) : rows
  );
  return { host, deps: (over: Partial<SecretInput> = {}) => ({ ...deps, input: input(over) }) };
};
