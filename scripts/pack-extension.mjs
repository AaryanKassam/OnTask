#!/usr/bin/env node
// Builds dist/ontask-extension-<version>.zip for the Chrome Web Store: the
// extension folder without its tests, and without the manifest's "key", which
// the store refuses. The key stays in the repo so an unpacked copy keeps the
// ID the companion knows.

import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const work = mkdtempSync(join(tmpdir(), 'ontask-pack-'));
const out = join(work, 'extension');
cpSync(join(root, 'extension'), out, { recursive: true, filter: (f) => !/[\\/]test($|[\\/])|\.DS_Store$/.test(f) });

const { key, ...manifest } = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));

const zip = join(root, 'dist', `ontask-extension-${manifest.version}.zip`);
mkdirSync(join(root, 'dist'), { recursive: true });
rmSync(zip, { force: true });
execFileSync('zip', ['-qr', zip, '.'], { cwd: out });
rmSync(work, { recursive: true });
console.log(zip);
