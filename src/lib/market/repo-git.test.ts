import { describe, expect, it } from 'vitest';
import { codeOf, messageOf } from '../json-output.js';
import { cloneUrl, gitEnv, gitError, gitOk, redact, runGit } from './repo-git.js';

const TOKEN = 'ghp_secret0123456789';
const BASIC = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');

describe('gitEnv', () => {
  it('puts the token in env config scoped to github.com, never as GH_TOKEN', () => {
    const env = gitEnv({ PATH: '/bin', GH_TOKEN: TOKEN, AGENTAGE_TOKEN: 'aga_x' });
    expect(env).toMatchObject({
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
      GIT_CONFIG_VALUE_0: `Authorization: Basic ${BASIC}`,
    });
    expect(env['GH_TOKEN']).toBeUndefined();
    expect(env['AGENTAGE_TOKEN']).toBeUndefined();
  });

  it("keeps the user's own env config entries and adds after them", () => {
    const env = gitEnv({ GITHUB_TOKEN: TOKEN, GIT_CONFIG_COUNT: '2' });
    expect(env['GIT_CONFIG_COUNT']).toBe('3');
    expect(env['GIT_CONFIG_KEY_2']).toBe('http.https://github.com/.extraheader');
    expect(env['GITHUB_TOKEN']).toBeUndefined();
  });

  it('with no token, git keeps its own credentials and adds no entry', () => {
    const env = gitEnv({ PATH: '/bin' });
    expect(env['GIT_CONFIG_COUNT']).toBeUndefined();
    expect(env['GIT_TERMINAL_PROMPT']).toBe('0');
  });
});

describe('redact', () => {
  it('hides the token and its header form', () => {
    expect(redact(`x ${TOKEN} y ${BASIC}`, { GH_TOKEN: TOKEN })).toBe('x *** y ***');
    expect(redact('plain', {})).toBe('plain');
  });
});

describe('gitError', () => {
  const err = (stderr: string) => gitError('acme/tools', { code: 128, stdout: '', stderr });

  it.each([
    [
      'fatal: could not read Username for https://github.com: terminal prompts disabled',
      'market_auth',
    ],
    ['remote: Repository not found.\nfatal: repository not found', 'market_auth'],
    // git's own words for 401 with no credential, 401 with a bad one, 403 and 404.
    [
      "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
      'market_auth',
    ],
    ["fatal: Authentication failed for 'https://github.com/acme/tools.git/'", 'market_auth'],
    [
      "fatal: unable to access 'https://github.com/acme/tools.git/': The requested URL returned error: 403",
      'market_auth',
    ],
    ["fatal: repository 'https://github.com/acme/tools.git/' not found", 'market_auth'],
    [
      "remote: Repository not found.\nfatal: repository 'https://github.com/acme/tools.git/' not found",
      'market_auth',
    ],
    ['fatal: unable to access: Could not resolve host: github.com', 'market_unreachable'],
    ['fatal: something else', 'market_failed'],
    ['', 'market_failed'],
  ])('%s is %s', (stderr, code) => {
    expect(codeOf(err(stderr))).toBe(code);
  });

  it('names the repo and the last line of git', () => {
    expect(messageOf(err('a\nfatal: bad\n'))).toBe('acme/tools: fatal: bad');
  });
});

describe('runGit', () => {
  it('runs git with the token only in its env, and the clone URL is github.com', async () => {
    const git = runGit({ ...process.env, GH_TOKEN: TOKEN });
    const res = await git(['config', '--get', 'http.https://github.com/.extraheader']);
    expect(res.stdout.trim()).toBe(`Authorization: Basic ${BASIC}`);
    expect(cloneUrl('acme/tools')).toBe('https://github.com/acme/tools.git');
  });

  it('a failed run is the code and redacted stderr; gitOk throws it', async () => {
    const git = runGit({ ...process.env, GH_TOKEN: TOKEN });
    const res = await git(['show', `HEAD:${TOKEN}`, '--git-dir=/nonexistent'], {
      GIT_DIR: '/nonexistent',
    });
    expect(res.code).not.toBe(0);
    expect(res.stderr).not.toContain(TOKEN);
    await expect(gitOk(git, 'acme/x', ['rev-parse', 'nope'], { GIT_DIR: '/x' })).rejects.toThrow(
      'acme/x:'
    );
  });

  it('git missing from the PATH says so', async () => {
    const res = await runGit({ PATH: '/nonexistent' })(['--version']);
    expect(res).toMatchObject({ code: 1, stderr: 'git is not on the PATH' });
  });
});
