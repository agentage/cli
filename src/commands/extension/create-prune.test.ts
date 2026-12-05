import { describe, expect, test } from 'vitest';
import { devDropped, syncLockRoot } from './create-prune.js';

const ALL = ['pages', 'ui', 'api', 'mcp', 'worker', 'store', 'cli', 'app'];
const without = (...dropped: string[]) => ALL.filter((part) => !dropped.includes(part));

describe('devDropped', () => {
  test('all parts keep every dev dependency', () => {
    expect(devDropped(ALL)).toEqual([]);
  });

  test('dropping app takes its own packages, react stays for ui', () => {
    expect(devDropped(without('app'))).toEqual(['@agentage/components', 'jsdom']);
  });

  test('dropping ui takes its own packages, react stays for app', () => {
    expect(devDropped(without('ui'))).toEqual(['@agentage/widget', '@axe-core/playwright']);
  });

  test('dropping app and ui also takes react', () => {
    expect(devDropped(['api', 'mcp'])).toEqual(
      expect.arrayContaining(['jsdom', '@agentage/widget', 'react', 'react-dom', '@types/react'])
    );
  });

  test('parts with no dev dependency take none', () => {
    expect(devDropped(without('cli', 'mcp', 'api', 'store', 'worker', 'pages'))).toEqual([]);
  });
});

describe('syncLockRoot', () => {
  test('removes root dev dependencies that package.json no longer has', () => {
    const root = { devDependencies: { jsdom: '1', vitest: '2' } };
    syncLockRoot(root, { vitest: '2' });
    expect(root.devDependencies).toEqual({ vitest: '2' });
  });

  test('a lock root with no dev dependencies is left alone', () => {
    const root = { name: 'x' };
    syncLockRoot(root, {});
    expect(root).toEqual({ name: 'x' });
  });
});
