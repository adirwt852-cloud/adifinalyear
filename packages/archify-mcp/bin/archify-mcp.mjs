#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const builtEntry = path.join(pkgRoot, 'dist', 'index.mjs');
const tsEntry = path.join(pkgRoot, 'src', 'index.ts');

if (fs.existsSync(builtEntry)) {
  await import(pathToFileURL(builtEntry).href);
} else {
  // Fallback when running directly from TypeScript source with tsx loader
  const { spawn } = await import('node:child_process');
  const workspaceRoot = path.resolve(pkgRoot, '..', '..');
  const tsxBin = path.join(workspaceRoot, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
  const child = spawn(fs.existsSync(tsxBin) ? tsxBin : 'npx', fs.existsSync(tsxBin) ? [tsEntry, ...process.argv.slice(2)] : ['tsx', tsEntry, ...process.argv.slice(2)], {
    stdio: 'inherit',
  });
  child.on('exit', (code) => process.exit(code ?? 0));
}
