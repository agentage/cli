import { describe, expect, vi } from 'vitest';
import { type ValueRow } from '../../lib/daemon/values.types.js';
import { DaemonError, runJson } from '../../lib/json-output.js';
import { output, test } from '../../test/config-dir.js';
import { ROWS, setup } from '../../test/config-rows.js';
import { runConfigGet } from './config-get.js';
import { runConfigList } from './config-list.js';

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
