// @ts-check
// No dependency and no network: Node strips the types of src/*.ts into dist/.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const strip = (/** @type {string} */ from, /** @type {string} */ to) =>
  writeFileSync(to, stripTypeScriptTypes(readFileSync(from, 'utf8')));

mkdirSync('dist/api', { recursive: true });
strip('src/cli.ts', 'dist/cli.js');
strip('src/api.ts', 'dist/api/index.js');
