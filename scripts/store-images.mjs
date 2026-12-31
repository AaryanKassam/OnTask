#!/usr/bin/env node
// Takes the Chrome Web Store pictures in docs/store from the packed version, on
// made-up pages with example numbers. Run "npm run pack" first.

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openStore } from '../extension/test/browser/open.mjs';

const out = resolve(import.meta.dirname, '../docs/store');
const app = await openStore();
const { context } = app;
const MIN = 60_000;

const STYLE = '<style>body { margin: 0; background: #fffefa; color: #17201b; font: 19px/1.65 Georgia, serif; } main { width: 740px; padding: 40px 110px; } h1 { font-size: 38px; line-height: 1.2; } h2 { margin-top: 44px; }</style>';
const LESSON = `<title>MATH 136: Eigenvalues and eigenvectors</title>${STYLE}<main><h1>Eigenvalues and eigenvectors</h1><p>Let A be an n by n matrix. A nonzero vector v is an eigenvector of A if Av is a scalar multiple of v. That scalar is the eigenvalue belonging to v.</p><h2>Finding them</h2><p>Rewrite the condition as (A − λI)v = 0. A nonzero solution exists exactly when the determinant of A − λI is zero, so the eigenvalues are the roots of the characteristic polynomial.</p><p>For each root, solve the homogeneous system to find its eigenvectors. Together with zero they form a subspace, the eigenspace.</p></main>`;
const NEWS = `<title>Trade deadline: five moves to watch</title>${STYLE}<main><h1>Trade deadline: five moves to watch</h1><p>With two weeks to go, half the league is still deciding whether to buy or sell. These are the deals that would change the most.</p><p>The first is the one everyone expects, and the price keeps climbing. A contender with cap room and two first-round picks is hard to outbid.</p></main>`;
await context.route('https://course.example.com/**', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: LESSON }));
await context.route('https://sports.example.com/**', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: NEWS }));

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const page = await context.newPage();
await page.setViewportSize({ width: 1280, height: 800 });
const panel = await app.panel();
const send = (msg) => panel.evaluate((m) => chrome.runtime.sendMessage(m), msg);
const change = (patch) => panel.evaluate(async (p) => {
  const { state } = await chrome.storage.session.get('state');
  await chrome.storage.session.set({ state: { ...state, ...p } });
}, patch);

// The question it opens with.
await page.goto('https://course.example.com/eigenvalues');
await page.bringToFront();
await send({ type: 'stop' });
await send({ type: 'start', task: null });
await pause(600);
await page.screenshot({ path: join(out, '1-ask.png') });

// A session going well, with the panel where Chrome would open it.
await send({ type: 'set-task', task: 'MATH 136 eigenvalues' });
await pause(300);
const now = Date.now();
const { timer, stats } = await app.state();
await change({
  timer: { ...timer, blocksDone: 2, phaseStartedAt: now - 9 * MIN, endsAt: now + 16 * MIN },
  stats: { ...stats, onMs: 52 * MIN, offMs: 6 * MIN, drifts: 2, driftDomains: { 'sports.example.com': 6 * MIN } },
});
await pause(500);
const shot = (await panel.locator('body').screenshot()).toString('base64');
await page.evaluate((src) => {
  const img = new Image();
  img.src = `data:image/png;base64,${src}`;
  img.style.cssText = 'position: fixed; top: 12px; right: 28px; border: 1px solid #97a19a';
  document.body.append(img);
}, shot);
await page.bringToFront(); // taking the panel's picture put it in front
await pause(200);
await page.screenshot({ path: join(out, '3-panel.png') });

// Two minutes somewhere else.
await page.goto('https://sports.example.com/deadline');
await pause(1500);
await change({ driftStart: Date.now() - 4 * MIN - 5000, current: { ...(await app.state()).current, verdict: 'off' } });
await panel.evaluate(() => chrome.alarms.create('dwell', { when: Date.now() }));
await page.locator('ontask-prompt').waitFor({ state: 'attached', timeout: 20_000 });
await pause(400);
await page.screenshot({ path: join(out, '2-drift.png') });

// The small tile: the target, on OnTask's green.
const font = "-apple-system, 'Segoe UI', sans-serif";
await page.setViewportSize({ width: 440, height: 280 });
await page.setContent(`<body style="margin:0;height:280px;display:flex;align-items:center;justify-content:center;gap:28px;background:#1f5c42;color:#f7faf7;font:700 46px ${font};letter-spacing:-0.02em"><svg viewBox="0 0 100 100" width="132" fill="none" stroke="#f7faf7"><circle cx="50" cy="50" r="41" stroke-width="14"/><circle cx="50" cy="50" r="17" stroke-width="12"/></svg>OnTask</body>`);
await page.screenshot({ path: join(out, 'tile.png') });
await context.close();
if (app.errors.length) throw new Error(app.errors.join('\n'));

for (const [name, w, h] of [['1-ask', 1280, 800], ['2-drift', 1280, 800], ['3-panel', 1280, 800], ['tile', 440, 280]]) {
  const png = readFileSync(join(out, `${name}.png`));
  if (png.readUInt32BE(16) !== w || png.readUInt32BE(20) !== h) throw new Error(`${name} is the wrong size`);
}
console.log(out);
process.exit(); // a picture that never arrives would keep it waiting
