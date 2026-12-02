import { describe, expect, vi } from 'vitest';
import { type ValueRow } from '../../lib/daemon/values.types.js';
import { DaemonError, runJson } from '../../lib/json-output.js';
import { output, test } from '../../test/config-dir.js';
import { fakeHost } from '../../test/host.js';
import { type SecretInput } from '../extension/configure.js';
import { runConfigGet } from './config-get.js';
import { runConfigList } from './config-list.js';
import { runConfigSet, runConfigUnset } from './config-set.js';

const ROWS: ValueRow[] = [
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

const input = (over: Partial<SecretInput> = {}): SecretInput => ({
  isTTY: false,
  readStdin: vi.fn(async () => 's3cret\n'),
  prompt: vi.fn(async () => 'typed'),
  ...over,
});

const setup = (rows: ValueRow[] = ROWS) => {
  const { host, deps } = fakeHost();
  vi.mocked(host.values).mockImplementation(async (owner) =>
    owner ? rows.filter((r) => r.owner === owner) : rows
  );
  return { host, deps: (over: Partial<SecretInput> = {}) => ({ ...deps, input: input(over) }) };
};

describe('config list', () => {
  test('one line per key: type, value, source, share; a secret shows *** or (not set)', async () => {
    const { host, deps } = setup();
    const run = await output(() => runConfigList({}, deps()));
    expect(run.lines).toEqual([
      'keeper.color         string   blue       default  share read',
      'keeper.limit         integer  5          set',
      'keeper.token         secret   ***        set      share read',
      'shared.userNickName  string   ann        set      declared by keeper, reader',
      'shared.apiKey        secret   (not set)           declared by keeper',
    ]);
    expect(host.values).toHaveBeenCalledWith(undefined);
  });

  test('an owner asks only for its row; nothing declared says so; a conflict is named', async () => {
    const conflict = 'setting shared.nick: a declares string, b declares integer';
    const rows: ValueRow[] = [
      { owner: 'a', settings: [], secrets: [] },
      {
        owner: 'shared',
        settings: [{ key: 'shared.nick', type: 'string', value: 'x', source: 'set', conflict }],
        secrets: [],
      },
    ];
    const { host, deps } = setup(rows);
    expect((await output(() => runConfigList({ owner: 'a' }, deps()))).lines).toEqual([
      'no settings',
    ]);
    expect(host.values).toHaveBeenCalledWith('a');
    const all = await output(() => runConfigList({}, deps()));
    expect(all.lines.at(-1)).toBe(`conflict: ${conflict}`);
  });

  test('--json gives the daemon rows (no secret value) or the one value, and no table', async () => {
    const { deps } = setup();
    const out: string[] = [];
    const run = await output(() =>
      runJson({ writeOut: (t) => void out.push(t) }, () => runConfigList({}, deps()))
    );
    expect(JSON.parse(out.join(''))).toEqual({ success: true, data: ROWS });
    expect(`${run.stdout}${run.stderr}`).toBe('');
    out.length = 0;
    const get = () => runConfigGet({ key: 'keeper.color' }, deps());
    expect(await output(() => runJson({ writeOut: (t) => void out.push(t) }, get))).toMatchObject({
      stdout: '',
      stderr: '',
    });
    expect(JSON.parse(out.join('')).data).toMatchObject({ value: 'blue', source: 'default' });
  });

  test('an unknown owner: the daemon 404 passes as it is', async () => {
    const { host, deps } = setup();
    vi.mocked(host.values).mockRejectedValue(new DaemonError('NOT_FOUND', 'x is not installed'));
    expect(await output(() => runConfigList({ owner: 'x' }, deps()))).toMatchObject({
      code: 'NOT_FOUND',
      error: 'x is not installed',
    });
  });
});

describe('config get', () => {
  test('prints one value: text as is, others as JSON; --json adds type and source', async () => {
    const { host, deps } = setup();
    expect((await output(() => runConfigGet({ key: 'keeper.color' }, deps()))).lines).toEqual([
      'blue',
    ]);
    expect(host.values).toHaveBeenCalledWith('keeper');
    expect((await output(() => runConfigGet({ key: 'keeper.limit' }, deps()))).lines).toEqual([
      '5',
    ]);
    const nick = await runConfigGet({ key: 'shared.userNickName' }, deps());
    expect(nick).toEqual({
      key: 'shared.userNickName',
      type: 'string',
      value: 'ann',
      source: 'set',
    });
  });

  test('a secret is refused by name and never printed', async () => {
    const { deps } = setup();
    const run = await output(() => runConfigGet({ key: 'keeper.token' }, deps()));
    expect(run).toMatchObject({ code: 'secret_refused', lines: [] });
    expect(run.error).toMatch(/^keeper.token is a secret: config get never prints one/);
  });

  test('an undeclared key, or one with no owner, is invalid_argument', async () => {
    const { deps } = setup();
    expect(await output(() => runConfigGet({ key: 'keeper.nope' }, deps()))).toMatchObject({
      code: 'invalid_argument',
      error: 'keeper.nope: keeper declares no such key; agentage config list shows the keys',
    });
    for (const key of ['nodot', '.x', 'x.'])
      expect((await output(() => runConfigGet({ key }, deps()))).code).toBe('invalid_argument');
  });
});

describe('config set', () => {
  test('settings as qualified text; the line names the keys and each restart', async () => {
    const { host, deps } = setup();
    vi.mocked(host.patchValues).mockResolvedValue({
      changed: ['shared.userNickName', 'keeper.limit'],
      restarted: [{ id: 'reader', version: '0.1.0', state: 'running' }],
    });
    const pairs = ['shared.userNickName=ann=b', 'keeper.limit=7'];
    const run = await output(() => runConfigSet({ pairs }, deps()));
    expect(host.patchValues).toHaveBeenCalledWith({
      settings: { 'shared.userNickName': 'ann=b', 'keeper.limit': '7' },
    });
    expect(run.lines).toEqual([
      'set: shared.userNickName, keeper.limit',
      'restarted: reader 0.1.0 running',
    ]);
  });

  test('a secret alone reads stdin; the value is never printed', async () => {
    const { host, deps } = setup();
    const run = await output(() => runConfigSet({ pairs: ['keeper.token'] }, deps()));
    expect(host.patchValues).toHaveBeenCalledWith({ secrets: { 'keeper.token': 's3cret' } });
    expect(`${run.stdout}${run.stderr}`).not.toContain('s3cret');
    expect(run.lines).toEqual(['set: keeper.token']);
  });

  test('on a terminal it asks with no echo; with --json it is refused, never asked', async () => {
    const { host, deps } = setup();
    const prompt = vi.fn(async () => 'typed');
    await output(() => runConfigSet({ pairs: ['shared.apiKey'] }, deps({ isTTY: true, prompt })));
    expect(prompt).toHaveBeenCalledWith('shared.apiKey: ');
    expect(host.patchValues).toHaveBeenCalledWith({ secrets: { 'shared.apiKey': 'typed' } });
    const out: string[] = [];
    const run = () => runConfigSet({ pairs: ['shared.apiKey'] }, deps({ isTTY: true, prompt }));
    await runJson({ writeOut: (t) => void out.push(t) }, run);
    expect(JSON.parse(out.join(''))).toMatchObject({ error: { code: 'confirmation_required' } });
    expect(prompt).toHaveBeenCalledOnce();
  });

  test('a secret as key=value is refused before anything is sent', async () => {
    const { host, deps } = setup();
    const run = await output(() => runConfigSet({ pairs: ['keeper.token=abc'] }, deps()));
    expect(run.code).toBe('secret_refused');
    expect(run.error).toMatch(/stays in the shell history/);
    expect(run.error).not.toContain('abc');
    expect(host.patchValues).not.toHaveBeenCalled();
  });

  test('a bare key that is no secret, two bare secrets, or an empty secret: usage', async () => {
    const { host, deps } = setup();
    const bare = await output(() => runConfigSet({ pairs: ['keeper.color'] }, deps()));
    expect(bare).toMatchObject({
      code: 'invalid_argument',
      error:
        'keeper.color: expected keeper.color=<value>; only a declared secret reads its value from stdin or a prompt',
    });
    const two = await output(() =>
      runConfigSet({ pairs: ['keeper.token', 'shared.apiKey'] }, deps())
    );
    expect(two.error).toBe('one secret at a time: keeper.token, shared.apiKey');
    const empty = await output(() =>
      runConfigSet({ pairs: ['keeper.token'] }, deps({ readStdin: async () => '\n' }))
    );
    expect(empty.error).toBe('keeper.token: empty value; agentage config unset keeper.token');
    expect((await output(() => runConfigSet({ pairs: ['nodot=1'] }, deps()))).code).toBe(
      'invalid_argument'
    );
    expect(host.patchValues).not.toHaveBeenCalled();
  });

  test("the daemon's refusal (a wrong type, an undeclared key) passes with its code", async () => {
    const { host, deps } = setup();
    const refused = new DaemonError(
      'INVALID_SETTING',
      'setting keeper.limit: "x" is not a valid integer'
    );
    vi.mocked(host.patchValues).mockRejectedValue(refused);
    expect(await output(() => runConfigSet({ pairs: ['keeper.limit=x'] }, deps()))).toMatchObject({
      code: 'INVALID_SETTING',
      error: refused.message,
    });
  });

  test('a restart that failed is printed, then exits 1 with its reason', async () => {
    const { host, deps } = setup();
    vi.mocked(host.patchValues).mockResolvedValue({
      changed: ['keeper.color'],
      restarted: [
        { id: 'reader', version: '0.1.0', state: 'failed', error: 'uses keeper.x: gone' },
      ],
    });
    const run = await output(() => runConfigSet({ pairs: ['keeper.color=red'] }, deps()));
    expect(run).toMatchObject({
      code: 'extension_failed',
      error: 'reader failed: uses keeper.x: gone',
      lines: ['set: keeper.color', 'restarted: reader 0.1.0 failed'],
    });
  });
});

describe('config unset', () => {
  test('settings and secrets as null in their own map', async () => {
    const { host, deps } = setup();
    const run = await output(() =>
      runConfigUnset({ keys: ['shared.userNickName', 'keeper.token'] }, deps())
    );
    expect(host.patchValues).toHaveBeenCalledWith({
      settings: { 'shared.userNickName': null },
      secrets: { 'keeper.token': null },
    });
    expect(run.lines).toEqual(['unset: shared.userNickName, keeper.token']);
  });

  test('an undeclared key is refused before anything is sent', async () => {
    const { host, deps } = setup();
    expect(await output(() => runConfigUnset({ keys: ['keeper.nope'] }, deps()))).toMatchObject({
      code: 'invalid_argument',
      error:
        'keeper.nope: not declared by an installed extension; agentage config list shows the keys',
    });
    expect(host.patchValues).not.toHaveBeenCalled();
  });
});
