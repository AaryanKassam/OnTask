#!/usr/bin/env node
// Builds dist/ontask-extension-<version>.zip for the Chrome Web Store, and the
// same files unpacked in dist/store. They're the extension folder without:
//
//   - its tests
//   - the phone: its page, its rows in the panel, and the switch in edition.js
//   - the manifest's "key", which the store refuses. It stays in the repo so an
//     unpacked copy keeps the ID the companion knows.
//
// The companion's permission becomes one that's asked for when it's wanted.

import { execFileSync } from 'node:child_process';
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dist = resolve(process.argv[2] ?? join(root, 'dist')); // another folder, for the tests
const out = join(dist, 'store');
const LEFT_OUT = ['test', '.DS_Store', 'devices.html', 'devices.css', 'devices.js', 'qr.js', 'vendor'];
rmSync(out, { recursive: true, force: true });
cpSync(join(root, 'extension'), out, { recursive: true, filter: (f) => !LEFT_OUT.includes(basename(f)) });

// Fails loudly if the source has moved on from what this expects.
function change(file, find, put) {
  const before = readFileSync(join(out, file), 'utf8');
  const after = before.replace(find, put);
  if (after === before) throw new Error(`Nothing to change in ${file}`);
  writeFileSync(join(out, file), after);
}
change('edition.js', 'PHONE = true', 'PHONE = false');
change('popup.html', /\s*<!-- phone -->.*?<!-- \/phone -->/gs, '');

const { key, ...manifest } = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
manifest.permissions = manifest.permissions.filter((p) => p !== 'nativeMessaging');
manifest.optional_permissions = ['nativeMessaging'];
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));

const zip = join(dist, `ontask-extension-${manifest.version}.zip`);
rmSync(zip, { force: true });
execFileSync('zip', ['-qr', zip, '.'], { cwd: out });
console.log(zip);
