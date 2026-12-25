import { EXTENSION_ID_MAX, RESERVED_EXTENSION_IDS } from '@agentage/extension/contracts';
import { describe, expect, it } from 'vitest';
import { kitIdProblem } from './kit-id.js';
import { manifestInfo, manifestProblem } from './loader/manifest.js';

describe("the kit's id rule (from its exported schema)", () => {
  it.each(['probe', 'my-notes', 'a'.repeat(32)])('%s is taken', (id) => {
    expect(kitIdProblem(id)).toBeNull();
  });

  it.each(['auth', 'www', 'api', 'sync', 'mail', 'mcp', 'ui', 'git', 'setup', 'com1'])(
    '%s is refused: a name the platform owns',
    (id) =>
      expect(kitIdProblem(id)).toBe(`the id ${id} is a name the platform owns or not lowercase`)
  );

  it('an id over 32 characters is refused', () => {
    const id = 'a'.repeat(33);
    expect(kitIdProblem(id)).toBe(`the id ${id} is longer than 32 characters`);
  });

  it('is the reserved list and the length the kit exports', () => {
    expect(RESERVED_EXTENSION_IDS.filter((id) => kitIdProblem(id) === null)).toEqual([]);
    expect(kitIdProblem('a'.repeat(EXTENSION_ID_MAX))).toBeNull();
    expect(kitIdProblem('a'.repeat(EXTENSION_ID_MAX + 1))).not.toBeNull();
  });
});

const loads = (id: string): boolean => {
  const pkg = { name: 'x', version: '1.0.0', main: 'index.js', agentage: { id } };
  return manifestProblem('x', manifestInfo(pkg)) === null;
};

// The loader reserves fewer ids than the kit: a new id of the kit fails here until someone decides.
describe('the reserved ids of the loader against the kit', () => {
  it('an installed 1.0 extension may still have these ids, and no other reserved one', () => {
    const open = ['api', 'app', 'auth', 'git', 'health', 'host', 'mail', 'mcp', 'shell', 'sync'];
    expect(RESERVED_EXTENSION_IDS.filter(loads).sort()).toEqual([...open, 'ui', 'www']);
  });
});
