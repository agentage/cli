import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect } from 'vitest';
import { test } from '../../test/config-dir.js';
import { escapingLink } from './repo-links.js';

describe('escapingLink', () => {
  test('a symlink inside the folder is fine; one out of it is named', ({ dir }) => {
    const root = dir.at('ext');
    mkdirSync(join(root, 'lib'), { recursive: true });
    writeFileSync(join(root, 'a.txt'), 'a');
    symlinkSync('../a.txt', join(root, 'lib', 'in'));
    expect(escapingLink(root)).toBeNull();
    symlinkSync('../../markets.json', join(root, 'lib', 'out'));
    expect(escapingLink(root)).toBe(join('lib', 'out'));
  });

  test('a link through another link that leaves the folder is named', ({ dir }) => {
    const root = dir.at('chain');
    mkdirSync(join(root, 'a', 'b', 'c'), { recursive: true });
    symlinkSync('../../..', join(root, 'a', 'b', 'c', 'up'));
    symlinkSync('a/b/c/up/../../../..', join(root, 'out'));
    expect(escapingLink(root)).toBe('out');
  });

  test('a dangling link and a link loop are refused', ({ dir }) => {
    const root = dir.at('dangling');
    mkdirSync(root, { recursive: true });
    symlinkSync('nothing-here', join(root, 'gone'));
    expect(escapingLink(root)).toBe('gone');
    const loop = dir.at('loop');
    mkdirSync(loop, { recursive: true });
    symlinkSync('b', join(loop, 'a'));
    symlinkSync('a', join(loop, 'b'));
    expect(escapingLink(loop)).not.toBeNull();
  });

  test('npm-style links in node_modules (.bin, a local package) pass', ({ dir }) => {
    const root = dir.at('npm');
    mkdirSync(join(root, 'node_modules', '.bin'), { recursive: true });
    mkdirSync(join(root, 'node_modules', 'dep'), { recursive: true });
    writeFileSync(join(root, 'node_modules', 'dep', 'cli.js'), '');
    symlinkSync('../dep/cli.js', join(root, 'node_modules', '.bin', 'dep'));
    mkdirSync(join(root, 'lib'));
    symlinkSync('../lib', join(root, 'node_modules', 'own'));
    expect(escapingLink(root)).toBeNull();
  });
});
