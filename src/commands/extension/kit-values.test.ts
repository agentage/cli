import { join } from 'node:path';
import * as realKit from '@agentage/extension/tool';
import { type RunCommandOptions } from '@agentage/extension/tool';
import { describe, expect, vi } from 'vitest';
import { agentage, kitWith } from '../../test/agentage.js';
import { fixture, test, type ConfigDir } from '../../test/config-dir.js';

// The kit fixtures range over kit ^0.2, whatever kit is installed here.
vi.mock('../../core/kit-version.js', () => ({ kitVersion: () => '0.2.0' }));

const TOKEN = 'tok-123456';

// keeper owns a shared setting, secret and database; reader uses all three and shared.userNickName.
const install = (dir: ConfigDir, ids = ['keeper', 'reader']): void => {
  const extensions = ids.map((id) => ({ id, source: fixture(id), enabled: true }));
  dir.write('installation.json', { extensions });
  dir.write('settings.json', { shared: { userNickName: 'ann' }, keeper: { color: 'blue' } });
  dir.write('secrets.json', { keeper: { token: TOKEN } });
};

// The real runCommand, its output kept: what a user sees.
const realRun = () => {
  const out: string[] = [];
  const runs: RunCommandOptions[] = [];
  const runCommand = (o: RunCommandOptions) => {
    runs.push(o);
    const write = (text: string) => void out.push(text);
    return realKit.runCommand({ ...o, stdout: write, stderr: write });
  };
  return { tool: kitWith(runCommand), out, runs };
};

describe('a kit command reads the values, as the daemon resolves them, with no daemon', () => {
  test('reader read: the shared nickname, the used setting, the used secret and database rows', async ({
    dir,
  }) => {
    install(dir);
    const kit = realRun();
    expect(await agentage({ kitTool: kit.tool }, 'reader', 'read')).toMatchObject({ code: 0 });
    expect(kit.out.join('')).toBe(`nick=ann color=blue token=${TOKEN.length} notes=first\n`);
    expect(kit.out.join('')).not.toContain(TOKEN);
    expect(kit.runs[0]?.owners).toEqual({ keeper: fixture('keeper') });
    expect(kit.runs[0]?.shared?.values.secrets).toEqual({ 'keeper.token': TOKEN });
    expect(dir.exists(join('data', '_local', 'keeper', 'sqlite', 'notes', 'db.sqlite'))).toBe(true);
  });

  test('keeper note: its own setting and its own database, migrated on first use', async ({
    dir,
  }) => {
    install(dir);
    const kit = realRun();
    expect(await agentage({ kitTool: kit.tool }, 'keeper', 'note', 'second')).toMatchObject({
      code: 0,
    });
    expect(kit.out.join('')).toBe('color=blue notes=2\n');
  });

  test('a used owner that is not installed: the named error, exit 1, the command never runs', async ({
    dir,
  }) => {
    install(dir, ['reader']);
    const kit = realRun();
    const ran = await agentage({ kitTool: kit.tool }, 'reader', 'read');
    expect(ran.code).toBe(1);
    expect(ran.err).toMatch(/^read: cannot resolve its values: uses keeper\.\S+: .*keeper/);
    expect(ran.err).toMatch(/\(\w+\)\n$/);
    expect(kit.runs).toEqual([]);
  });

  test('a stored value that does not fit, or a value file that is no JSON: exit 1 by name', async ({
    dir,
  }) => {
    install(dir);
    dir.write('settings.json', { keeper: { color: 5 } });
    const kit = realRun();
    const bad = await agentage({ kitTool: kit.tool }, 'keeper', 'note', 'x');
    expect(bad.err).toMatch(/setting keeper\.color: 5 does not fit its declaration \(INVALID\)/);
    dir.write('secrets.json', '{');
    const broken = await agentage({ kitTool: kit.tool }, 'keeper', 'note', 'x');
    expect(broken.code).toBe(1);
    expect(broken.err).toMatch(/^note: cannot resolve its values: /);
    dir.write('secrets.json', '{"keeper":{"token":sup3rsecret}}');
    const leaky = await agentage({ kitTool: kit.tool }, 'keeper', 'note', 'x');
    expect(leaky.err).toMatch(/secrets\.json is not valid JSON/);
    expect(leaky.err).not.toContain('sup3r');
    dir.write('secrets.json', '[]');
    const rows = await agentage({ kitTool: kit.tool }, 'keeper', 'note', 'x');
    expect(rows.err).toMatch(/secrets\.json is not an object of rows by id/);
    expect(kit.runs).toEqual([]);
  });

  test('no value files: the declared defaults; --help needs no values', async ({ dir }) => {
    const extensions = ['keeper', 'reader'].map((id) => ({ id, source: fixture(id) }));
    dir.write('installation.json', { extensions });
    const kit = realRun();
    await agentage({ kitTool: kit.tool }, 'keeper', 'note', 'x');
    expect(kit.out.join('')).toBe('color=red notes=2\n');
    dir.write('settings.json', '{');
    expect(await agentage({ kitTool: kit.tool }, 'reader', 'read', '--help')).toMatchObject({
      code: 0,
      err: '',
    });
    expect(kit.out.at(-1)).toMatch(/^usage: agentage read/);
  });
});
