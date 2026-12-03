import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { codeOf } from '../json-output.js';
import { gitError, runGit } from './repo-git.js';

// A git on PATH that logs each run and answers as GitHub does to a header it refuses.
const fakeGit = (mode: 'header-fails' | 'always-fails' | 'network') => {
  const dir = mkdtempSync(join(tmpdir(), 'agentage-fakegit-'));
  const log = join(dir, 'runs');
  const header = `env | grep -q '^GIT_CONFIG_VALUE_.*=Authorization' && echo header >> '${log}' || echo plain >> '${log}'`;
  const fail = {
    'header-fails': `env | grep -q '^GIT_CONFIG_VALUE_.*=Authorization' || { echo ok; exit 0; }`,
    'always-fails': '',
    network: `echo "fatal: unable to access: Could not resolve host: github.com" >&2; exit 128`,
  }[mode];
  const denied = `echo "fatal: Authentication failed for 'https://github.com/acme/tools.git/'" >&2; exit 128`;
  writeFileSync(join(dir, 'git'), `#!/bin/sh\n${header}\n${fail}\n${denied}\n`);
  chmodSync(join(dir, 'git'), 0o755);
  const runs = () => readFileSync(log, 'utf8').trim().split('\n');
  return { env: { PATH: `${dir}:/usr/bin:/bin`, GH_TOKEN: 'ghp_stale' }, runs };
};

describe('runGit with GH_TOKEN', () => {
  it('a token GitHub refuses: one more run without the header, which answers', async () => {
    const fake = fakeGit('header-fails');
    const res = await runGit(fake.env)(['ls-remote', 'https://github.com/acme/tools.git']);
    expect(res).toMatchObject({ code: 0, stdout: 'ok\n' });
    expect(fake.runs()).toEqual(['header', 'plain']);
  });

  it('both refused: market_auth, after two runs', async () => {
    const fake = fakeGit('always-fails');
    const res = await runGit(fake.env)(['ls-remote', 'x']);
    expect(codeOf(gitError('acme/tools', res))).toBe('market_auth');
    expect(fake.runs()).toEqual(['header', 'plain']);
  });

  it('a failure that is not auth, or no token: no second run', async () => {
    const fake = fakeGit('network');
    expect((await runGit(fake.env)(['ls-remote', 'x'])).code).toBe(128);
    expect(fake.runs()).toEqual(['header']);
    const bare = fakeGit('always-fails');
    await runGit({ PATH: bare.env.PATH })(['ls-remote', 'x']);
    expect(bare.runs()).toEqual(['plain']);
  });
});
