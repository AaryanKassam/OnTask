// Times every response OnTask gives, in a real Chromium, on the version that
// goes to the store. Fails if any takes longer than half a second.
//
//   npm run pack && npm run speed
//
// The clock runs from the click to the first frame that shows the result, with
// the page slowed four times to stand in for an old laptop. Each is done
// several times, and it's the slowest that has to pass.

import { openStore } from './open.mjs';

const LIMIT_MS = 500;
const ROUNDS = 5;
const SLOWED = 4;

const app = await openStore();
const { context } = app;
process.on('uncaughtException', async (err) => {
  console.error(err);
  await Promise.race([context.close(), new Promise((r) => setTimeout(r, 2000))]);
  process.exit(1);
});
const times = new Map();
const note = (name, ms) => times.set(name, [...(times.get(name) ?? []), ms]);

async function slow(page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOWED });
}

// Presses something in the page and waits, frame by frame, for what it should
// lead to. Both are functions run in the page.
async function press(page, name, act, shown) {
  const ms = await page.evaluate(async ([a, b]) => {
    const [act, shown] = [a, b].map((f) => (0, eval)(`(${f})`));
    const start = performance.now();
    act();
    while (!shown()) {
      if (performance.now() - start > 5000) return Infinity;
      await new Promise(requestAnimationFrame);
    }
    await new Promise(requestAnimationFrame);
    return performance.now() - start;
  }, [String(act), String(shown)]);
  note(name, ms);
}

// The same, when what follows happens somewhere else.
async function until(name, act, done) {
  const start = performance.now();
  await act();
  while (!(await done())) {
    if (performance.now() - start > 5000) return note(name, Infinity);
    await new Promise((r) => setTimeout(r, 5));
  }
  note(name, performance.now() - start);
}

// For setting up, not timed.
async function ready(what, done) {
  for (let i = 0; i < 150; i++) {
    if (await done()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Waited too long for ${what}`);
}

const button = (label) => `() => [...document.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent === '${label}').click()`;
const has = (label) => `() => [...document.querySelectorAll('button')].some((b) => b.offsetParent && b.textContent === '${label}')`;
const says = (sel, text) => `() => document.querySelector('${sel}')?.textContent.includes('${text}')`;
const now = (f) => `(${f})()`; // to run one of these in the page straight away
const card = async (page) => (await page.locator('ontask-prompt').count()) > 0;

const work = await context.newPage();
await work.goto('https://work.test/lab');

for (let i = 0; i < ROUNDS; i++) {
  // Opening the panel with the background asleep, as it is after 30 seconds.
  const cdp = await context.browser().newBrowserCDPSession();
  await ready('the background to stop', async () => {
    const target = (await cdp.send('Target.getTargets')).targetInfos.find((x) => x.type === 'service_worker' && x.url.includes(app.id));
    if (target) {
      await cdp.send('Target.closeTarget', { targetId: target.targetId });
      await new Promise((r) => setTimeout(r, 200)); // asking again sooner keeps it alive
    }
    return !target;
  });
  const panel = await context.newPage();
  await slow(panel);
  let start = performance.now();
  await panel.goto(`chrome-extension://${app.id}/popup.html`, { waitUntil: 'commit' });
  await panel.waitForFunction(() => document.querySelector('#main')?.childElementCount, null, { polling: 'raf' });
  note('Open the panel, background asleep', performance.now() - start);
  start = performance.now();
  await panel.reload({ waitUntil: 'commit' });
  await panel.waitForFunction(() => document.querySelector('#main')?.childElementCount, null, { polling: 'raf' });
  note('Open the panel', performance.now() - start);

  await panel.getByRole('button', { name: 'Start', exact: true }).waitFor();

  // A session, and everything that can be pressed during one.
  await panel.fill('#task-input', 'Buffer solutions lab report');
  await press(panel, 'Start a session', button('Start'), has('End session'));
  await press(panel, 'Pause', button('Pause'), has('Resume'));
  await press(panel, 'Resume', button('Resume'), has('Pause'));
  await press(panel, 'Take a break', button('Take a break'), has('Skip break'));
  await press(panel, 'Skip a break', button('Skip break'), has('Take a break'));
  await press(panel, 'Change the task: open', button('Change'), () => !!document.querySelector('#task-input'));
  await panel.fill('#task-input', `Titration lab ${i}`);
  await press(panel, 'Change the task: save', button('Change'), says('.task strong', `Titration lab ${i}`));
  await press(panel, 'Smaller view', () => document.querySelector('#reduce').click(), () => !!document.querySelector('#glance b'));
  await press(panel, 'Expand', () => document.querySelector('#expand').click(), () => !!document.querySelector('#time')?.textContent);
  await press(panel, 'Change the timer', () => {
    const timer = document.querySelector('#timer');
    timer.value = 'deep';
    timer.onchange();
  }, () => document.querySelector('#time').textContent.startsWith('1:'));
  await press(panel, 'Open settings', () => document.querySelector('#settings-toggle').click(), () => !!document.querySelector('#settings').offsetParent);
  await press(panel, 'Close settings', () => document.querySelector('#settings-toggle').click(), () => !!document.querySelector('#home').offsetParent);
  await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'save-settings', settings: { timer: 'pomodoro' } }));

  // Ending it closes the panel.
  const closed = panel.waitForEvent('close', { timeout: 5000 });
  start = performance.now();
  await panel.evaluate(now(button('End session'))).catch(() => {});
  await closed;
  note('End the session', performance.now() - start);

  const second = await app.panel();
  await slow(second);
  await second.getByRole('button', { name: 'Continue', exact: true }).waitFor();
  await press(second, 'Continue the last session', button('Continue'), has('End session'));
  await second.evaluate(() => chrome.runtime.sendMessage({ type: 'stop' }));

  // Guessing: the answer takes as long as it takes, but the press is answered.
  await second.getByRole('button', { name: 'Start', exact: true }).waitFor();
  await press(second, 'Start without a task', button('Start'), has('Guess now'));
  await press(second, 'Guess now', button('Guess now'), () => /Looking|Nothing here/.test(document.querySelector('#countdown')?.textContent) || document.querySelector('.question')?.textContent.startsWith('Working on'));

  // The question follows them to their page, and goes when it's answered. The
  // second page never finishes loading, which mustn't hold its card up.
  await until('Card on the page you switch to', () => work.bringToFront(), () => card(work));
  await until('Close a card', () => work.keyboard.press('Tab').then(() => second.evaluate(async () => {
    const { state } = await chrome.storage.session.get('state');
    chrome.runtime.sendMessage({ type: 'answer', promptId: state.prompt.id, action: 'ask-set', value: 'Buffer solutions lab' });
  })), async () => !(await card(work)));
  await ready('the work page to be judged', async () => (await app.state()).current?.verdict === 'on'); // so there's a page to go back to
  const video = await context.newPage();
  await slow(video);
  await until('Judge the page you switch to', () => video.goto('https://www.youtube.com/watch', { waitUntil: 'commit' }), async () => (await app.state()).current?.verdict === 'off');
  await until('Off-task card on a page still loading', () => second.evaluate(async () => {
    const { state } = await chrome.storage.session.get('state');
    await chrome.storage.session.set({ state: { ...state, driftStart: Date.now() - 600_000 } });
    chrome.alarms.create('dwell', { when: Date.now() });
  }), () => card(video));
  await until('Back to task', () => second.evaluate(async () => {
    const { state } = await chrome.storage.session.get('state');
    chrome.runtime.sendMessage({ type: 'answer', promptId: state.prompt.id, action: 'drift-back' });
  }), async () => (await app.state()).current?.domain === 'work.test' && !(await card(video)));
  await second.evaluate(() => chrome.runtime.sendMessage({ type: 'stop' }));
  await video.close();
  await second.close();
}
await context.close();

let late = 0;
console.log(`${'Response'.padEnd(42)} median   slowest`);
for (const [name, all] of times) {
  all.sort((a, b) => a - b);
  const slowest = all.at(-1);
  late += slowest > LIMIT_MS;
  console.log(`${name.padEnd(42)} ${String(Math.round(all[all.length >> 1])).padStart(4)} ms  ${String(Math.round(slowest)).padStart(5)} ms${slowest > LIMIT_MS ? '  TOO SLOW' : ''}`);
}
if (app.errors.length) console.log('Errors on the pages:', app.errors);
console.log(late ? `${late} of ${times.size} took longer than ${LIMIT_MS} ms` : `All ${times.size} within ${LIMIT_MS} ms, ${ROUNDS} times each`);
process.exit(late || app.errors.length ? 1 : 0);
