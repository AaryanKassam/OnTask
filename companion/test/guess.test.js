// The guess at the task: what the model is asked, and which answers are kept.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, test } from 'node:test';

let answer = {};
let asked = null;
const server = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  asked = JSON.parse(body);
  res.end(JSON.stringify({ message: { content: JSON.stringify(answer) } }));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
after(() => server.close());
process.env.OLLAMA_HOST = `http://127.0.0.1:${server.address().port}`;
const { inferTask, seenOnScreen } = await import('../src/vision.js');
const { toolbarHeight } = await import('../src/mac.js');

const guess = (task, screen, kind = 'document') => {
  answer = { kind, task };
  return inferTask({ model: 'm', app: 'Google Chrome', ...screen });
};

test('a guess that is on the screen is kept', async () => {
  assert.equal(await guess('buffer solutions lab report', { title: 'Lab 4', lines: ['Buffer Solutions and Titration Curves', 'CHEM 120 Lab 4 Report'], image: 'x' }), 'buffer solutions lab report');
  assert.equal(await guess('learning day trading', { title: 'How to trade - YouTube', lines: ['Day trading'] }), 'learning day trading');
});

test('a guess that is nowhere on the screen is dropped', async () => {
  assert.equal(await guess('CS 246 final review', { title: 'Inbox', lines: ['Your weekly mix', 'Final notice: a book is due for review'], image: 'x' }), null);
  assert.equal(await guess('CHEM 125 lab', { title: 'CHEM 120 lab', lines: ['CHEM 120'] }), null, 'the wrong number is the wrong course');
});

test('nothing specific on screen is no guess', async () => {
  assert.equal(await guess('managing personal tasks', { title: 'Inbox', lines: ['Inbox'], image: 'x' }, 'inbox'), null);
  assert.equal(await guess('watching videos', { title: 'Videos', lines: ['Home', 'Videos'], image: 'x' }, 'home page or feed'), null);
  asked = null;
  assert.equal(await inferTask({ model: 'm', app: 'Finder' }), null);
  assert.equal(asked, null, 'nothing to look at: the model isn’t asked');
});

test('the instructions hold no example task for the model to repeat', async () => {
  await guess('x', { title: 'x' });
  assert.doesNotMatch(asked.messages[0].content, /\d{3}|CS|algebra|cover letter/);
});

test('course codes match however they are spaced, and other alphabets work', () => {
  assert.ok(seenOnScreen('CS246 pointers', 'CS 246: Pointers and references'));
  assert.ok(seenOnScreen('線形代数', '線形代数 第3章'));
  assert.ok(seenOnScreen('testing temperature sensor data logging', 'def read_temperature(sensor): pytest tests'));
  assert.ok(!seenOnScreen('project notes', 'project notes'), 'filler alone names nothing');
});

test('only the toolbar is cut off a browser window', () => {
  assert.equal(toolbarHeight(900, 780), 120);
  assert.equal(toolbarHeight(797, 797), 0, 'full screen');
  assert.equal(toolbarHeight(900, 400), 0, 'developer tools are docked below, or it’s another window');
  assert.equal(toolbarHeight(900, 0), 0);
});
