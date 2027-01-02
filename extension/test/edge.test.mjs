// The cases that used to go wrong: drifting inside the work tab, titles that
// arrive late, sleep, restarts, and changing the task mid-session.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installChrome } from './chrome-mock.mjs';

const MIN = 60_000;
const WORK = 'https://www.youtube.com/watch?v=eigen';
const t = installChrome({ tabs: [{ id: 1, url: WORK, title: 'Eigenvalues lecture - YouTube' }] });
await import('../background.js');
await t.send({ type: 'start', task: null });
await t.settle(60);
await t.answer('ask-set', 'eigenvalues');

test('starting a session leaves the companion’s reconnect alarm alone', () => {
  assert.ok(t.alarms.sync);
});

test('a title that arrives after the address is judged again', async () => {
  assert.equal(t.state().current.verdict, 'on');
  await t.update(1, { url: 'https://www.youtube.com/watch?v=nba' }); // title is still the lecture's
  assert.equal(t.state().current.verdict, 'on');
  await t.update(1, { title: 'NBA Highlights - YouTube' });
  assert.equal(t.state().current.verdict, 'off');
});

test('a ticking title is not a new page', async () => {
  await t.visit(2, 'https://timer.example.com/', '24:59 eigenvalues timer');
  const { enteredAt } = t.state().current;
  t.now += 1000;
  await t.update(2, { title: '24:58 eigenvalues timer' });
  assert.equal(t.state().current.enteredAt, enteredAt);
});

test('Back to task reopens the work page when the drift was in the same tab', async () => {
  await t.visit(1, WORK, 'Eigenvalues lecture - YouTube');
  await t.update(1, { url: 'https://www.youtube.com/watch?v=nba', title: 'NBA Highlights - YouTube' });
  await t.advanceTo('dwell');
  assert.equal(t.lastCard().kind, 'drift');
  await t.answer('drift-back');
  assert.equal(t.opened.at(-1), WORK);
  assert.equal(t.state().current.url, WORK);
});

test('“This counts” on YouTube covers that video, not all of YouTube', async () => {
  await t.visit(3, 'https://www.youtube.com/watch?v=proofs', 'Spectral theorem proof walkthrough - YouTube');
  await t.advanceTo('dwell');
  await t.answer('drift-allow');
  assert.equal(t.state().current.verdict, 'on');
  await t.visit(4, 'https://www.youtube.com/watch?v=cats', 'Funny cats compilation - YouTube');
  assert.equal(t.state().current.verdict, 'off');
});

test('going back from an unclear page counts it as a drift', async () => {
  await t.visit(5, 'https://news.example.com/', 'Morning headlines');
  assert.equal(t.state().current.verdict, 'ambiguous');
  await t.advanceTo('dwell');
  assert.equal(t.lastCard().unsure, true, 'it asks, rather than says they’re off task');
  await t.answer('drift-back');
  assert.ok(t.state().stats.driftDomains['news.example.com'] > 0);
  await t.visit(5, 'https://news.example.com/', 'Morning headlines');
  assert.equal(t.state().current.verdict, 'off');
});

test('changing the task keeps the timer and the session the phone is following', async () => {
  const { syncId, timer, stats } = t.state();
  await t.send({ type: 'set-task', task: 'Morning headlines essay' });
  await t.settle();
  const s = t.state();
  assert.equal(s.task, 'Morning headlines essay');
  assert.equal(s.syncId, syncId);
  assert.equal(s.timer.endsAt, timer.endsAt);
  assert.ok(s.stats.onMs >= stats.onMs);
  assert.equal(s.current.verdict, 'on', 'and the page in front is judged against the new task');
});

test('a break can be taken early and skipped from the panel', async () => {
  const { blocksDone } = t.state().timer;
  await t.send({ type: 'take-break' });
  assert.equal(t.state().timer.phase, 'break');
  await t.send({ type: 'skip-break' });
  assert.equal(t.state().timer.phase, 'focus');
  assert.ok(t.state().timer.blocksDone - blocksDone <= 1);
});

test('a night asleep is not counted as work, and OnTask is off in the morning', async () => {
  await t.fire('tick');
  const before = t.state().stats.onMs;
  const leftAt = t.now;
  t.now += 8 * 60 * MIN;
  await t.fire('tick');
  const { lastSummary } = t.local;
  assert.equal(lastSummary.endedAt, leftAt);
  assert.ok(lastSummary.onMs - before <= MIN);
  assert.equal(t.state().mode, 'off');
  assert.equal(t.alarms.observe, undefined);
});

test('away for over an hour, it ends the session and stays off when they’re back', async () => {
  await t.send({ type: 'start', task: 'Morning headlines essay' });
  await t.idle('locked');
  const leftAt = t.now;
  t.now += 61 * MIN;
  await t.fire('tick');
  assert.equal(t.local.lastSummary.endedAt, leftAt);
  const cards = t.injected.length;
  await t.idle('active');
  assert.equal(t.state().mode, 'off');
  assert.equal(t.injected.length, cards);
});

test('started without a task and left for over an hour, it turns off too', async () => {
  await t.send({ type: 'start', task: null });
  await t.fire('tick');
  const count = t.local.history.length;
  t.now += 61 * MIN;
  await t.fire('tick');
  assert.equal(t.state().mode, 'off');
  assert.equal(t.local.history.length, count, 'nothing was done, so nothing is saved');
});

test('Chrome quitting mid-session keeps its record, and OnTask is off when it opens again', async () => {
  await t.send({ type: 'start', task: 'Morning headlines essay' });
  await t.fire('tick');
  t.now += 5 * MIN;
  delete t.session.state; // session storage doesn't survive a restart
  const count = t.local.history.length;
  chrome.runtime.onStartup.fire();
  await t.settle(60);
  assert.equal(t.local.history.length, count + 1);
  assert.equal(t.state().mode, 'off');
});

test('an extension update carries on without asking', async () => {
  await t.send({ type: 'start', task: 'Morning headlines essay' });
  await t.fire('tick');
  const { endsAt } = t.state().timer;
  delete t.session.state;
  chrome.runtime.onInstalled.fire({ reason: 'update' });
  await t.settle(60);
  assert.equal(t.state().mode, 'active');
  assert.equal(t.state().timer.endsAt, endsAt);
});

test('a lecture playing is not idleness, until it stops', async () => {
  const tab = t.tabs.find((x) => x.active);
  tab.audible = true;
  await t.idle('idle');
  await t.advanceTo('idle-check');
  assert.ok(!t.state().idle);
  tab.audible = false;
  await t.advanceTo('idle-check');
  assert.equal(t.state().idle, true);
  await t.idle('active');
});

test('“Not now” is left alone, and the same guess isn’t repeated', async () => {
  await t.send({ type: 'stop' });
  await t.send({ type: 'start' });
  t.now += 20_000;
  await t.fire('observe');
  assert.equal(t.state().mode, 'confirming');
  const { guess } = t.state();
  await t.answer('confirm-later');
  assert.equal(t.alarms.observe, t.now + 5 * MIN);
  t.now += 5 * MIN;
  await t.fire('observe');
  assert.ok(t.state().mode === 'observing' || t.state().guess !== guess);
});

test('in another app without the companion, the clock pauses', async () => {
  await t.send({ type: 'set-task', task: 'eigenvalues' });
  await t.blur();
  assert.equal(t.state().current, null);
  await t.blur(false);
  assert.ok(t.state().current);
});
