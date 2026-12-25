import { describe, expect } from 'vitest';
import { daemon, exec, row, urls, useDaemonStub } from '../../test/agent-daemon.js';
import { test } from '../../test/config-dir.js';

useDaemonStub();

const line = (id: string): string =>
  `${id}  memory/ask  completed  manual  fake  2026-03-04 05:06  1.5 s  Where is the backup of my notes?`;

describe('agent runs', () => {
  test('follows the cursor up to the limit; a line each and the count', async () => {
    const { out } = await exec(await daemon(), ['runs']);
    const want = [line('run_1'), line('run_2'), 'The latest 2 of 2 runs.', ''];
    expect(out.split('\n')).toEqual(want);
    expect(urls).toEqual(['/agent/_runs?limit=20', '/agent/_runs?limit=19&cursor=next']);
  });

  test('--limit stops and says how to get more; the title is cut to the width', async () => {
    const { out } = await exec(await daemon(), ['runs', '--limit', '1'], 80);
    const [first, footer] = out.split('\n');
    expect(first).toHaveLength(80);
    expect(first).toMatch(/\.\.\.$/);
    expect(footer).toBe('The latest 1 of 2 runs. More: --limit <n> or --all.');
  });

  test('a cut title keeps a whole emoji', async () => {
    const data = [row(1, { title: '\u{1F600}'.repeat(60) })];
    const port = await daemon(() => [200, { success: true, data, meta: {} }]);
    for (const width of [80, 81]) {
      const { out } = await exec(port, ['runs'], width);
      expect(out.split('\n')[0]).toMatch(/\u{1F600}\.\.\.$/u);
      expect(out).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    }
  });

  test('titles start in one column when the durations differ', async () => {
    const data = [row(1, { ms: 1500 }), row(2, { ms: 12_000 }), row(3, { ms: undefined })];
    const port = await daemon(() => [200, { success: true, data, meta: {} }]);
    const { out } = await exec(port, ['runs']);
    const starts = out
      .trimEnd()
      .split('\n')
      .map((text) => text.indexOf('Where'));
    expect(new Set(starts).size).toBe(1);
  });

  test('one agent, a status filter, --all and --json', async () => {
    const port = await daemon();
    await exec(port, ['runs', 'memory/ask', '--all']);
    expect(urls[0]).toBe('/agent/memory/ask/runs?limit=100');
    urls.length = 0;
    const got = await exec(port, ['runs', 'memory/ask', '--status', 'failed,expired', '--json']);
    expect(urls[0]).toBe('/agent/_runs?limit=20&status=failed%2Cexpired&agent=memory%2Fask');
    const meta = { nextCursor: null, total: 2 };
    expect(JSON.parse(got.out)).toMatchObject({ success: true, data: [{}, {}], meta });
  });

  test('no run is one sentence; a bad limit, a refusal and no runner have their codes', async () => {
    const none = await daemon(() => [200, { success: true, data: [], meta: {} }]);
    const empty = await exec(none, ['runs']);
    expect(empty).toMatchObject({ code: 0, out: 'No agent has run on this machine yet.\n' });
    expect((await exec(none, ['runs', '--status', 'failed'])).out).toBe('No run matches.\n');
    expect((await exec(none, ['runs', '--limit', '0'])).code).toBe(2);
    const bad = { success: false, error: { code: 'VALIDATION_ERROR', message: 'bad status' } };
    const refused = await exec(await daemon(() => [400, bad]), ['runs']);
    expect(refused).toMatchObject({ code: 2, err: 'bad status\n' });
    expect((await exec(await daemon(() => [404, {}]), ['runs'])).code).toBe(3);
  });
});
