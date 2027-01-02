/**
 * @offline - the daemon serves the shell package of @agentage/apphost (shell-dashboard 0.7.16): rendered
 * in Chromium, the page names that version and, signed out, says to run agentage setup.
 */
import { expect, test } from '@playwright/test';
import { freePort } from './core/daemon.js';
import { assertCliBuilt, createCliMachine, type CliMachine } from './helpers.js';

let machine: CliMachine;
let url: string;

test.beforeAll(async () => {
  assertCliBuilt();
  const port = await freePort();
  machine = createCliMachine({ AGENTAGE_NO_DAEMON: undefined, AGENTAGE_DAEMON_PORT: String(port) });
  const started = await machine.exec(['daemon', 'start', '--json'], 60_000);
  expect(started.code, started.stderr).toBe(0);
  url = (JSON.parse(started.stdout) as { data: { url: string } }).data.url;
});

test.afterAll(async () => {
  await machine.exec(['daemon', 'stop']);
  machine.cleanup();
});

test('the daemon serves shell 0.7.16: signed out, the page says to run agentage setup @offline', async ({
  page,
}) => {
  await page.goto(`${url}/`);
  await expect(page.locator('meta[name="agentage-shell"]')).toHaveAttribute('content', '0.7.16');
  const signIn = page.locator('[data-page="sign-in"]');
  await expect(signIn.getByRole('heading', { name: 'Sign in from a terminal' })).toBeVisible();
  await expect(signIn.getByText('agentage setup', { exact: true })).toBeVisible();
});
