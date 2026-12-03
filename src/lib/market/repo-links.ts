import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { oneLine } from './repo-text.js';

const inside = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

// The kernel's answer: Node's JS realpathSync folds `..` after a link as text.
const landsInside = (realRoot: string, path: string): boolean => {
  try {
    return inside(realRoot, realpathSync.native(path));
  } catch {
    return false;
  }
};

// A link that escapes; `shown` is its path for a message, never empty.
export interface EscapingLink {
  shown: string;
}

const walk = (root: string, realRoot: string, dir: string): string | null => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() && !landsInside(realRoot, path)) return relative(root, path);
    const deeper = stat.isDirectory() ? walk(root, realRoot, path) : null;
    if (deeper !== null) return deeper;
  }
  return null;
};

// The first symlink that resolves outside the folder, or not at all (dangling, a loop).
export const escapingLink = (root: string): EscapingLink | null => {
  const path = walk(root, realpathSync.native(root), root);
  if (path === null) return null;
  return { shown: oneLine(path, 400) || '(a name of control characters only)' };
};
