// A press is answered straight away, whatever else is going on: a page that
// doesn't respond, a model that takes its time, a prompt that can't be shown.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installChrome } from './chrome-mock.mjs';

const LIMIT_MS = 100; // in here there's no browser to wait for
const MIN = 60_000;

// Chrome's own model, with the test deciding what it says and when.
const model = { state: 'available', asked: [], answer: () => ({}) };
globalThis.LanguageModel = {
  availability: () => model.checking ?? Promise.resolve(model.state),
  create: () => model.loading ?? Promise.resolve({
    clone: async () => ({
      destroy() {},
      prompt: async (text) => {
        model.asked.push(text);
        return JSON.stringify(await model.answer(text));
      },
    }),
  }),
};

const t = installChrome({ tabs: [{ id: 1, url: 'https://uni.test/lab', title: 'Titration lab' }] });
await import('../background.js');
chrome.runtime.onInstalled.fire({ reason: 'install' });
await t.settle(60);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function answered(msg) {
  const late = Symbol('late');
  assert.notEqual(await Promise.race([t.send(msg), wait(LIMIT_MS).then(() => late)]), late, `${msg.type} was kept waiting`);
}
const begin = async (task) => {
  await t.send({ type: 'stop' });
  await t.send({ type: 'start', task });
  await t.settle();
};

test('a page that never responds doesn’t hold up a press', async () => {
  await begin('titration');
  t.tabs.push({ id: 2, windowId: 1, status: 'complete', stuck: true });
  await t.visit(2, 'https://www.youtube.com/watch?v=goals', 'Top goals - YouTube');
  t.now += 60_000;
  chrome.idle.onStateChanged.fire('idle'); // starts reading the page
  await t.settle();
  await answered({ type: 'pause' });
  await answered({ type: 'unpause' });
  await answered({ type: 'get-view' });
  await answered({ type: 'stop' });
});

test('a break still starts when its card would land off the screen', async () => {
  await t.visit(3, 'chrome://newtab/', 'New Tab');
  await begin('titration');
  t.offScreen = true;
  const shown = t.windows.length;
  await t.send({ type: 'take-break' });
  t.offScreen = false;
  assert.equal(t.state().timer.phase, 'break');
  assert.equal(t.windows.length, shown + 1, 'and the card opens where Chrome puts it');
});

test('when the title doesn’t say, the model reads the page, and nothing waits for it', async () => {
  let say;
  model.answer = () => new Promise((r) => (say = r));
  t.tabs.push({ id: 4, windowId: 1, status: 'complete', page: { lines: ['Phenolphthalein turns pink in a base.'], totalWords: 6 } });
  await begin('titration');
  await t.visit(4, 'https://wiki.test/p', 'Phenolphthalein');
  assert.equal(t.state().current.reason, 'Checking the page');
  await wait(1100);
  assert.match(model.asked.at(-1), /turns pink in a base/);
  await answered({ type: 'pause' });
  await answered({ type: 'unpause' });
  await wait(1100);
  say({ about: 'An acid and base indicator', verdict: 'on' });
  await t.settle();
  assert.equal(t.state().current.verdict, 'on');
  assert.equal(t.state().current.reason, 'An acid and base indicator');
});

test('a page passed over within a second isn’t read', async () => {
  model.answer = () => ({ about: 'x', verdict: 'on' });
  const before = model.asked.length;
  await t.visit(5, 'https://a.test/', 'Morning headlines');
  await t.visit(6, 'https://b.test/', 'Evening headlines');
  await wait(1100);
  assert.equal(model.asked.length, before + 1);
});

test('the model alone never calls a page off task; a known distraction and the model together do', async () => {
  model.answer = () => ({ about: 'Something else', verdict: 'off' });
  await t.visit(7, 'https://calculator.test/', 'Scientific calculator');
  await wait(1100);
  assert.equal(t.state().current.verdict, 'ambiguous');
  await t.visit(8, 'https://www.youtube.com/watch?v=x', 'Best saves - YouTube');
  await wait(1100);
  assert.equal(t.state().current.verdict, 'off');
});

test('one shared word on a distraction site isn’t enough, and a disagreement is only a maybe', async () => {
  model.answer = () => ({ about: 'Football goals', verdict: 'off' });
  await t.visit(12, 'https://www.youtube.com/watch?v=t', 'Titration FC best goals - YouTube');
  assert.equal(t.state().current.verdict, 'on', 'until it has been read');
  await wait(1100);
  assert.equal(t.state().current.verdict, 'ambiguous');
});

test('“This counts” stands, even if the model was still reading', async () => {
  let say;
  model.answer = () => new Promise((r) => (say = r));
  await t.visit(13, 'https://www.youtube.com/watch?v=z', 'Relaxing rain - YouTube');
  await wait(1100);
  t.session.state.driftStart = t.now - 10 * MIN;
  await t.fire('dwell');
  await t.answer('drift-allow');
  assert.equal(t.state().current.verdict, 'on');
  say({ about: 'Rain sounds', verdict: 'off' });
  await t.settle();
  assert.equal(t.state().current.verdict, 'on');
});

test('asking Chrome whether the model is there doesn’t hold up a press', async () => {
  model.checking = new Promise(() => {});
  t.now += 2 * MIN;
  await t.visit(14, 'https://d.test/', 'Something new');
  await answered({ type: 'pause' });
  await answered({ type: 'unpause' });
  model.checking = null;
});

test('a page that can’t be read in time is judged by its title', async () => {
  model.answer = () => ({ about: 'By its title', verdict: 'unsure' });
  t.now += 2 * MIN;
  t.tabs.push({ id: 15, windowId: 1, status: 'complete', stuck: true });
  await t.visit(15, 'https://e.test/', 'Stuck page');
  await wait(3300);
  assert.equal(t.state().current.reason, 'By its title');
});

test('an answer about the last task is dropped', async () => {
  let say;
  model.answer = () => new Promise((r) => (say = r));
  await t.visit(9, 'https://c.test/', 'Quarterly figures');
  await wait(1100);
  model.answer = () => ({ about: 'Figures', verdict: 'ambiguous' });
  await t.send({ type: 'set-task', task: 'Budget' });
  say({ about: 'Old answer', verdict: 'on' });
  await t.settle();
  assert.notEqual(t.state().current.reason, 'Old answer');
});

test('a reading cut short, because Chrome stopped the background, is done again', async () => {
  const s = t.session.state;
  Object.assign(s.current, { checking: true, enteredAt: t.now });
  s.cache = {};
  model.answer = () => ({ about: 'A second look', verdict: 'on' });
  t.now += MIN;
  await t.fire('tick');
  await wait(1100);
  assert.equal(t.state().current.reason, 'A second look');
});

test('a guess has to be readable on the page', async () => {
  t.tabs.push({ id: 10, windowId: 1, status: 'complete', page: { lines: ['Week 9: paging and virtual memory'], totalWords: 6 } });
  await t.visit(10, 'https://notes.test/', 'Untitled');
  await begin(null);
  model.answer = () => ({ kind: 'document', task: 'CS 246 assignment 3' });
  await t.send({ type: 'guess-now' });
  assert.equal(t.state().mode, 'observing');
  assert.equal(t.state().guessFailed, true);
  model.answer = () => ({ kind: 'document', task: 'Paging and virtual memory' });
  await t.send({ type: 'guess-now' });
  assert.equal(t.state().guess, 'Paging and virtual memory');
});

test('without the model, pages are judged by their titles as before', async () => {
  model.state = 'unavailable';
  t.now += 2 * MIN;
  await begin('titration');
  const before = model.asked.length;
  await t.visit(11, 'https://www.youtube.com/watch?v=y', 'Funny cats - YouTube');
  assert.equal(t.state().current.verdict, 'off');
  assert.equal(model.asked.length, before);
});

test('a model that never finishes loading leaves the page to its title', async () => {
  const real = AbortSignal.timeout;
  let expire;
  AbortSignal.timeout = () => {
    const c = new AbortController();
    expire = () => c.abort(new Error('took too long'));
    return c.signal;
  };
  const { judgePage } = await import('../model.js?fresh');
  model.state = 'available';
  model.loading = new Promise(() => {});
  const answer = judgePage('titration', { domain: 'a.test', title: 'A', text: '' });
  await wait(20);
  expire();
  assert.equal(await answer, null);
  AbortSignal.timeout = real;
});
