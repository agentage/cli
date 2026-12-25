// Plans a release from BUMP (the auto decision) and KIT (optional exact version); --write sets the pin.
import { readFileSync, writeFileSync } from 'node:fs';

const KIT_NAME = '@agentage/extension';
const PIN_FILES = ['package.json', 'src/core/kit-bundle.test.ts'];
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

const fail = (message) => {
  console.error(`::error::${message}`);
  process.exit(1);
};

const parse = (version) =>
  SEMVER.exec(version)?.slice(1).map(Number) ?? fail(`"${version}" is not an exact x.y.z version`);

const pin = JSON.parse(readFileSync('package.json', 'utf8')).dependencies[KIT_NAME];
const kit = process.env.KIT || pin;
const [major, minor, patch] = parse(kit);
const [pinMajor, pinMinor, pinPatch] = parse(pin);
// A kit minor also moves ranges, fixtures and the apphost peer: that is a hand PR.
if (major !== pinMajor || minor !== pinMinor)
  fail(`kit ${kit} is not on the ${pinMajor}.${pinMinor} line of the pin: pin it by hand`);
if (patch < pinPatch) fail(`kit ${kit} is older than the pin ${pin}`);

const changed = kit !== pin;
const auto = process.env.BUMP || 'skip';
const bump = changed && auto === 'skip' ? 'patch' : auto;

if (changed && process.argv.includes('--write')) {
  for (const file of PIN_FILES) {
    const text = readFileSync(file, 'utf8');
    const next =
      file === 'package.json'
        ? text.replace(`"${KIT_NAME}": "${pin}"`, `"${KIT_NAME}": "${kit}"`)
        : // Not a ^x.y.0 range, and not the start of a longer version.
          text.replace(new RegExp(`(?<![\\^\\d.])${pin.replaceAll('.', '\\.')}(?!\\d)`, 'g'), kit);
    if (next === text) fail(`${file} does not name the kit pin ${pin}`);
    writeFileSync(file, next);
  }
}

console.log(`bump=${bump}\nkit_changed=${changed}\nkit_from=${pin}`);
