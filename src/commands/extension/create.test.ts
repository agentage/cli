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
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { output, test } from '../../test/config-dir.js';
import { PARTS, runExtensionCreate } from './create.js';

const CODE_PARTS = ['pages', 'ui', 'api', 'mcp', 'worker', 'cli'];
const MANIFEST = {
  name: '@agentage/extension-template',
  version: '0.1.0',
  dependencies: { '@agentage/extension': '^0.5.0' },
  agentage: {
    id: 'template',
    parts: {
      pages: true,
      ui: true,
      api: true,
      mcp: true,
      worker: true,
      cli: true,
      app: true,
      store: 'postgres',
    },
    app: { title: 'template', icon: 'box', order: 50 },
    commands: [{ name: 'ping', summary: 'answer pong' }],
    settings: { 'mcp.listing': { type: 'string', default: 'open' } },
  },
};

const LOCK = {
  name: '@agentage/extension-template',
  packages: {
    '': { name: '@agentage/extension-template' },
    'node_modules/@babel/template': { version: '7.27.2' },
  },
};

// A repo shaped like the template manifest of sheet C2, committed, cloned over file://.
const templateRepo = (root: string): string => {
  const repo = join(root, 'extension-template-src');
  const put = (path: string, text: string | Buffer) => {
    mkdirSync(join(repo, path, '..'), { recursive: true });
    writeFileSync(join(repo, path), text);
  };
  put('package.json', JSON.stringify(MANIFEST, null, 2));
  for (const part of CODE_PARTS) {
    put(`src/${part}/index.ts`, `export const create = () => '${part}';\n`);
    put(`src/${part}/index.test.ts`, `// ${part} test\n`);
  }
  put('src/worker/index.ts', "import '../lib/worker-only.js';\n");
  put('src/api/index.ts', "import '../lib/api-only.js';\n");
  put('src/lib/worker-only.ts', 'export {};\n');
  put('src/lib/worker-only.test.ts', "import './worker-only.js';\n");
  put('src/lib/api-only.ts', 'export {};\n');
  put('src/app/index.tsx', 'export default () => null;\n');
  put('src/app-part.test.tsx', '// app test\n');
  put('migrations/001-ping.sql', 'select 1;\n');
  put('seeds/001-hello.sql', 'select 1;\n');
  put('template.mcpc.json', '{ "name": "agentage-template", "tool": "template_echo" }\n');
  put('openapi.json', '{ "title": "template", "pat": ["template:read"] }\n');
  put('CLAUDE.md', '# extension-template\nhost `template.next.agentage.io`, templates stay\n');
  put('package-lock.json', JSON.stringify(LOCK, null, 2));
  put('.github/workflows/ci.yml', "        env:\n          MIN_EXECUTED: '25'\n");
  put('logo.png', Buffer.from([0, 116, 101, 109, 112, 108, 97, 116, 101]));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  git('init', '-q', '-b', 'master');
  git('add', '.');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'template');
  return `file://${repo}`;
};

let root = '';
let url = '';
const home = process.cwd();
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'agentage-create-'));
  url = templateRepo(root);
  process.chdir(root);
});
afterEach(() => {
  vi.unstubAllEnvs();
  process.chdir(home);
  rmSync(root, { recursive: true, force: true });
});

// A terminal whose user answers y to the --from notice.
const YES = { isTTY: true, prompt: async () => 'y' };
const afterCalls: [string, boolean][] = [];
const scaffoldOnly = async (dir: string, install: boolean) => {
  afterCalls.push([dir, install]);
  return { installed: null, url: null };
};

// The old repo with the template at its root; create-kit.test.ts has the kit's template/ folder.
const OLD = 'acme/old-template';
const create = (id: string, parts: string[] = [], from = OLD) =>
  output(() => runExtensionCreate({ id, parts, from }, () => url, scaffoldOnly, YES));
const read = (path: string) => readFileSync(join(root, 'extension-market', path), 'utf8');
const manifest = () => JSON.parse(read('package.json')) as typeof MANIFEST;

describe('extension create', () => {
  test('--json answers with the id, folder, template and kept parts; a bad id has the code invalid_argument', async () => {
    const result = await runExtensionCreate(
      { id: 'market', parts: ['api'], from: OLD, json: true, install: false, yes: true },
      () => url,
      scaffoldOnly
    );
    expect(result).toEqual({
      id: 'market',
      dir: 'extension-market',
      from: 'acme/old-template',
      kept: ['api'],
      installed: null,
      url: null,
    });
    expect(afterCalls.at(-1)).toEqual(['extension-market', false]);
    const bad = await create('Bad');
    expect(bad.code).toBe('invalid_argument');
  });

  test('--no-install prints npm ci before up; an install does not', async () => {
    const next = (lines: string[]) => lines.find((line) => line.startsWith(' next'));
    const run = (install: boolean) =>
      output(() =>
        runExtensionCreate(
          { id: 'market', parts: ['api'], from: OLD, install },
          () => url,
          scaffoldOnly,
          YES
        )
      );
    expect(next((await run(false)).lines)).toBe(
      ' next      cd extension-market && npm ci && npx agentage extension up'
    );
    rmSync(join(root, 'extension-market'), { recursive: true, force: true });
    expect(next((await run(true)).lines)).toBe(
      ' next      cd extension-market && npx agentage extension up'
    );
  });

  test('prints the host address from the site that env sets', async () => {
    vi.stubEnv('AGENTAGE_SITE_FQDN', 'spare.example.org');
    const printed = await create('market', ['api']);
    expect(printed.lines).toContain(' id        market  ·  host market.spare.example.org');
  });

  test.for([
    [['api,mcp'], ['api', 'mcp']],
    [
      ['api', 'mcp'],
      ['api', 'mcp'],
    ],
    [
      ['api,', 'mcp'],
      ['api', 'mcp'],
    ],
    [['api mcp,api'], ['api', 'mcp']],
  ])('accepts parts as %j', async ([given, kept]) => {
    const printed = await create('market', given);
    expect(printed.error).toBeNull();
    expect(printed.lines).toContain(` kept      ${kept?.join(', ')}`);
  });

  test('prints the contract file only when the mcp part is kept', async () => {
    const without = await create('market', ['api']);
    expect(without.lines.join('\n')).not.toContain('contract');
    expect(without.lines).toContain(` folder    ${resolve('extension-market')}`);
    rmSync(join(root, 'extension-market'), { recursive: true, force: true });
    expect((await create('market', ['mcp'])).lines.join('\n')).toContain(
      'contract market.mcpc.json'
    );
  });

  test('keeps the named parts only: their folders, tests and manifest keys', async () => {
    vi.stubEnv('AGENTAGE_SITE_FQDN', '');
    const printed = await create('market', ['mcp', 'api']);
    expect(printed.error).toBeNull();
    expect(printed.lines).toEqual([
      ' template  acme/old-template (default branch, kit 0.5.0)',
      ' kept      mcp, api',
      ` folder    ${resolve('extension-market')}`,
      ' id        market  ·  host market on your site (set AGENTAGE_SITE_FQDN to print its address)  ·  contract market.mcpc.json',
      ' next      cd extension-market && npx agentage extension up',
      " ci        MIN_EXECUTED is 1: after the first green run, set it to the gate's count",
    ]);
    expect(read('.github/workflows/ci.yml')).toContain("MIN_EXECUTED: '1'\n");
    const { agentage } = manifest();
    expect(agentage.parts).toEqual({ api: true, mcp: true });
    expect(agentage).not.toHaveProperty('commands');
    expect(agentage.settings).toEqual(MANIFEST.agentage.settings);
    for (const part of CODE_PARTS)
      expect(existsSync(join(root, 'extension-market/src', part, 'index.test.ts'))).toBe(
        ['mcp', 'api'].includes(part)
      );
    for (const dir of ['migrations', 'seeds', '.git'])
      expect(existsSync(join(root, 'extension-market', dir))).toBe(false);
  });

  test('--blank changes nothing: the template is already blank', async () => {
    const tree = (dir: string) => readdirSync(dir, { recursive: true }).sort();
    const make = (blank?: boolean) =>
      output(() =>
        runExtensionCreate(
          { id: 'market', parts: ['api'], from: OLD, blank },
          () => url,
          scaffoldOnly,
          YES
        )
      );
    expect((await make()).error).toBeNull();
    const plain = tree(join(root, 'extension-market'));
    rmSync(join(root, 'extension-market'), { recursive: true, force: true });
    expect((await make(true)).error).toBeNull();
    expect(tree(join(root, 'extension-market'))).toEqual(plain);
  });

  test('a src/lib file that no kept part imports goes with its test', async () => {
    expect((await create('market', ['api'])).error).toBeNull();
    expect(existsSync(join(root, 'extension-market/src/lib/api-only.ts'))).toBe(true);
    for (const gone of ['worker-only.ts', 'worker-only.test.ts'])
      expect(existsSync(join(root, 'extension-market/src/lib', gone))).toBe(false);
  });

  test('the app part is a part name: dropped with its folder, test and nav row, or kept', async () => {
    expect((await create('market', ['api'])).error).toBeNull();
    expect(manifest().agentage).not.toHaveProperty('app');
    for (const gone of ['src/app', 'src/app-part.test.tsx'])
      expect(existsSync(join(root, 'extension-market', gone))).toBe(false);
    rmSync(join(root, 'extension-market'), { recursive: true, force: true });
    expect((await create('market', ['api', 'app'])).error).toBeNull();
    expect(manifest().agentage.parts).toEqual({ api: true, app: true });
    expect(manifest().agentage.app).toEqual({ ...MANIFEST.agentage.app, title: 'market' });
    expect(existsSync(join(root, 'extension-market/src/app/index.tsx'))).toBe(true);
  });

  test('a subset whose ci.yml has no quoted MIN_EXECUTED line says to set it by hand', async () => {
    const src = url.slice('file://'.length);
    const unquoted = '        env:\n          MIN_EXECUTED: 25\n';
    writeFileSync(join(src, '.github/workflows/ci.yml'), unquoted);
    execFileSync('git', [
      '-C',
      src,
      '-c',
      'user.email=t@t',
      '-c',
      'user.name=t',
      'commit',
      '-qam',
      'x',
    ]);
    const printed = await create('market', ['api']);
    expect(printed.error).toBeNull();
    expect(printed.lines.at(-1)).toBe(
      " ci        no MIN_EXECUTED line found in .github/workflows/ci.yml: set it by hand to the gate's count"
    );
    expect(read('.github/workflows/ci.yml')).toBe(unquoted);
  });

  test('no parts keeps all eight, the store with its migrations and seeds', async () => {
    const printed = await create('market');
    expect(printed.lines[1]).toBe(` kept      ${PARTS.join(', ')}`);
    expect(printed.lines).toHaveLength(5);
    expect(read('.github/workflows/ci.yml')).toContain("MIN_EXECUTED: '25'\n");
    expect(manifest().agentage.parts).toEqual(MANIFEST.agentage.parts);
    expect(manifest().agentage.commands).toEqual(MANIFEST.agentage.commands);
    expect(read('migrations/001-ping.sql')).toBe('select 1;\n');
    expect(read('seeds/001-hello.sql')).toBe('select 1;\n');
  });

  test.each([
    [['mcp'], [false, true]],
    [['api'], [true, false]],
  ])('a contract file goes with its dropped part: keep %j', async (parts, [api, mcp]) => {
    await create('market', parts);
    const has = (file: string) => existsSync(join(root, 'extension-market', file));
    expect([has('openapi.json'), has('market.mcpc.json'), has('template.mcpc.json')]).toEqual([
      api,
      mcp,
      false,
    ]);
  });

  test('dropping mcp drops its listing setting', async () => {
    await create('market', ['api']);
    expect(manifest().agentage.settings).toEqual({});
  });

  test('rewrites the id, package name, host and contract file name from template', async () => {
    const printed = await create('market', ['mcp', 'api'], 'someone/their-template');
    expect(printed.lines[0]).toBe(' template  someone/their-template (default branch, kit 0.5.0)');
    expect(manifest()).toMatchObject({
      name: '@agentage/extension-market',
      agentage: { id: 'market' },
    });
    expect(read('market.mcpc.json')).toContain('"agentage-market", "tool": "market_echo"');
    expect(existsSync(join(root, 'extension-market/template.mcpc.json'))).toBe(false);
    expect(read('openapi.json')).toBe('{ "title": "market", "pat": ["market:read"] }\n');
    expect(read('CLAUDE.md')).toBe(
      '# extension-market\nhost `market.next.agentage.io`, templates stay\n'
    );
    expect(readFileSync(join(root, 'extension-market/logo.png')).subarray(1).toString()).toBe(
      'template'
    );
  });

  test('the lock keeps its template packages and takes the new name', async () => {
    await create('market', ['api']);
    const lock = JSON.parse(read('package-lock.json')) as typeof LOCK;
    expect(lock.name).toBe('@agentage/extension-market');
    expect(lock.packages['']).toEqual({ name: '@agentage/extension-market' });
    expect(lock.packages).toHaveProperty(['node_modules/@babel/template']);
  });

  test('a template repo that is not there fails with its name, no folder left', async () => {
    const printed = await output(() =>
      runExtensionCreate(
        { id: 'market', parts: [], from: 'x/none' },
        () => `file://${root}/none`,
        scaffoldOnly,
        YES
      )
    );
    expect(printed.error).toMatch(/^cannot clone template x\/none: fatal: .*none/);
    expect(existsSync(join(root, 'extension-market'))).toBe(false);
  });

  test('a clone that fails after it made the folder leaves no folder', async () => {
    const bin = join(root, 'bin');
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'git'),
      '#!/bin/sh\nfor a; do last=$a; done\nmkdir -p "$last"\nexit 1\n',
      {
        mode: 0o755,
      }
    );
    const path = process.env['PATH'];
    process.env['PATH'] = `${bin}:${path ?? ''}`;
    try {
      expect((await create('market')).error).toMatch(/^cannot clone template /);
    } finally {
      process.env['PATH'] = path;
    }
    expect(existsSync(join(root, 'extension-market'))).toBe(false);
  });

  test('a clone that is not a template fails with one line and leaves no folder, so a re-run works', async () => {
    rmSync(join(url.slice('file://'.length), 'package.json'));
    execFileSync('git', ['-C', url.slice('file://'.length), 'commit', '-qam', 'x'], {
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@t',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@t',
      },
    });
    const { error } = await create('market');
    expect(existsSync(join(root, 'extension-market'))).toBe(false);
    expect(error).toMatch(/^template acme\/old-template: ENOENT/);
  });

  test.each([
    [
      'market',
      ['mcp', 'db'],
      'unknown part db: one of pages, ui, api, mcp, worker, store, cli, app',
    ],
    ['api', ['api'], 'id api is a part name: pick another id'],
    ['../x', [], 'id ../x: lowercase letters, digits and -, starting with a letter'],
    ['m$&', [], 'id m$&: lowercase letters, digits and -, starting with a letter'],
    ['market', ['cli'], 'an extension needs at least one of pages, ui, api, mcp'],
    ['market', ['store'], 'an extension needs at least one of pages, ui, api, mcp'],
    ['market', ['cli', 'store'], 'an extension needs at least one of pages, ui, api, mcp'],
  ])('refuses %s %j before cloning', async (id, parts, message) => {
    expect((await create(id, parts)).error).toBe(message);
    expect(existsSync(join(root, `extension-${id}`))).toBe(false);
  });

  test.for([
    '../../x',
    'a/b#--upload-pack=x',
    'a/b#x/../y',
    'a/b#',
    'a/b:../x',
    'a/b:/x',
    'a/b:-x',
    'a/b:x:y',
    'a/b:x/',
    'a/b:x/..',
  ])('refuses a --from %s that is not owner/repo[#branch][:folder]', async (from) => {
    expect((await create('market', [], from)).error).toBe(
      `--from ${from}: owner/repo, owner/repo#branch, either with :folder`
    );
  });

  test('--from owner/repo#branch clones that branch of the repo', async () => {
    const repo = url.replace('file://', '');
    execFileSync('git', ['-C', repo, 'checkout', '-q', '-b', 'feature/kit']);
    writeFileSync(join(repo, 'branch.txt'), 'kit');
    execFileSync('git', ['-C', repo, 'add', '.']);
    execFileSync('git', [
      '-C',
      repo,
      '-c',
      'user.email=t@t',
      '-c',
      'user.name=t',
      'commit',
      '-q',
      '-m',
      'b',
    ]);
    execFileSync('git', ['-C', repo, 'checkout', '-q', '-']);
    const asked: string[] = [];
    const printed = await output(() =>
      runExtensionCreate(
        { id: 'market', parts: [], from: 'x/y#feature/kit' },
        (from) => (asked.push(from), url),
        scaffoldOnly,
        YES
      )
    );
    expect(printed.error).toBeNull();
    expect(asked).toEqual(['x/y']);
    expect(read('branch.txt')).toBe('kit');
  });

  test('refuses an existing folder and leaves it as it was', async () => {
    mkdirSync(join(root, 'extension-market'));
    writeFileSync(join(root, 'extension-market', 'mine.txt'), 'mine');
    expect((await create('market')).error).toBe(
      'extension-market exists: pick another id or remove it'
    );
    expect(read('mine.txt')).toBe('mine');
  });
});
