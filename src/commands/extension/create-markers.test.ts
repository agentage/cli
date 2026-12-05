import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { markFolder, markParts } from './create-markers.js';

const ALL = ['pages', 'ui', 'api', 'mcp', 'worker', 'store', 'cli', 'app'];
const run = (text: string, kept: string[]) => markParts(text, kept, ALL, 'README.md');
const doc = (name: string) => `a\n<!-- part:${name} -->\nbody\n<!-- /part:${name} -->\nz\n`;

describe('markParts', () => {
  test('a kept part loses only its two marker lines', () => {
    expect(run(doc('mcp'), ['mcp', 'api'])).toBe('a\nbody\nz\n');
  });

  test('a dropped part loses the block with its markers', () => {
    expect(run(doc('mcp'), ['api'])).toBe('a\nz\n');
  });

  test('a+b keeps the block only when all named parts are kept', () => {
    expect(run(doc('app+api'), ['app', 'api'])).toBe('a\nbody\nz\n');
    expect(run(doc('app+api'), ['app'])).toBe('a\nz\n');
    expect(run(doc('app+api'), ['api'])).toBe('a\nz\n');
  });

  test('blank lines left by a removed block collapse to one', () => {
    const text = `a\n\n<!-- part:cli -->\nx\n<!-- /part:cli -->\n\nb\n`;
    expect(run(text, ['api'])).toBe('a\n\nb\n');
  });

  test('a block at the end leaves one final newline', () => {
    expect(run('a\n\n<!-- part:cli -->\nx\n<!-- /part:cli -->\n', ['api'])).toBe('a\n');
  });

  test('a file with no markers is returned as it is', () => {
    const text = 'a\n\n\n\nb\n<!-- note -->\n';
    expect(run(text, ['api'])).toBe(text);
  });

  test('an unclosed marker is an error that names the file', () => {
    expect(() => run('<!-- part:mcp -->\nx\n', ['api'])).toThrow(
      'README.md: part:mcp is not closed'
    );
  });

  test('a closing marker alone, a mismatch and nesting are errors', () => {
    expect(() => run('<!-- /part:mcp -->\n', ['mcp'])).toThrow('no matching part:mcp');
    expect(() => run('<!-- part:mcp -->\n<!-- /part:api -->\n', ['mcp'])).toThrow('no matching');
    const nested = '<!-- part:mcp -->\n<!-- part:api -->\n';
    expect(() => run(nested, ['mcp'])).toThrow('no nesting');
  });

  test('an unknown part name is an error', () => {
    expect(() => run(doc('mpc'), ['api'])).toThrow('unknown part mpc');
  });
});

describe('markFolder', () => {
  let dir = '';
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('rewrites .md files in sub folders only, and names the broken file', () => {
    dir = mkdtempSync(join(tmpdir(), 'agentage-markers-'));
    mkdirSync(join(dir, 'docs'));
    writeFileSync(join(dir, 'docs', 'run.md'), doc('mcp'));
    writeFileSync(join(dir, 'notes.txt'), doc('mcp'));
    markFolder(dir, ['api'], ALL);
    expect(readFileSync(join(dir, 'docs', 'run.md'), 'utf8')).toBe('a\nz\n');
    expect(readFileSync(join(dir, 'notes.txt'), 'utf8')).toBe(doc('mcp'));
    writeFileSync(join(dir, 'docs', 'bad.md'), '<!-- part:cli -->\n');
    expect(() => markFolder(dir, ['api'], ALL)).toThrow(/bad\.md: part:cli is not closed/);
  });
});
