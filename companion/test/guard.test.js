// Keeping strangers out, and not leaving phones on a dead session.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import WebSocket from 'ws';
import { createHub, memoryAuth } from '../src/hub.js';

const PORT = 45174;
const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const auth = memoryAuth('ABC234');
const hub = createHub({ port: PORT, host: '127.0.0.1', auth, extensionGraceMs: 100 });
await hub.ready;

function open(hello, options) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`, options);
    const inbox = [];
    ws.on('message', (m) => inbox.push(JSON.parse(m)));
    ws.on('error', () => resolve({ refused: true }));
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'hello', ...hello }));
      setTimeout(() => resolve({ ws, inbox, send: (m) => ws.send(JSON.stringify(m)) }), 60);
    });
  });
}

test('a web page can’t connect, the phone app and the extension can', async () => {
  const hello = { device: 'extension', token: auth.extensionToken };
  assert.ok((await open(hello, { origin: 'https://evil.example.com' })).refused);
  for (const origin of [`http://127.0.0.1:${PORT}`, 'chrome-extension://abc']) {
    const c = await open(hello, { origin });
    assert.equal(c.inbox[0].type, 'welcome', origin);
    c.ws.close();
  }
});

test('Chrome quitting ends the session for the phone, a quick reconnect doesn’t', async () => {
  const session = { id: 's1', task: 'CS 246 notes', timer: { phase: 'focus', focusMin: 25, breakMin: 5 } };
  let ext = await open({ device: 'extension', token: auth.extensionToken });
  ext.send({ type: 'session-start', session });
  await wait();
  assert.equal(hub.state.session.timer.focusMin, 25);
  ext.ws.close();
  await wait(20);
  ext = await open({ device: 'extension', token: auth.extensionToken });
  await wait(150);
  assert.ok(hub.state.session, 'reconnected in time');
  ext.ws.close();
  await wait(250);
  assert.equal(hub.state.session, null);
});

test('guessing the pairing code stops working after ten tries', async () => {
  for (let i = 0; i < 10; i++) await open({ device: 'phone', pair: { code: `WRONG${i}`, name: 'x' } });
  const right = await open({ device: 'phone', pair: { code: 'ABC234', name: 'x' } });
  assert.equal(right.inbox[0].type, 'error');
  assert.equal(auth.phones().length, 0);
  const known = await open({ device: 'extension', token: auth.extensionToken });
  assert.equal(known.inbox[0].type, 'welcome', 'devices that are already paired are unaffected');
});

test('cleanup', () => hub.close());
