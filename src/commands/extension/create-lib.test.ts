import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { pruneLib } from './create-lib.js';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agentage-create-lib-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const put = (files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, dirname(path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
};
const has = (path: string) => existsSync(join(dir, path));

describe('pruneLib', () => {
  test('keeps a lib file a kept part imports, with its test', () => {
    put({
      'src/api/index.ts': "import { a } from '../lib/a.js';\nexport const x = a;\n",
      'src/lib/a.ts': 'export const a = 1;\n',
      'src/lib/a.test.ts': "import './a.js';\n",
    });
    expect(pruneLib(dir)).toEqual([]);
    expect(has('src/lib/a.ts') && has('src/lib/a.test.ts')).toBe(true);
  });

  test('removes a lib file only a dropped part used, and its test', () => {
    put({
      'src/api/index.ts': 'export const x = 1;\n',
      'src/lib/b.ts': 'export const b = 1;\n',
      'src/lib/b.test.ts': "import './b.js';\n",
      'src/lib/c.tsx': 'export const c = 1;\n',
      'src/lib/c.spec.tsx': "import './c.js';\n",
    });
    expect(pruneLib(dir).sort()).toEqual([
      'src/lib/b.test.ts',
      'src/lib/b.ts',
      'src/lib/c.spec.tsx',
      'src/lib/c.tsx',
    ]);
    expect(has('src/lib')).toBe(false);
  });

  test('keeps a chain: a kept part imports A, A imports B; removes the chain nobody imports', () => {
    put({
      'src/mcp/index.ts': "import { a } from '../lib/a.js';\nexport const x = a;\n",
      'src/lib/a.ts': "import { b } from './deep/b.js';\nexport const a = b;\n",
      'src/lib/deep/b.ts': 'export const b = 1;\n',
      'src/lib/d.ts': "import { e } from './e.js';\nexport const d = e;\n",
      'src/lib/e.ts': 'export const e = 1;\n',
    });
    expect(pruneLib(dir).sort()).toEqual(['src/lib/d.ts', 'src/lib/e.ts']);
    expect(has('src/lib/a.ts') && has('src/lib/deep/b.ts')).toBe(true);
  });

  test('a kept test, an index file and a dynamic import count as imports', () => {
    put({
      'src/api/index.test.ts': "import { t } from '../lib/t.js';\n",
      'src/pages/index.ts': "export const p = () => import('../lib/dyn/index.js');\n",
      'src/lib/t.ts': 'export const t = 1;\n',
      'src/lib/dyn/index.ts': 'export const d = 1;\n',
    });
    expect(pruneLib(dir)).toEqual([]);
  });

  test('does nothing without src/lib', () => {
    put({ 'src/api/index.ts': 'export const x = 1;\n' });
    expect(pruneLib(dir)).toEqual([]);
  });
});
