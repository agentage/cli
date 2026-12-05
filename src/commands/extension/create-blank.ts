import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { CliError } from '../../lib/json-output.js';

export const BLANK = 'blank';
const REMOVE = 'remove.json';

const inside = (dir: string, path: string): boolean => {
  const rel = relative(resolve(dir), resolve(dir, path));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(path) && !isAbsolute(rel);
};

// A JSON list of template paths; an unreadable list or a path outside the folder stops the run.
const removals = (overlay: string): string[] => {
  const file = join(overlay, REMOVE);
  if (!existsSync(file)) return [];
  const list: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(list) || list.some((item) => typeof item !== 'string'))
    throw new Error(`${BLANK}/${REMOVE}: expected a list of paths`);
  return list as string[];
};

// Runs first: blank/ is a template overlay, never part of the extension that is made.
export const applyBlank = (dir: string, blank: boolean | undefined): void => {
  const overlay = join(dir, BLANK);
  const found = existsSync(overlay);
  if (blank && !found)
    throw new CliError('invalid_argument', '--blank: this template has no blank variant');
  if (blank) {
    for (const path of removals(overlay)) {
      if (!inside(dir, path))
        throw new Error(`${BLANK}/${REMOVE}: ${path} is outside the template`);
      rmSync(join(dir, path), { recursive: true, force: true });
    }
    rmSync(join(overlay, REMOVE), { force: true });
    cpSync(overlay, dir, { recursive: true, force: true });
  }
  rmSync(overlay, { recursive: true, force: true });
};
