import { expect } from 'vitest';
import type { NpmResult } from '../lib/npm/npm-cli.js';
import { runNpm } from '../lib/npm/npm-cli.js';

// The two outcomes of a git dependency under the build's pins: no third one is allowed.
export type GitOutcome = 'installed' | 'refused';

// An npm that knows allow-git (npm 12, late npm 11) refuses under the pin; an older one installs.
export const gitOutcome = async (): Promise<GitOutcome> => {
  const res = await runNpm(['config', 'get', 'allow-git'], { timeoutMs: 30_000 });
  expect(res.code, res.stderr).toBe(0);
  return res.stdout.trim().split('\n').pop() === 'undefined' ? 'installed' : 'refused';
};

export const outcomeOfBuild = async (build: Promise<void>): Promise<GitOutcome> => {
  try {
    await build;
    return 'installed';
  } catch (err) {
    expect(String(err)).toMatch(/EALLOWGIT/);
    return 'refused';
  }
};

export const outcomeOfStep = (res: NpmResult): GitOutcome => {
  if (res.code === 0) return 'installed';
  expect(`${res.stdout}\n${res.stderr}`).toMatch(/EALLOWGIT/);
  return 'refused';
};
