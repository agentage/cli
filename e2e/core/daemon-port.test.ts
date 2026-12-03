/**
 * @offline - the e2e kit's daemon ports and cleanup: two workers never get one port, a port is
 * never one the system hands to listen(0), and one failed cleanup never skips the others.
 */
import { expect, test } from '@playwright/test';
import { cleanupAll, freePort } from './daemon.js';

test('freePort gives each worker its own ports, below the ephemeral range @offline', async () => {
  const ports: number[] = [];
  for (const worker of [0, 1, 0, 1])
    for (let i = 0; i < 25; i++) ports.push(await freePort(worker));
  expect(new Set(ports).size).toBe(ports.length);
  expect(ports.every((p) => p >= 1024 && p < 32_768 && p !== 4243)).toBe(true);
});

test('cleanupAll runs every cleanup when one throws, then throws its error @offline', async () => {
  const ran: string[] = [];
  const all = cleanupAll([
    async () => {
      ran.push('a');
      throw new Error('a failed');
    },
    async () => {
      ran.push('b');
    },
  ]);
  await expect(all).rejects.toThrow('a failed');
  expect(ran).toEqual(['a', 'b']);
});
