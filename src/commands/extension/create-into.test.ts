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
import { runExtensionCreate } from './create.js';

let root = '';
const home = process.cwd();
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'agentage-create-into-'));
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
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });

const TEMPLATE = {
  'package.json': JSON.stringify({
    name: '@agentage/extension-template',
    repository: { type: 'git', url: 'git+https://github.com/agentage/extension-template.git' },
    bugs: { url: 'https://github.com/agentage/extension-template/issues' },
    agentage: { id: 'template', parts: { api: true } },
  }),
  'src/api/index.ts': 'export const x = 1;\n',
  LICENSE: 'MIT\n',
  '.gitignore': 'node_modules/\n',
  '.repo-class': 'extension\n',
  '.repo-doctor.yml': 'class: extension\n',
  '.github/workflows/ci.yml': "MIN_EXECUTED: '25'\n",
  '.github/workflows/release.yml': 'name: Release\n',
  '.github/dependabot.yml': 'version: 2\n',
};

const templateUrl = (): string => {
  const src = join(root, 'tpl');
  put(src, TEMPLATE);
  git(src, 'init', '-q', '-b', 'master');
  git(src, 'add', '.');
  git(src, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 't');
  return `file://${src}`;
};

// A shared repo: a git checkout with a GitHub origin and an extensions/ folder.
const shared = (origin?: string): string => {
  const repo = join(root, 'shared');
  put(repo, { 'extensions/logs/package.json': '{}', '.github/workflows/ci.yml': 'root\n' });
  git(repo, 'init', '-q', '-b', 'master');
  if (origin) git(repo, 'remote', 'add', 'origin', origin);
  return join(repo, 'extensions');
};

const run = (url: string, into: string, id = 'market') =>
  output(() =>
    runExtensionCreate(
      { id, parts: ['api'], from: 'acme/old-template', into, install: false, yes: true },
      () => url,
      async () => ({ installed: null, url: null })
    )
  );
const pkg = (into: string) =>
  JSON.parse(readFileSync(join(into, 'market/package.json'), 'utf8')) as Record<string, unknown>;

describe('extension create --into', () => {
  test.for([
    ['https', 'https://github.com/acme/shared.git'],
    ['ssh', 'git@github.com:acme/shared.git'],
  ])('writes <dir>/<id> with no repo files and the %s origin as the repo', async ([, origin]) => {
    const into = shared(origin);
    const printed = await run(templateUrl(), into);
    expect(printed.error).toBeNull();
    const made = join(into, 'market');
    for (const gone of ['.github', '.repo-class', '.repo-doctor.yml'])
      expect(existsSync(join(made, gone))).toBe(false);
    expect(readdirSync(made).sort()).toEqual(['.gitignore', 'LICENSE', 'package.json', 'src']);
    expect(readdirSync(into).sort()).toEqual(['logs', 'market']);
    expect(pkg(into)).toMatchObject({
      name: '@agentage/extension-market',
      repository: {
        type: 'git',
        url: 'git+https://github.com/acme/shared.git',
        directory: 'extensions/market',
      },
      bugs: { url: 'https://github.com/acme/shared/issues' },
    });
  });

  test('prints the root edits and leaves the root files as they are', async () => {
    const into = shared('https://github.com/acme/shared.git');
    const printed = await run(templateUrl(), into);
    expect(printed.lines.filter((line) => line.startsWith(' root'))).toHaveLength(2);
    expect(printed.lines.join('\n')).toContain('MIN_EXECUTED');
    expect(printed.lines.join('\n')).toContain(`cd ${join(into, 'market')} && npm ci`);
    expect(readFileSync(join(into, '../.github/workflows/ci.yml'), 'utf8')).toBe('root\n');
  });

  test('no github origin: the repo files are still gone, and it says what to set by hand', async () => {
    const into = shared();
    const printed = await run(templateUrl(), into);
    expect(printed.lines.join('\n')).toContain('set repository and bugs in package.json by hand');
    expect(existsSync(join(into, 'market/.github'))).toBe(false);
  });

  test('refuses an existing target and a missing folder; nothing changes', async () => {
    const into = shared('https://github.com/acme/shared.git');
    const url = templateUrl();
    expect((await run(url, into, 'logs')).error).toMatch(/logs exists/);
    expect((await run(url, join(root, 'nope'))).error).toMatch(/--into .*nope: not a folder/);
    expect(readdirSync(into)).toEqual(['logs']);
  });
});
