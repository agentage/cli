import { describe, expect, it } from 'vitest';
import { codeOf, messageOf } from '../json-output.js';
import { parseManifest, pathProblem } from './repo-manifest.js';

const refused = (text: string): string => {
  try {
    parseManifest(text);
  } catch (err) {
    return `${codeOf(err)}: ${messageOf(err)}`;
  }
  return 'accepted';
};

const doc = (over: Record<string, unknown>): string =>
  JSON.stringify({ version: 1, name: 'acme', extensions: [], ...over });

describe('parseManifest', () => {
  it('reads the name and each entry, a trailing slash dropped', () => {
    const text = doc({
      extensions: [
        { id: 'hello', path: 'extensions/hello/', description: 'hi' },
        { id: 'root', path: '.' },
      ],
    });
    expect(parseManifest(text)).toEqual({
      name: 'acme',
      extensions: [
        { id: 'hello', path: 'extensions/hello', description: 'hi' },
        { id: 'root', path: '.' },
      ],
    });
  });

  it.each([
    ['not json', 'invalid_manifest: agentage-market.json: is not JSON'],
    ['[]', 'invalid_manifest: agentage-market.json: is not an object'],
    [doc({ version: 2 }), 'invalid_manifest: agentage-market.json: version must be 1'],
    [doc({ name: 'Acme' }), 'invalid_manifest: agentage-market.json: name must match'],
    [
      doc({ name: 'agentage' }),
      'invalid_manifest: agentage-market.json: name agentage is reserved',
    ],
    [doc({ extensions: {} }), 'invalid_manifest: agentage-market.json: extensions is not a list'],
    [doc({ extensions: ['x'] }), 'extensions[0] is not an object'],
    [doc({ extensions: [{ id: 'Bad', path: '.' }] }), 'extensions[0].id is not an extension id'],
    [doc({ extensions: [{ id: 'host', path: '.' }] }), 'extensions[0].id is not an extension id'],
    [doc({ extensions: [{ id: 'a' }] }), 'extensions[0].path is missing'],
    [doc({ extensions: [{ id: 'a', path: '../x' }] }), 'extensions[0].path leaves the repo'],
    [doc({ extensions: [{ id: 'a', path: '/etc' }] }), 'extensions[0].path is an absolute path'],
    [doc({ extensions: [{ id: 'a', path: '.', description: 1 }] }), 'description is not text'],
    [
      doc({
        extensions: [
          { id: 'a', path: '.' },
          { id: 'a', path: 'b' },
        ],
      }),
      'extensions lists a twice',
    ],
  ])('%s is refused naming the field', (text, why) => {
    expect(refused(text)).toContain(why);
  });
});

describe('pathProblem', () => {
  it.each([
    ['.', null],
    ['a/b', null],
    ['a\\..\\b', 'leaves the repo'],
    ['C:/x', 'is an absolute path'],
    ['\\x', 'is an absolute path'],
    ['a//b', 'is not a plain folder path'],
    ['./a', 'is not a plain folder path'],
    ['a/../../x', 'leaves the repo'],
  ])('%s: %s', (path, problem) => {
    expect(pathProblem(path)).toBe(problem);
  });
});
