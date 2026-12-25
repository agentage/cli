import { describe, expect } from 'vitest';
import {
  answer,
  daemon,
  exec,
  FRAMES,
  urls,
  useDaemonStub,
  type Reply,
} from '../../test/agent-daemon.js';
import { test } from '../../test/config-dir.js';

useDaemonStub();

describe('agent show', () => {
  test('a refusal of the run, or an answer with no envelope or no stream, is an error', async () => {
    const gone = { success: false, error: { code: 'RUN_NOT_FOUND', message: 'gone' } };
    const detail =
      (status: number, body: unknown): Reply =>
      (url) =>
        url.pathname.endsWith('/_runs') ? answer(url) : [status, body];
    const got = await exec(await daemon(detail(404, gone)), ['show', 'run_1']);
    expect(got).toMatchObject({ code: 2, err: 'gone\n' });
    const bare = await exec(await daemon(detail(200, {})), ['show', 'run_1']);
    expect(bare.code).toBe(3);
    const plain = await exec(await daemon(detail(200, { success: true })), ['runs', 'memory/ask']);
    expect(plain.code).toBe(0);
  });

  test('an answer with no run, or a stream with no end, is an error', async () => {
    const detail: Reply = (url) =>
      url.pathname.endsWith('/_runs') ? answer(url) : [200, { success: true }];
    const none = await exec(await daemon(detail), ['show', 'run_1']);
    expect(none.code).toBe(3);
    expect(none.err).toContain('gave no run');
    const cut = await exec(await daemon(answer, FRAMES.slice(0, 3)), ['show', 'run_2']);
    expect(cut).toMatchObject({ code: 1, err: 'the stream ended before the run did\n' });
  });

  test('finds the run on a later page; the header, then the transcript', async () => {
    const { code, out } = await exec(await daemon(), ['show', 'run_2']);
    expect(code).toBe(0);
    expect(out.split('\n')).toEqual([
      'run_2  memory/ask  expired',
      '  where:    local',
      '  model:    fake small',
      '  started:  2026-03-04 05:06',
      '  duration: 1.5 s',
      '  use:      2 turns, 1 tool calls (0 failed), 10 tokens in, 5 tokens out, 3 credits',
      '',
      '  memory/ask runs on this machine. The prompt and the text that it reads go nowhere (test engine).',
      `  memory_search  ${'"backup"'.padEnd(40)}310 ms`,
      '  waits for a approval',
      'Daily copies.',
      'run_2  expired  2 turns  1 tool calls  3 credits',
      '  the time limit',
      '',
    ]);
    const paths = ['/agent/memory/ask/runs/run_2', '/agent/memory/ask/runs/run_2/events'];
    expect(urls.slice(2)).toEqual(paths);
  });

  test('--json is one object with the row, output, steps and events', async () => {
    const { out } = await exec(await daemon(), ['show', 'run_2', '--json']);
    const { data } = JSON.parse(out);
    expect(data).toMatchObject({ id: 'run_2', output: 'Daily copies.', steps: [] });
    expect(data.events).toHaveLength(FRAMES.length);
  });

  test('an unknown run is exit 2 with one sentence, after at most 10 pages', async () => {
    const unknown = await exec(await daemon(), ['show', 'run_9']);
    expect(unknown).toMatchObject({ code: 2, err: 'run_9 is not a run on this machine\n' });
    const endless: Reply = () => [200, { success: true, data: [], meta: { nextCursor: 'next' } }];
    const far = await exec(await daemon(endless), ['show', 'run_9']);
    expect(far.err).toBe('run_9 is not in the newest 1000 runs of this machine\n');
    expect(urls).toHaveLength(10);
  });
});
