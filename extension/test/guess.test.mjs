// The guess at the task comes from the page in front, never from other tabs.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { installChrome } from './chrome-mock.mjs';

const t = installChrome({
  tabs: [
    { id: 1, url: 'chrome://newtab/', title: 'New Tab' },
    { id: 2, url: 'https://example.edu/final', title: 'CS 246 Final Review' },
    { id: 3, url: 'https://example.edu/lab', title: 'Titration curves lab | Example University' },
  ],
});
await import('../background.js');
await t.send({ type: 'start', task: null });
await t.settle(60);

test('on a new tab it doesn’t guess from the tabs behind it, and keeps looking every 20 seconds', async () => {
  for (let i = 0; i < 5; i++) {
    await t.advanceTo('observe');
    assert.equal(t.state().mode, 'observing');
    assert.equal(t.alarms.observe, t.now + 20_000);
  }
  await t.send({ type: 'guess-now' });
  assert.equal(t.state().mode, 'observing');
  assert.equal(t.state().guessFailed, true);
});

test('it guesses the page they’re on once they’ve settled there', async () => {
  t.now = t.alarms.observe - 1000;
  await t.visit(3, 'https://example.edu/lab', 'Titration curves lab | Example University');
  await t.advanceTo('observe');
  assert.equal(t.state().mode, 'observing', 'one second on a page is only passing through');
  await t.advanceTo('observe');
  assert.equal(t.state().mode, 'confirming');
  assert.equal(t.state().guess, 'Titration curves lab');
});

test('reading is noticed before the task is known, but never over that question', async () => {
  await t.send({ type: 'stop' });
  await t.send({ type: 'start', task: 'x' });
  const state = t.session.state;
  Object.assign(state, { untitled: true, current: { ...state.current, verdict: null }, asking: false, prompt: { id: 'q', kind: 'confirm', guess: 'y', tabIds: [], shownUrls: [], windowId: null } });
  t.tabs.find((x) => x.id === 3).page = { lines: Array(60).fill('Plain prose about history that goes on for a while.'), totalWords: 600 };
  t.now += 60_000;
  await t.idle('idle');
  assert.equal(t.state().prompt.kind, 'confirm');
  await t.idle('active');
  t.session.state.prompt = null;
  t.now += 60_000;
  await t.idle('idle');
  assert.equal(t.state().prompt.kind, 'reading');
  await t.answer('study-yes');
  assert.equal(t.state().current.verdict, null, 'nothing is judged without a task');
  await t.advanceTo('idle-check');
  assert.equal(t.state().prompt.kind, 'idle', 'and reading for too long is checked on');
});

test('no example task is shown in a text box, where the screen reader would pick it up', () => {
  for (const file of ['popup.js', 'overlay.js']) assert.doesNotMatch(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), /CS ?246/i);
});
