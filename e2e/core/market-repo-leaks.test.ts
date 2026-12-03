/**
 * @offline - the leak scan of the market specs: it finds the token as text and in the base64
 * forms a Basic or extraheader value would carry.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { filesUnder, leakedIn } from './markets.js';

const TOKEN = 'ghs_scanCheck0123456789';
const b64 = (text: string): string => Buffer.from(text).toString('base64');

test('the leak scan finds the token, base64(user:token), base64(x-access-token:token) and base64(token) @offline', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentage-e2e-leaks-'));
  try {
    const forms = [TOKEN, b64(`me:${TOKEN}`), b64(`x-access-token:${TOKEN}`), b64(TOKEN)];
    forms.forEach((form, at) => writeFileSync(join(dir, `f${at}`), `Authorization: Basic ${form}`));
    writeFileSync(join(dir, 'clean'), 'nothing here');
    const found = leakedIn(filesUnder(dir), TOKEN, 'me').map((f) => f.slice(dir.length + 1));
    expect(found.sort()).toEqual(['f0', 'f1', 'f2', 'f3']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
