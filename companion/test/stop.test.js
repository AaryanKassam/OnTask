// Stopping on either device stops the other, even when it was out of touch at
// the time, and a phone with OnTask closed is told by notification.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import WebSocket from 'ws';
import { installChrome } from '../../extension/test/chrome-mock.mjs';
import { createHub, memoryAuth } from '../src/hub.js';
import { isPushToken, sendPush } from '../src/push.js';

const PORT = 45176;
const auth = memoryAuth('PAIR42');
const pushes = [];
let pushResult = 'sent';
const start = async () => {
  const h = createHub({ port: PORT, host: '127.0.0.1', auth, push: async (token, kind, id) => (pushes.push({ token, kind, id }), pushResult) });
  await h.ready;
  return h;
};
let hub = await start();

const t = installChrome({ tabs: [{ id: 1, url: 'https://student.cs.uwaterloo.ca/~cs246/notes', title: 'CS 246 Course Notes' }] });
await import('../../extension/background.js');
chrome.runtime.onInstalled.fire();
await t.settle(60);

let token = null;
async function phone() {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
  const inbox = [];
  ws.on('message', (m) => {
    const msg = JSON.parse(m);
    if (msg.type === 'paired') token = msg.token;
    inbox.push(msg);
  });
  await new Promise((r) => ws.on('open', r));
  ws.send(JSON.stringify({ type: 'hello', device: 'phone', ...(token ? { token } : { pair: { code: 'PAIR42', name: 'iPhone' } }) }));
  await t.settle(60);
  return { inbox, ws, send: (m) => ws.send(JSON.stringify(m)), session: () => inbox.filter((m) => m.state).at(-1).state.session };
}
const begin = async (task) => {
  await t.send({ type: 'start', task });
  await t.settle(100);
  return t.state().syncId;
};
const PUSH = 'ExponentPushToken[abc-123_x]';

test('no phone paired: offers to pair once the task is known, once a session', async () => {
  await t.send({ type: 'pair-companion', code: 'PAIR42', port: PORT });
  await t.settle(200);
  assert.equal(t.state().prompt.kind, 'ask', 'never on top of another question');
  await t.answer('ask-set', 'CS 246 notes');
  await t.settle(100);
  assert.equal(t.lastCard().kind, 'pair');
  assert.equal((await t.send({ type: 'get-view' })).offerPhone, true, 'and in the panel');
  await t.answer('pair-later');
  await t.visit(2, 'https://student.cs.uwaterloo.ca/~cs246/a3', 'CS 246 A3');
  assert.equal(t.state().prompt, null);
  await begin('CS 246 notes');
  assert.equal(t.state().prompt?.kind, 'pair', 'asked again next session');
});

test('Don’t ask again means never', async () => {
  await t.answer('pair-never');
  await begin('CS 246 notes');
  assert.equal(t.state().prompt, null);
  assert.equal((await t.send({ type: 'get-view' })).offerPhone, false);
  delete t.local.neverPair;
});

test('pairing takes the offer away, and Pair opens the phones page', async () => {
  await begin('CS 246 notes');
  await t.answer('pair-open');
  assert.equal(t.opened.at(-1), 'chrome-extension://test/devices.html');
  await t.visit(1, 'https://student.cs.uwaterloo.ca/~cs246/notes', 'CS 246 Course Notes');
  await begin('CS 246 notes');
  assert.equal(t.state().prompt.kind, 'pair');
  const p = await phone();
  await t.settle(80);
  assert.equal(t.state().prompt, null);
  assert.equal((await t.send({ type: 'get-view' })).offerPhone, false);
  p.ws.close();
  await t.settle(60);
});

test('ending on the phone turns Chrome off, though Chrome started it', async () => {
  const p = await phone();
  const id = await begin('Physics');
  assert.equal(p.session().id, id);
  p.send({ type: 'session-end', id });
  await t.settle(100);
  assert.equal(t.state().mode, 'off');
  p.ws.close();
});

test('ending in Chrome reaches the phone', async () => {
  const p = await phone();
  const id = await begin('Physics');
  await t.send({ type: 'stop' });
  await t.settle(100);
  assert.deepEqual(p.inbox.find((m) => m.type === 'session-ended'), { type: 'session-ended', id, by: 'extension' });
  assert.equal(p.session(), null);
  p.ws.close();
});

test('the phone ends it while Chrome is out of touch: Chrome doesn’t bring it back', async () => {
  const p = await phone();
  const id = await begin('Physics');
  await hub.close();
  await t.settle(60);
  hub = await start(); // knows nothing of the session
  const back = await phone();
  back.send({ type: 'session-end', id });
  await t.settle(60);
  assert.equal(t.state().mode, 'active');
  await t.fire('sync'); // Chrome reconnects and tells it about the session
  await t.settle(150);
  assert.equal(t.state().mode, 'off');
  assert.equal(hub.state.session, null);
  back.ws.close();
  p.ws.close();
});

test('Chrome ends it while the companion is out of touch: the phone still hears', async () => {
  const p = await phone();
  const id = await begin('Physics');
  // Only Chrome's connection drops; the companion still has the session.
  const real = globalThis.WebSocket.prototype.send;
  globalThis.WebSocket.prototype.send = function () {};
  await t.send({ type: 'stop' });
  await t.settle(60);
  globalThis.WebSocket.prototype.send = real;
  assert.equal(p.session().id, id, 'the message was lost');
  hub.setWatcher('idle', 'any news at all');
  await t.settle(100);
  assert.equal(p.session(), null);
  assert.equal(t.state().mode, 'off');
  p.ws.close();
  await t.settle(60);
});

test('a phone with OnTask closed is notified, one with it open isn’t', async () => {
  const p = await phone();
  p.send({ type: 'push-token', token: PUSH });
  p.send({ type: 'push-token', token: 'https://evil.example' });
  await t.settle(60);
  assert.equal(auth.pushToken('phone-1'), PUSH);
  assert.ok(!JSON.stringify(hub.state).includes('PushToken'), 'the token is never passed around');
  pushes.length = 0;
  await begin('Physics');
  assert.deepEqual(pushes, []);
  await t.send({ type: 'stop' });
  await t.settle(60);
  assert.deepEqual(pushes, []);

  p.send({ type: 'open', open: false });
  await t.settle(40);
  const id = await begin('Physics');
  assert.deepEqual(pushes, [{ token: PUSH, kind: 'started', id }]);
  await t.send({ type: 'stop' });
  await t.settle(60);
  assert.equal(pushes.length, 1, 'it never confirmed, so there’s nothing to end');

  p.send({ type: 'following', id: null });
  const next = await begin('Physics');
  p.send({ type: 'following', id: next });
  await t.settle(40);
  p.ws.close();
  await t.settle(60);
  await t.send({ type: 'stop' });
  await t.settle(60);
  assert.deepEqual(pushes.slice(1).map((x) => [x.kind, x.id === next]), [['started', true], ['ended', true]], 'even with the connection gone');
});

test('Chrome reconnecting mid-session doesn’t notify twice', async () => {
  const id = await begin('Physics');
  pushes.length = 0;
  await hub.close();
  await t.settle(60);
  hub = await start();
  await t.fire('sync');
  await t.settle(150);
  assert.equal(hub.state.session.id, id);
  assert.deepEqual(pushes, []);
});

test('Chrome being quit ends it on the phone, and can still come back to it', async () => {
  const p = await phone();
  const id = hub.state.session.id;
  p.send({ type: 'following', id });
  await t.settle(40);
  await hub.endSession('closed'); // what the companion does on its way out
  await t.settle(60);
  assert.equal(p.inbox.find((m) => m.type === 'session-ended').by, 'closed');
  assert.equal(t.state().mode, 'active', 'this is for the phone, not an order to Chrome');
  p.send({ type: 'open', open: false });
  await t.settle(40);
  pushResult = 'gone';
  await t.send({ type: 'stop' });
  await begin('Physics');
  assert.equal(auth.pushToken('phone-1'), null, 'a deleted app is forgotten');
  p.ws.close();
});

test('a notification says nothing about the task', async () => {
  let sent;
  const reply = (data) => ({ fetch: async (url, o) => ((sent = { url, body: JSON.parse(o.body) }), { status: 200, json: async () => ({ data }) }) });
  assert.equal(await sendPush(PUSH, 'started', 's1', reply({ status: 'ok' })), 'sent');
  assert.deepEqual(sent.body.data, { kind: 'started', id: 's1' });
  assert.equal(sent.body.to, PUSH);
  await sendPush(PUSH, 'ended', 's1', reply({ status: 'ok' }));
  assert.equal(sent.body.contentAvailable, true, 'wakes the app to unlock');
  assert.equal(await sendPush(PUSH, 'started', 's1', reply({ status: 'error', details: { error: 'DeviceNotRegistered' } })), 'gone');
  await assert.rejects(sendPush(PUSH, 'started', 's1', reply({ status: 'error', details: { error: 'InvalidCredentials' } })), /InvalidCredentials/);
  assert.ok(!isPushToken('ExponentPushToken[a]"},{"to":"x'));
});

test('cleanup', async () => {
  await hub.close();
  setTimeout(() => process.exit(0), 50); // the extension keeps a reconnect timer alive
});
