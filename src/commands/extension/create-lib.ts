import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const LIB = join('src', 'lib');
const CODE = /\.(?:[cm]?[jt]sx?)$/;
const TEST = /^(.*)\.(?:test|spec)(\.[cm]?[jt]sx?)$/;
const SKIP = new Set(['node_modules', '.git', 'dist', 'coverage']);
// from '..', import '..', import('..'), require('..'), vi.mock('..')
const SPEC =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|\bmock\s*\(\s*)(['"])(\.{1,2}\/[^'"]*|\.{1,2})\1/g;

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (SKIP.has(entry.name)) return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : CODE.test(entry.name) ? [path] : [];
  });

// `./a.js` names a.ts, a.tsx or a/index.ts in a nodenext repo.
const target = (from: string, spec: string, files: Set<string>): string | undefined => {
  const base = resolve(dirname(from), spec);
  const bare = base.replace(/\.[cm]?js$/, '');
  return [base, ...['.ts', '.tsx', '.mts', '.cts'].map((ext) => bare + ext)]
    .concat(['.ts', '.tsx'].map((ext) => join(base, `index${ext}`)))
    .find((path) => files.has(path));
};

const importsOf = (file: string, files: Set<string>): string[] =>
  [...readFileSync(file, 'utf8').matchAll(SPEC)].flatMap(
    (m) => target(file, m[2] ?? '', files) ?? []
  );

// Every file outside src/lib is a root; a lib test is no root, it goes with the file it tests.
const reachable = (files: Set<string>, lib: string): Set<string> => {
  const seen = new Set<string>();
  const todo = [...files].filter((path) => !path.startsWith(lib));
  for (let path = todo.pop(); path; path = todo.pop()) {
    if (seen.has(path)) continue;
    seen.add(path);
    todo.push(...importsOf(path, files));
  }
  return seen;
};

const emptyDirs = (dir: string): void => {
  for (const entry of readdirSync(dir, { withFileTypes: true }))
    if (entry.isDirectory()) emptyDirs(join(dir, entry.name));
  if (readdirSync(dir).length === 0) rmdirSync(dir);
};

// Removes the src/lib files (and their tests) that no kept file imports, so no dead file lowers the coverage.
export const pruneLib = (dir: string): string[] => {
  const lib = `${resolve(dir, LIB)}/`;
  if (!existsSync(lib)) return [];
  const files = new Set(walk(resolve(dir)));
  const used = reachable(files, lib);
  const inLib = [...files].filter((path) => path.startsWith(lib));
  const dead = inLib.filter((path) => !TEST.test(path) && !used.has(path));
  const gone = new Set(dead.map((path) => path.replace(CODE, '')));
  const tests = inLib.filter((path) => gone.has(TEST.exec(path)?.[1] ?? '\0'));
  for (const path of [...dead, ...tests]) rmSync(path, { force: true });
  emptyDirs(lib);
  return [...dead, ...tests].map((path) => relative(resolve(dir), path));
};
