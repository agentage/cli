// Plans a release from BUMP (the auto decision) and the optional exact versions KIT and APPHOST;
// --write sets the pins. --stale <what> <time> fails when a release is stuck.
import { readFileSync, writeFileSync } from 'node:fs';

const PINS = { kit: '@agentage/extension', apphost: '@agentage/apphost' };
const KIT_TEST = 'src/core/kit-bundle.test.ts';
const SHELL_TEST = 'e2e/daemon-shell.test.ts';
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const STALE_HOURS = 24;

const fail = (message) => {
  console.error(`::error::${message}`);
  process.exit(1);
};

const [mode, what, since] = process.argv.slice(2);
if (mode === '--stale') {
  const age = Date.parse(process.env.NOW || new Date().toISOString()) - Date.parse(since);
  if (Number.isNaN(age)) fail(`${what}: "${since}" is not a time`);
  if (age > STALE_HOURS * 3_600_000)
    fail(`release is stuck: ${what} is older than ${STALE_HOURS} hours`);
  process.exit(0);
}

const parse = (version) =>
  SEMVER.exec(version)?.slice(1).map(Number) ?? fail(`"${version}" is not an exact x.y.z version`);

const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8'));
const plan = Object.entries(PINS).map(([key, name]) => {
  const from = dependencies[name];
  const to = process.env[key.toUpperCase()] || from;
  const [major, minor, patch] = parse(to);
  const [pinMajor, pinMinor, pinPatch] = parse(from);
  // A new minor also moves ranges, fixtures and peers: that is a hand PR.
  if (major !== pinMajor || minor !== pinMinor)
    fail(`${key} ${to} is not on the ${pinMajor}.${pinMinor} line of the pin: pin it by hand`);
  if (patch < pinPatch) fail(`${key} ${to} is older than the pin ${from}`);
  return { key, name, from, to, changed: to !== from };
});
const [kit, apphost] = plan;

const auto = process.env.BUMP || 'skip';
const bump = plan.some((pin) => pin.changed) && auto === 'skip' ? 'patch' : auto;

const texts = new Map();
const edit = (file, from, change) => {
  const text = texts.get(file) ?? readFileSync(file, 'utf8');
  const next = change(text);
  if (next === text) fail(`${file} does not name the pin ${from}`);
  texts.set(file, next);
};
// Not a ^x.y.0 range, and not the start of a longer version.
const swap = (from, to) => (text) =>
  text.replace(new RegExp(`(?<![\\^\\d.])${from.replaceAll('.', '\\.')}(?!\\d)`, 'g'), to);

if (mode === '--write') {
  for (const { name, from, to, changed } of plan)
    if (changed)
      edit('package.json', from, (text) =>
        text.replace(`"${name}": "${from}"`, `"${name}": "${to}"`)
      );
  if (kit.changed) edit(KIT_TEST, kit.from, swap(kit.from, kit.to));
  if (apphost.changed) {
    // The e2e test names the shell that apphost carries, not the apphost version.
    const shell = process.env.SHELL_VERSION ?? '';
    parse(shell);
    const old =
      /'content', '(\d+\.\d+\.\d+)'/.exec(readFileSync(SHELL_TEST, 'utf8'))?.[1] ??
      fail(`${SHELL_TEST} does not name a shell version`);
    if (shell !== old) edit(SHELL_TEST, old, swap(old, shell));
  }
  // Written last: a refusal above leaves every file as it was.
  for (const [file, text] of texts) writeFileSync(file, text);
}

console.log(`bump=${bump}`);
for (const { key, from, changed } of plan)
  console.log(`${key}_changed=${changed}\n${key}_from=${from}`);
