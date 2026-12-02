import { describe, expect } from 'vitest';
import { output, test } from '../../test/config-dir.js';
import { setup } from '../../test/config-rows.js';
import { runConfigGet } from './config-get.js';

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
