import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect } from 'vitest';
import { fixture, output, test, type ConfigDir } from '../../test/config-dir.js';
import { runExtensionTypes } from './types.js';

const FILE = join('src', 'agentage-env.d.ts');

// A copy of the reader fixture: types writes into the package folder.
const reader = (dir: ConfigDir): string => {
  const pkg = dir.at('work/reader');
  cpSync(fixture('reader'), pkg, { recursive: true });
  return pkg;
};

const installKeeper = (dir: ConfigDir): void =>
  dir.write('installation.json', { extensions: [{ id: 'keeper', source: fixture('keeper') }] });

describe('extension types', () => {
  test('with no --owner, the owners in uses come from the installed extensions', async ({
    dir,
  }) => {
    installKeeper(dir);
    const pkg = reader(dir);
    const run = await output(() => runExtensionTypes({ dir: pkg }));
    expect(run.lines).toEqual([`wrote ${FILE}`]);
    const text = readFileSync(join(pkg, FILE), 'utf8');
    expect(text).toContain('keeper.color');
    expect(text).toContain('keeper.notes');
    expect(await runExtensionTypes({ dir: pkg })).toMatchObject({
      changed: false,
      owners: [fixture('keeper')],
    });
  });

  test('--check: up to date passes; a changed file is not_conforming and stays as it is', async ({
    dir,
  }) => {
    installKeeper(dir);
    const pkg = reader(dir);
    expect((await output(() => runExtensionTypes({ dir: pkg, check: true }))).code).toBe(
      'not_conforming'
    );
    await runExtensionTypes({ dir: pkg });
    const ok = await output(() => runExtensionTypes({ dir: pkg, check: true }));
    expect(ok.lines).toEqual([`${FILE} is up to date`]);
    writeFileSync(join(pkg, FILE), '// edited\n');
    const stale = await output(() => runExtensionTypes({ dir: pkg, check: true }));
    expect(stale).toMatchObject({ code: 'not_conforming' });
    expect(stale.error).toMatch(/out of date/);
    expect(readFileSync(join(pkg, FILE), 'utf8')).toBe('// edited\n');
  });

  test('--owner folders are used as given; no owner anywhere is the named error', async ({
    dir,
  }) => {
    const pkg = reader(dir);
    const given = await runExtensionTypes({ dir: pkg, owner: [fixture('keeper')] });
    expect(given).toMatchObject({ changed: true, owners: [fixture('keeper')] });
    const none = await output(() => runExtensionTypes({ dir: reader(dir) }));
    expect(none.error).toMatch(/keeper.*\(OWNER_NOT_FOUND\)/);
    expect(none.code).toBe('not_installed');
  });

  test('a used key the owner renamed is not_conforming with the kit code', async ({ dir }) => {
    const keeper = dir.at('work/keeper');
    cpSync(fixture('keeper'), keeper, { recursive: true });
    const manifest = JSON.parse(readFileSync(join(keeper, 'package.json'), 'utf8'));
    manifest.agentage.settings.colour = manifest.agentage.settings.color;
    delete manifest.agentage.settings.color;
    writeFileSync(join(keeper, 'package.json'), JSON.stringify(manifest));
    const run = await output(() => runExtensionTypes({ dir: reader(dir), owner: [keeper] }));
    expect(run.code).toBe('not_conforming');
    expect(run.error).toMatch(/keeper\.color.*\(KEY_NOT_FOUND\)/);
  });

  test('an error that is not a use keeps its own code', async ({ dir }) => {
    const run = await output(() => runExtensionTypes({ dir: dir.at('work/none') }));
    expect(run.code).toBe('error');
  });
});
