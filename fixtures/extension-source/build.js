// @ts-check
// No dependency and no network: the build copies src/ into dist/, on any Node 22.
import { copyFileSync, mkdirSync } from 'node:fs';

mkdirSync('dist/api', { recursive: true });
copyFileSync('src/cli.js', 'dist/cli.js');
copyFileSync('src/api.js', 'dist/api/index.js');
