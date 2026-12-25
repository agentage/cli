import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hasMarketExtensions } from '../../core/loader/installed.js';
import { runUpdateChild } from './update-extensions.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'update-ext-'));
  process.env['AGENTAGE_CONFIG_DIR'] = dir;
});
afterEach(() => {
  delete process.env['AGENTAGE_CONFIG_DIR'];
  delete process.env['AGENTAGE_TOKEN'];
  rmSync(dir, { recursive: true, force: true });
});

// Stands in for the installed cli.js.
const entry = (body: string): string => {
  const path = join(dir, 'cli.cjs');
  writeFileSync(path, body);
  return path;
};
const answer = (envelope: unknown, code = 0): string =>
  entry(`console.log(${JSON.stringify(JSON.stringify(envelope))}); process.exitCode = ${code};`);

describe('runUpdateChild', () => {
  it('runs `extension update --json` with no token and reads the envelope', async () => {
    process.env['AGENTAGE_TOKEN'] = 'aga_test';
    const path = entry(`console.log(JSON.stringify({ success: true,
      data: [process.argv.slice(2), process.env.AGENTAGE_TOKEN ?? null] }));`);
    expect(await runUpdateChild({ json: true }, path)).toEqual({
      data: [['extension', 'update', '--json'], null],
    });
  });

  it("throws the child's own error from its envelope", async () => {
    const path = answer({ success: false, error: { code: 'not_installed', message: 'no x' } }, 1);
    await expect(runUpdateChild({ json: true }, path)).rejects.toMatchObject({
      code: 'not_installed',
      message: 'no x',
    });
  });

  it("passes a daemon code and its details through from the child's envelope", async () => {
    const error = { code: 'INSTALL_FAILED', message: 'no x', details: { id: 'x' } };
    const path = answer({ success: false, error }, 1);
    await expect(runUpdateChild({ json: true }, path)).rejects.toMatchObject(error);
  });

  it('a child that exits non-zero or prints no envelope is a failed step', async () => {
    await expect(runUpdateChild({}, entry('process.exitCode = 1;'))).rejects.toThrow('with 1');
    await expect(runUpdateChild({ json: true }, entry(''))).rejects.toThrow('with 0');
    await expect(runUpdateChild({}, entry(''))).resolves.toEqual({ data: undefined });
  });

  it('a missing cli file starts nothing', async () => {
    expect(await runUpdateChild({}, join(dir, 'gone.js'))).toBeNull();
  });
});

describe('hasMarketExtensions', () => {
  const rows = (extensions: unknown[]): void =>
    writeFileSync(join(dir, 'installation.json'), JSON.stringify({ extensions }));

  it('is true only for a row with no folder as its source', () => {
    expect(hasMarketExtensions()).toBe(false);
    rows([{ id: 'dev', source: '/some/folder' }]);
    expect(hasMarketExtensions()).toBe(false);
    rows([
      { id: 'dev', source: '/some/folder' },
      { id: 'probe', version: '1.0.0' },
    ]);
    expect(hasMarketExtensions()).toBe(true);
  });

  it('a file that does not parse counts, so the daemon can report it', () => {
    writeFileSync(join(dir, 'installation.json'), '{');
    expect(hasMarketExtensions()).toBe(true);
  });
});
