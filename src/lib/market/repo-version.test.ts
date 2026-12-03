import { describe, expect, it } from 'vitest';
import { newestRef, parseRepoVersion, repoVersion } from './repo-version.js';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);
const D = 'd'.repeat(40);

const ls = (...lines: [string, string][]): string =>
  ['ref: refs/heads/main\tHEAD', ...lines.map(([sha, ref]) => `${sha}\t${ref}`)].join('\n');

describe('newestRef', () => {
  it('takes the newest release tag by semver, not by text', () => {
    const out = ls([A, 'HEAD'], [B, 'refs/tags/v1.9.0'], [C, 'refs/tags/v1.10.0']);
    expect(newestRef(out)).toEqual({ ref: 'refs/tags/v1.10.0', sha: C });
  });

  it("an annotated tag's peeled line names its commit", () => {
    const out = ls([A, 'HEAD'], [B, 'refs/tags/v2.0.0'], [D, 'refs/tags/v2.0.0^{}']);
    expect(newestRef(out)).toEqual({ ref: 'refs/tags/v2.0.0', sha: D });
  });

  it('a prerelease or another tag is not a release; with none, HEAD', () => {
    const out = ls([A, 'HEAD'], [B, 'refs/tags/v3.0.0-beta.1'], [C, 'refs/tags/latest']);
    expect(newestRef(out)).toEqual({ ref: 'HEAD', sha: A });
  });

  it('an empty repo has neither', () => {
    expect(newestRef('')).toBeNull();
  });
});

describe('repoVersion', () => {
  it('carries the market and the commit in the build part, and reads back', () => {
    const version = repoVersion('1.2.0', 'acme', A);
    expect(version).toBe(`1.2.0+acme.${A}`);
    expect(parseRepoVersion(version)).toEqual({ version: '1.2.0', market: 'acme', commit: A });
    expect(parseRepoVersion(`1.0.0-rc.1+my-market.${B}`)?.version).toBe('1.0.0-rc.1');
  });

  it('a plain version, a short commit or a dist-tag is no repo version', () => {
    for (const text of ['1.2.0', `1.2.0+acme.${A.slice(0, 12)}`, 'latest', `1.2.0+Acme.${A}`])
      expect(parseRepoVersion(text)).toBeNull();
  });
});
