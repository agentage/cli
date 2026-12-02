import { describe, expect, vi } from 'vitest';
import { DaemonError, runJson } from '../../lib/json-output.js';
import { output, test } from '../../test/config-dir.js';
import { setup } from '../../test/config-rows.js';
import { runConfigSet, runConfigUnset } from './config-set.js';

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

  test('a failed restart with --json keeps the written keys in the error details', async () => {
    const { host, deps } = setup();
    vi.mocked(host.patchValues).mockResolvedValue({
      changed: ['keeper.color'],
      restarted: [{ id: 'reader', version: '0.1.0', state: 'failed', error: 'gone' }],
    });
    const out: string[] = [];
    const run = () => runConfigSet({ pairs: ['keeper.color=red'] }, deps());
    await runJson({ writeOut: (t) => void out.push(t) }, run);
    expect(JSON.parse(out.join('')).error).toMatchObject({
      code: 'extension_failed',
      details: { changed: ['keeper.color'] },
    });
  });

  test('an extension from a folder has no version: one space, not two', async () => {
    const { host, deps } = setup();
    vi.mocked(host.patchValues).mockResolvedValue({
      changed: ['keeper.color'],
      restarted: [{ id: 'keeper', version: '', state: 'failed' }],
    });
    const run = await output(() => runConfigSet({ pairs: ['keeper.color=red'] }, deps()));
    expect(run.lines).toEqual(['set: keeper.color', 'restarted: keeper failed']);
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
