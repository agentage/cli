import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// What the template has for a repo of its own: workflows, dependabot and the repo-class files.
const OWN_REPO = ['.github', '.repo-class', '.repo-doctor.yml'];

export const intoRefusal = (into: string, id: string): string => {
  if (!existsSync(into) || !statSync(into).isDirectory())
    return `--into ${into}: not a folder (the extensions folder of the shared repo)`;
  return existsSync(join(into, id)) ? `${join(into, id)} exists: pick another id or remove it` : '';
};

const git = (dir: string, ...args: string[]): string => {
  try {
    return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
  } catch {
    return '';
  }
};

// The shared repo: its GitHub owner/repo from origin, and where the folder sits in it.
const sharedRepo = (into: string, id: string): { slug: string; directory: string } | undefined => {
  const slug = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(
    git(into, 'remote', 'get-url', 'origin')
  )?.[1];
  return slug ? { slug, directory: `${git(into, 'rev-parse', '--show-prefix')}${id}` } : undefined;
};

// The shape of host-core, host-platform and examples: no repo files of its own, the repo points at the shared repo.
export const shapeShared = (dir: string, into: string, id: string): string | undefined => {
  for (const name of OWN_REPO) rmSync(join(dir, name), { recursive: true, force: true });
  const repo = sharedRepo(into, id);
  if (!repo)
    return ' package   no github origin found: set repository and bugs in package.json by hand';
  const file = join(dir, 'package.json');
  const pkg = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  pkg['repository'] = {
    type: 'git',
    url: `git+https://github.com/${repo.slug}.git`,
    directory: repo.directory,
  };
  pkg['bugs'] = { url: `https://github.com/${repo.slug}/issues` };
  writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
  return undefined;
};

// Root files the shared repo keeps for each extension; create never edits them.
export const rootEdits = (id: string): string[] => [
  ` root      edit in the shared repo root: ci.yml gets "${id}" in the MIN_EXECUTED map (start at 1)`,
  ` root      README.md and CLAUDE.md list ${id}; agentage/e2e extensions.json needs a row for ${id}`,
];
