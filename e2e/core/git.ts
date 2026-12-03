/**
 * `cli.git`: GitHub as one test sees it. Bare repos (`src/test/git-repos.ts`) behind a loopback
 * smart-HTTP server; each machine's own gitconfig sends `https://github.com/` there with
 * `insteadOf`, so the cli's one clone URL reaches them. Nothing reads the developer's git config.
 */
import {
  appendFileSync,
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { remotes } from '../../src/test/git-repos.js';
import { startGitServer, type GitRequest } from './git-server.js';

// A manifest entry: the id it lists and the folder copied to its path.
export interface Entry {
  id: string;
  folder: string;
}

export interface RepoSpec {
  // The manifest's `name`; the repo's own name when absent.
  name?: string;
  // The manifest file as written (`null`: none); else built from `name` and `extensions`.
  manifest?: string | null;
  // Path in the repo -> the id of a `source` copy, or an entry of its own.
  extensions?: Record<string, string | Entry>;
  files?: Record<string, string>;
  tags?: string[];
  // Answers 401 without this Basic credential.
  private?: { user: string; token: string };
  // Answers 403 to every request.
  forbidden?: boolean;
}

export interface GitRepo {
  // A new commit on main with these files (path -> text), then the tags; returns its sha.
  commit: (files: Record<string, string>, tags?: string[]) => string;
}

export interface SourceEdit {
  // Replaces fields of its package.json; an undefined value drops the field.
  package?: Record<string, unknown>;
  files?: Record<string, string>;
}

export interface TestGit {
  url: string;
  repo: (name: string, spec?: RepoSpec) => GitRepo;
  // fixtures/extension-source as extension `id`: package `@agentage/fixture-<id>`, command `<id>-shout`.
  source: (id: string, edit?: SourceEdit) => string;
  // Each request: its path, its status, and whether it carried an Authorization header.
  requests: () => GitRequest[];
}

const basic = (user: string, token: string): string =>
  Buffer.from(`${user}:${token}`).toString('base64');

const change = (dir: string, file: string, to: (text: string) => string): void =>
  writeFileSync(join(dir, file), to(readFileSync(join(dir, file), 'utf8')));

// The copy as extension `id`: its package name, its agentage.id, and command `<id>-shout`.
const rename = (dir: string, id: string): void => {
  if (id === 'source') return;
  change(dir, 'package.json', (t) =>
    t
      .replace('"source"', `"${id}"`)
      .replace('fixture-source', `fixture-${id}`)
      .replace('"shout"', `"${id}-shout"`)
  );
  change(dir, 'src/cli.js', (t) => t.replace('shout:', `'${id}-shout':`));
};

const edited = (dir: string, edit: SourceEdit): void => {
  change(dir, 'package.json', (t) =>
    JSON.stringify({ ...(JSON.parse(t) as object), ...edit.package }, null, 2)
  );
  for (const [path, text] of Object.entries(edit.files ?? {})) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
};

const sourceCopy = (scratch: string) => {
  let count = 0;
  return (id: string, edit: SourceEdit = {}): string => {
    const dir = join(scratch, `${id}-${++count}`);
    cpSync(join(process.cwd(), 'fixtures', 'extension-source'), dir, { recursive: true });
    rename(dir, id);
    edited(dir, edit);
    return dir;
  };
};

const manifestOf = (name: string, spec: RepoSpec): string | null => {
  if (spec.manifest !== undefined) return spec.manifest;
  const entries = Object.entries(spec.extensions ?? {});
  const listed = entries.map(([path, e]) => ({ id: typeof e === 'string' ? e : e.id, path }));
  return JSON.stringify({ version: 1, name: spec.name ?? name.split('/')[1], extensions: listed });
};

type Repos = ReturnType<typeof remotes>;
type Server = Awaited<ReturnType<typeof startGitServer>>;

// Pushes the spec's first commit; the repo answers only its credential when private.
const repoOf =
  (repos: Repos, server: Server, source: TestGit['source']) =>
  (name: string, spec: RepoSpec = {}): GitRepo => {
    if (spec.private)
      server.locked.set(name.toLowerCase(), basic(spec.private.user, spec.private.token));
    if (spec.forbidden) server.forbidden.add(name.toLowerCase());
    for (const [path, e] of Object.entries(spec.extensions ?? {}))
      repos.copy(name, typeof e === 'string' ? source(e) : e.folder, path);
    const manifest = manifestOf(name, spec);
    const files = { ...(manifest !== null && { 'agentage-market.json': manifest }), ...spec.files };
    repos.commit(name, files, spec.tags);
    return { commit: (more, tags) => repos.commit(name, more, tags) };
  };

export const startTestGit = async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'agentage-e2e-git-'));
  const repos = remotes();
  const server = await startGitServer(join(repos.root, 'remotes'));
  const source = sourceCopy(scratch);
  const repo = repoOf(repos, server, source);
  const git: TestGit = { url: server.url, repo, source, requests: () => [...server.requests] };
  const close = async (): Promise<void> => {
    await server.close();
    rmSync(scratch, { recursive: true, force: true });
    rmSync(repos.root, { recursive: true, force: true });
  };
  return { git, close };
};

// Git sees only the machine's file: no system config, no developer's helper, askpass or token.
const UNSET = [
  'GIT_ASKPASS',
  'SSH_ASKPASS',
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'XDG_CONFIG_HOME',
  'GIT_CONFIG_COUNT',
  'GIT_CONFIG_PARAMETERS',
];

// The machine's own gitconfig, outside its HOME; `credential` adds a helper for the server.
export const machineGit = (git: TestGit, scratch: string) => {
  const config = join(scratch, 'gitconfig');
  writeFileSync(config, `[url "${git.url}/"]\n\tinsteadOf = https://github.com/\n`);
  const credential = (user: string, token: string): void => {
    const helper = join(scratch, 'git-credential-test');
    const answer = `printf 'username=${user}\\npassword=${token}\\n'`;
    writeFileSync(helper, `#!/bin/sh\ntest "$1" = get && ${answer}\n`);
    chmodSync(helper, 0o700);
    appendFileSync(config, `[credential "${git.url}"]\n\thelper = ${helper}\n`);
  };
  const unset = Object.fromEntries(UNSET.map((k) => [k, undefined]));
  const env: NodeJS.ProcessEnv = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', ...unset };
  return { env, git: { ...git, credential } };
};

export type MachineGit = ReturnType<typeof machineGit>['git'];
