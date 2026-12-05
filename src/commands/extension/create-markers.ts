import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OPEN = /^\s*<!-- part:([a-z+]+) -->\s*$/;
const CLOSE = /^\s*<!-- \/part:([a-z+]+) -->\s*$/;

// Marker pairs take whole lines; `a+b` keeps its block only when all named parts are kept. No nesting.
export const markParts = (text: string, kept: string[], all: string[], file: string): string => {
  const out: string[] = [];
  let open: { name: string; drop: boolean } | undefined;
  let marked = false;
  const fail = (why: string): never => {
    throw new Error(`${file}: ${why}`);
  };
  for (const line of text.split('\n')) {
    const start = OPEN.exec(line)?.[1];
    const end = CLOSE.exec(line)?.[1];
    if (start !== undefined) {
      if (open) fail(`part:${start} opens inside part:${open.name} (no nesting)`);
      const names = start.split('+');
      const unknown = names.find((name) => !all.includes(name));
      if (unknown) fail(`part:${start} names unknown part ${unknown}`);
      open = { name: start, drop: names.some((name) => !kept.includes(name)) };
      marked = true;
    } else if (end !== undefined) {
      if (open?.name !== end) fail(`/part:${end} has no matching part:${end}`);
      open = undefined;
    } else if (!open?.drop) out.push(line);
  }
  if (open) fail(`part:${open.name} is not closed`);
  return marked
    ? out
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/\n\n$/, '\n')
    : text;
};

// Every .md file of the new folder, so a marker error names the file.
export const markFolder = (dir: string, kept: string[], all: string[]): void => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) markFolder(path, kept, all);
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    const text = readFileSync(path, 'utf8');
    const next = markParts(text, kept, all, path);
    if (next !== text) writeFileSync(path, next);
  }
};
