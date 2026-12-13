import { describe, expect, it } from 'vitest';
import { digestOf, installationsOf } from './installations.js';

const row = (id: string, source: string, state: string, version = '1.0.0') => ({
  id,
  version,
  source,
  state,
});

describe('the installations list of a machine', () => {
  it('maps a market row to release and a folder row to dev, and sends no path', () => {
    const list = installationsOf([
      row('b', '/home/me/work/b', 'running'),
      row('a', 'market', 'running'),
    ]);
    expect(list).toEqual([
      { id: 'a', version: '1.0.0', mode: 'release', state: 'running' },
      { id: 'b', version: '1.0.0', mode: 'dev', state: 'running' },
    ]);
    expect(JSON.stringify(list)).not.toContain('/home');
  });

  it.each([
    ['running', 'running'],
    ['starting', 'running'],
    ['failed', 'failed'],
    ['disabled', 'stopped'],
    ['stopped', 'stopped'],
  ])('daemon state %s is %s', (daemon, reported) => {
    expect(installationsOf([row('a', 'market', daemon)])[0]?.state).toBe(reported);
  });

  it('keeps each id once, drops a row with no version, cuts a version to 64, caps at 256', () => {
    expect(installationsOf([row('a', 'market', 'running'), row('a', 'x', 'failed')])).toHaveLength(
      1
    );
    expect(installationsOf([row('a', 'market', 'running', '')])).toEqual([]);
    expect(
      installationsOf([row('a', 'market', 'running', 'v'.repeat(80))])[0]?.version
    ).toHaveLength(64);
    const many = Array.from({ length: 300 }, (_, i) => row(`e${i}`, 'market', 'running'));
    expect(installationsOf(many)).toHaveLength(256);
  });

  it('the digest changes with a state and not with the row order', () => {
    const a = installationsOf([row('a', 'market', 'running'), row('b', 'market', 'running')]);
    const same = installationsOf([row('b', 'market', 'running'), row('a', 'market', 'running')]);
    const down = installationsOf([row('a', 'market', 'failed'), row('b', 'market', 'running')]);
    expect(digestOf(a)).toBe(digestOf(same));
    expect(digestOf(a)).not.toBe(digestOf(down));
  });
});
