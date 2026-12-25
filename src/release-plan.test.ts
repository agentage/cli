import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'release-plan.mjs');
const PKG = '{\n  "dependencies": {\n    "@agentage/extension": "1.2.3"\n  }\n}\n';
const PINNED = "expect('1.2.3'); expect('kit 1.2.3 is outside');\n";

describe('release plan', () => {
  let dir: string;
  const read = (file: string): string => readFileSync(join(dir, file), 'utf8');
  const run = (env: Record<string, string>, ...args: string[]) =>
    spawnSync(process.execPath, [SCRIPT, ...args], {
      cwd: dir,
      env: { ...process.env, BUMP: 'skip', KIT: '', ...env },
      encoding: 'utf8',
    });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'release-plan-'));
    mkdirSync(join(dir, 'src', 'core'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), PKG);
    writeFileSync(join(dir, 'src/core/kit-bundle.test.ts'), PINNED);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it.each([
    ['no kit, nothing new', {}, 'bump=skip\nkit_changed=false'],
    ['the pinned kit, nothing new', { KIT: '1.2.3' }, 'bump=skip\nkit_changed=false'],
    ['the pinned kit and a feat', { KIT: '1.2.3', BUMP: 'minor' }, 'bump=minor\nkit_changed=false'],
    ['a newer kit, nothing new', { KIT: '1.2.10' }, 'bump=patch\nkit_changed=true'],
    ['a newer kit and a feat', { KIT: '1.2.4', BUMP: 'minor' }, 'bump=minor\nkit_changed=true'],
  ])('plans %s', (_name, env, out) => {
    expect(run(env).stdout).toContain(out);
    expect(read('package.json')).toBe(PKG);
  });

  it('--write moves every place that names the pin', () => {
    expect(run({ KIT: '1.2.4' }, '--write').status).toBe(0);
    expect(read('package.json')).toBe(PKG.replace('1.2.3', '1.2.4'));
    expect(read('src/core/kit-bundle.test.ts')).toBe(PINNED.replaceAll('1.2.3', '1.2.4'));
  });

  it('--write leaves ranges and longer versions alone', () => {
    const rest = "'^1.2.3' '1.2.30' '11.2.3'\n";
    writeFileSync(join(dir, 'src/core/kit-bundle.test.ts'), PINNED + rest);
    expect(run({ KIT: '1.2.4' }, '--write').status).toBe(0);
    expect(read('src/core/kit-bundle.test.ts')).toBe(PINNED.replaceAll('1.2.3', '1.2.4') + rest);
  });

  it.each(['1.2.2', '1.3.0', '2.2.3', '^1.2.4', '1.2.4-rc.1', 'latest'])(
    'refuses kit %s',
    (kit) => {
      const result = run({ KIT: kit }, '--write');
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('::error::');
      expect(read('package.json')).toBe(PKG);
    }
  );
});
