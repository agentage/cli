import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const CI = join('.github', 'workflows', 'ci.yml');
const FLOOR = /MIN_EXECUTED: '\d+'/;

const LOWERED =
  " ci        MIN_EXECUTED is 1: after the first green run, set it to the gate's count";
const BY_HAND = ` ci        no MIN_EXECUTED line found in ${CI}: set it by hand to the gate's count`;

// The template's floor counts the gate's tests for all eight parts; a subset's count is unknown.
export const lowerFloor = (dir: string, kept: string[], all: number): string | undefined => {
  if (kept.length === all) return undefined;
  const file = join(dir, CI);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (!FLOOR.test(text)) return BY_HAND;
  writeFileSync(file, text.replace(FLOOR, "MIN_EXECUTED: '1'"));
  return LOWERED;
};
