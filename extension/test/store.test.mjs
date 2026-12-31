// What goes to the Chrome Web Store: everything it needs, and no phone.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';

const root = resolve(import.meta.dirname, '../..');
const dist = mkdtempSync(join(tmpdir(), 'ontask-store-'));
after(() => rmSync(dist, { recursive: true }));
const store = join(dist, 'store');
execFileSync('node', [join(root, 'scripts/pack-extension.mjs'), dist]);
const read = (f) => readFileSync(join(store, f), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const files = readdirSync(store, { recursive: true }).map(String);

test('nothing about pairing a phone is in it', async () => {
  const { PHONE } = await import(join(store, 'edition.js'));
  assert.equal(PHONE, false);
  assert.deepEqual(files.filter((f) => /devices|qr|vendor|test/.test(f)), []);
  assert.doesNotMatch(read('popup.html'), /phone/i);
});

test('the manifest is one the store takes', () => {
  assert.equal(manifest.key, undefined);
  assert.ok(manifest.description.length <= 132);
  assert.ok(!manifest.permissions.includes('nativeMessaging'));
  assert.deepEqual(manifest.optional_permissions, ['nativeMessaging']);
});

test('every permission it asks for is used', () => {
  const code = files.filter((f) => f.endsWith('.js')).map(read).join('\n');
  for (const p of manifest.permissions) assert.match(code, new RegExp(`chrome\\.${p}\\b`), p);
});

test('every file it refers to is there, and no code comes from elsewhere', () => {
  for (const f of files.filter((x) => /\.(js|html)$/.test(x))) {
    const refs = [...read(f).matchAll(/(?:from |import\(|src=|<link[^>]*href=)["']([^"']+)["']/g)].map((m) => m[1]);
    for (const ref of refs) {
      assert.doesNotMatch(ref, /^(https?:)?\/\//, `${f} loads ${ref}`);
      assert.ok(existsSync(join(store, dirname(f), ref)), `${f} needs ${ref}`);
    }
  }
  assert.doesNotMatch(files.filter((f) => f.endsWith('.js')).map(read).join('\n'), /\beval\(|new Function\(/);
});
