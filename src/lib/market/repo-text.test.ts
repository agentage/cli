import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { messageOf } from '../json-output.js';
import { pkgJson, remotes } from '../../test/git-repos.js';
import { runBuild } from './repo-build.js';
import { syncRepo } from './repo-cache.js';
import { offersAt } from './repo-entries.js';
import { gitError } from './repo-git.js';
import { escapingLink } from './repo-links.js';
import { parseManifest } from './repo-manifest.js';
import { test } from '../../test/config-dir.js';

const ESC = '\u001b';
const RED = `${ESC}[31m`;
const doc = (entry: Record<string, unknown>) =>
  JSON.stringify({ version: 1, name: 'acme', extensions: [{ id: 'hello', path: 'x', ...entry }] });

describe('repo text that reaches the terminal', () => {
  it('a description is one line of printable text, at most 200 characters', () => {
    const [entry] = parseManifest(doc({ description: `a${RED}b\nc\u009bd‮e` })).extensions;
    expect(entry?.description).toBe('a[31mbcde');
    const [long] = parseManifest(doc({ description: 'x'.repeat(500) })).extensions;
    expect(long?.description).toHaveLength(200);
  });

  it('a path with a control character is refused', () => {
    expect(() => parseManifest(doc({ path: `x${RED}` }))).toThrow('extensions[0].path');
  });

  test('an agentage.id from the repo is printed without its control characters', async () => {
    const r = remotes();
    const commit = r.commit('acme/tools', {
      'agentage-market.json': doc({}),
      'x/package.json': pkgJson('@acme/x', `evil${RED}id`),
    });
    await syncRepo(r.git, 'acme/tools');
    const [offer] = await offersAt(r.git, { name: 'acme', repo: 'acme/tools', commit });
    expect(offer?.problem).toBe('agentage.id is evil[31mid, not hello');
  });

  it("git's and npm's lines lose their control characters", async () => {
    const git = gitError('acme/tools', { code: 1, stdout: '', stderr: `fatal: x${RED}y\r` });
    expect(git.message).toBe('acme/tools: fatal: x[31my');
    const dir = mkdtempSync(join(tmpdir(), 'agentage-text-'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { build: 'x' } }));
    const step = async () => ({ code: 1, stdout: `line${RED}1\nline\r2`, stderr: '' });
    const err = await runBuild(dir, step).catch((e: unknown) => messageOf(e));
    expect(err).toBe('npm run build failed (exit 1)\nline[31m1\nline2');
  });

  test('a link name is printed without its control characters', ({ dir }) => {
    const root = dir.at('ctl');
    mkdirSync(root, { recursive: true });
    symlinkSync('/etc', join(root, `x${RED}y`));
    expect(escapingLink(root)).toEqual({ shown: 'x[31my' });
  });
});
