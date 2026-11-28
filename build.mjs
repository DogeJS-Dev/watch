import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';

const common = { logLevel: 'error', bundle: true, target: 'es2022', legalComments: 'none', minify: true };

// Browser <script src>: one self-contained IIFE for the Watch page.
await build({ ...common, entryPoints: ['src/main.ts'], format: 'iife', outfile: 'dist/watch.js' });
// Helpers only (no DOM at module top level), for tests and other tools.
await build({ ...common, entryPoints: ['src/index.ts'], format: 'esm', outfile: 'dist/index.mjs' });
execFileSync('npx', ['tsc', '-p', 'tsconfig.build.json'], { stdio: 'inherit' });
