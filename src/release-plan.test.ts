import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'release-plan.mjs');
const PKG =
  '{\n  "dependencies": {\n    "@agentage/apphost": "4.5.6",\n    "@agentage/extension": "1.2.3"\n  }\n}\n';
const SHELL = "// shell 0.7.1\ntoHaveAttribute('content', '0.7.1')\n";
const PINNED = "expect('1.2.3'); expect('kit 1.2.3 is outside');\n";

describe('release plan', () => {
  let dir: string;
  const read = (file: string): string => readFileSync(join(dir, file), 'utf8');
  const run = (env: Record<string, string>, ...args: string[]) =>
    spawnSync(process.execPath, [SCRIPT, ...args], {
      cwd: dir,
      env: {
        ...process.env,
        BUMP: 'skip',
        KIT: '',
        APPHOST: '',
        SHELL_VERSION: '',
        NOW: '',
        ...env,
      },
      encoding: 'utf8',
    });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'release-plan-'));
    mkdirSync(join(dir, 'src', 'core'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), PKG);
    writeFileSync(join(dir, 'src/core/kit-bundle.test.ts'), PINNED);
    mkdirSync(join(dir, 'e2e'));
    writeFileSync(join(dir, 'e2e/daemon-shell.test.ts'), SHELL);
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

  it('--write pins the apphost and the shell it carries', () => {
    const env = { APPHOST: '4.5.7', SHELL_VERSION: '0.7.2' };
    const result = run(env, '--write');
    expect(result.stdout).toContain('bump=patch');
    expect(result.stdout).toContain('apphost_changed=true\napphost_from=4.5.6');
    expect(read('package.json')).toBe(PKG.replace('4.5.6', '4.5.7'));
    expect(read('e2e/daemon-shell.test.ts')).toBe(SHELL.replaceAll('0.7.1', '0.7.2'));
    expect(read('src/core/kit-bundle.test.ts')).toBe(PINNED);
  });

  it('--write pins both, with the same shell', () => {
    const env = { KIT: '1.2.4', APPHOST: '4.5.7', SHELL_VERSION: '0.7.1' };
    expect(run(env, '--write').status).toBe(0);
    expect(read('package.json')).toBe(PKG.replace('4.5.6', '4.5.7').replace('1.2.3', '1.2.4'));
    expect(read('e2e/daemon-shell.test.ts')).toBe(SHELL);
  });

  it.each([
    ['an older apphost', { APPHOST: '4.5.5' }],
    ['another apphost minor', { APPHOST: '4.6.0' }],
    ['no shell version', { APPHOST: '4.5.7' }],
  ])('--write refuses %s', (_name, env) => {
    expect(run(env, '--write').status).toBe(1);
    expect(read('package.json')).toBe(PKG);
  });

  it('--write changes no file when one does not name the pin', () => {
    writeFileSync(join(dir, 'src/core/kit-bundle.test.ts'), 'none\n');
    const result = run({ KIT: '1.2.4' }, '--write');
    expect(result.stderr).toContain('does not name the pin 1.2.3');
    expect(read('package.json')).toBe(PKG);
  });

  it.each([
    ['2026-01-01T12:00:00Z', 0],
    ['2026-01-01T11:59:59Z', 1],
    ['', 1],
  ])('--stale since "%s" exits %i', (since, status) => {
    const result = run({ NOW: '2026-01-02T12:00:00Z' }, '--stale', 'the open release PR', since);
    expect(result.status).toBe(status);
    if (status) expect(result.stderr).toContain('::error::');
  });
});
