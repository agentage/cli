import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { output } from '../../test/config-dir.js';
import { applyBlank } from './create-blank.js';
import { runExtensionCreate } from './create.js';

let root = '';
const home = process.cwd();
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'agentage-create-blank-'));
  process.chdir(root);
});
afterEach(() => {
  process.chdir(home);
  rmSync(root, { recursive: true, force: true });
});

const put = (base: string, files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(base, dirname(path)), { recursive: true });
    writeFileSync(join(base, path), text);
  }
};
const has = (path: string) => existsSync(join(root, path));
const text = (path: string) => readFileSync(join(root, path), 'utf8');

const TEMPLATE = {
  'package.json': JSON.stringify({
    name: '@agentage/extension-template',
    agentage: { parts: { api: true } },
  }),
  'src/api/index.ts': 'export const notes = true;\n',
  'src/api/notes.ts': 'export const store = 1;\n',
  'migrations/001-notes.sql': 'select 1;\n',
  'seeds/001-note.sql': 'select 2;\n',
};
const OVERLAY = {
  'blank/src/api/index.ts': 'export const blank = true;\n',
  'blank/remove.json': JSON.stringify(['src/api/notes.ts', 'migrations', 'seeds']),
};

describe('applyBlank', () => {
  test('with blank: removes the listed paths, overlays files, drops blank/', () => {
    put(root, { ...TEMPLATE, ...OVERLAY });
    applyBlank(root, true);
    expect(text('src/api/index.ts')).toBe('export const blank = true;\n');
    for (const gone of ['src/api/notes.ts', 'migrations', 'seeds', 'blank'])
      expect(has(gone)).toBe(false);
    expect(has('package.json')).toBe(true);
  });

  test('without blank: only blank/ goes, the example stays', () => {
    put(root, { ...TEMPLATE, ...OVERLAY });
    applyBlank(root, false);
    expect(text('src/api/index.ts')).toBe('export const notes = true;\n');
    expect(has('migrations/001-notes.sql') && has('src/api/notes.ts')).toBe(true);
    expect(has('blank')).toBe(false);
  });

  test('an overlay file also wins over a path that remove.json lists', () => {
    put(root, {
      ...TEMPLATE,
      'blank/src/api/notes.ts': 'export const store = 0;\n',
      'blank/remove.json': '["src/api/notes.ts"]',
    });
    applyBlank(root, true);
    expect(text('src/api/notes.ts')).toBe('export const store = 0;\n');
  });

  test('with blank and no overlay folder: a clear error', () => {
    put(root, TEMPLATE);
    expect(() => applyBlank(root, true)).toThrow('--blank: this template has no blank variant');
    expect(() => applyBlank(root, false)).not.toThrow();
  });

  test('works without remove.json', () => {
    put(root, { ...TEMPLATE, 'blank/src/api/index.ts': 'export const blank = true;\n' });
    applyBlank(root, true);
    expect(text('src/api/index.ts')).toBe('export const blank = true;\n');
  });

  test.for([['["../x"]'], ['["/etc/x"]'], ['["."]'], ['{"a":1}'], ['[1]']])(
    'refuses remove.json %s',
    ([list]) => {
      put(root, { ...TEMPLATE, 'blank/remove.json': list ?? '' });
      expect(() => applyBlank(root, true)).toThrow(/remove\.json/);
    }
  );
});

describe('extension create --blank', () => {
  const repo = (files: Record<string, string>): string => {
    const src = join(root, 'src-repo');
    put(src, files);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: src, stdio: 'ignore' });
    git('init', '-q', '-b', 'master');
    git('add', '.');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'template');
    return `file://${src}`;
  };
  const YES = { isTTY: true, prompt: async () => 'y' };
  const run = (url: string, blank: boolean, parts = ['api']) =>
    output(() =>
      runExtensionCreate(
        { id: 'market', parts, from: 'acme/old-template', blank },
        () => url,
        async () => ({ installed: null, url: null }),
        YES
      )
    );

  test('blank gives the overlay, then the normal prune; without it the example stays', async () => {
    const url = repo({ ...TEMPLATE, ...OVERLAY });
    expect((await run(url, true)).error).toBeNull();
    expect(text('extension-market/src/api/index.ts')).toBe('export const blank = true;\n');
    expect(readdirSync(join(root, 'extension-market')).sort()).toEqual(['package.json', 'src']);
    rmSync(join(root, 'extension-market'), { recursive: true, force: true });
    expect((await run(url, false)).error).toBeNull();
    expect(text('extension-market/src/api/index.ts')).toBe('export const notes = true;\n');
    expect(has('extension-market/blank')).toBe(false);
  });

  test('an overlay file of a dropped part goes with the part', async () => {
    const url = repo({
      ...TEMPLATE,
      ...OVERLAY,
      'src/mcp/index.ts': 'export const m = 1;\n',
      'blank/src/mcp/index.ts': 'export const m = 0;\n',
    });
    expect((await run(url, true, ['api'])).error).toBeNull();
    expect(has('extension-market/src/mcp')).toBe(false);
  });

  test('no blank/ in the template: the error, and no folder left', async () => {
    const url = repo(TEMPLATE);
    const printed = await run(url, true);
    expect(printed.error).toBe('--blank: this template has no blank variant');
    expect(printed.code).toBe('invalid_argument');
    expect(has('extension-market')).toBe(false);
  });
});
