// Finding the phone app's server among other Expo projects.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { findAppPort } from '../src/services.js';

const FIRST = 45180;
const servers = [];
const serve = (port, slug) =>
  new Promise((r) => {
    const s = createServer((_q, res) => res.end(JSON.stringify({ extra: { expoClient: { slug } } }))).listen(port, r);
    servers.push(s);
  });
const dir = mkdtempSync(join(tmpdir(), 'ontask-'));
mkdirSync(join(dir, 'node_modules/expo/bin'), { recursive: true });
writeFileSync(join(dir, 'node_modules/expo/bin/cli'), '');
after(() => servers.forEach((s) => s.close()));

test('another Expo project on the usual port is not mistaken for OnTask', async () => {
  await serve(FIRST, 'fridge');
  await serve(FIRST + 1, 'fridge');
  assert.deepEqual(await findAppPort(FIRST, { dir }), { port: FIRST + 2, running: false });
});

test('OnTask already running on a later port is used as it is', async () => {
  await serve(FIRST + 3, 'ontask');
  assert.deepEqual(await findAppPort(FIRST, { dir }), { port: FIRST + 3, running: true });
});

test('with nothing to serve it, there’s no Expo Go link', async () => {
  assert.equal(await findAppPort(FIRST + 20, { dir: '/nowhere' }), null);
});
