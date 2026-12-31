// Scores the on-device model on made-up pages, inside a real Chrome that has
// it. Not part of CI: the model is a 4 GB download. From the repo root:
//
//   node extension/test/model/run.mjs <chrome profile folder> [unseen]
//
// The folder must be one Chrome has already downloaded the model into.

import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { classifyPage, inferTask, isDistraction } from '../../classifier.js';
import * as cases from './cases.mjs';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9378;
const [JUDGE, GUESS] = process.argv[3] === 'unseen' ? [cases.UNSEEN_JUDGE, cases.UNSEEN_GUESS] : [cases.JUDGE, cases.GUESS];
const extension = resolve(import.meta.dirname, '../..');
const child = spawn(CHROME, ['--headless=new', `--user-data-dir=${resolve(process.argv[2])}`, `--remote-debugging-port=${PORT}`, '--no-first-run', '--enable-unsafe-extension-debugging', 'about:blank'], { stdio: 'ignore' });

let browser;
for (let i = 0; i < 40 && !browser; i++) {
  await new Promise((r) => setTimeout(r, 250));
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch(() => null);
}
try {
  const cdp = await browser.newBrowserCDPSession();
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: extension });
  const page = await browser.contexts()[0].newPage();
  await page.goto(`chrome-extension://${id}/offscreen.html`);
  console.log('model:', await page.evaluate(async () => (await import('./model.js')).modelState()));

  const timed = (name, args) => page.evaluate(async ([n, a]) => {
    const model = await import('./model.js');
    const start = performance.now();
    const out = await model[n](...a);
    return { out, ms: Math.round(performance.now() - start) };
  }, [name, args]);

  await page.evaluate(async () => (await import('./model.js')).warmUp({ guessing: false }));
  const times = [];
  const score = { title: 0, model: 0, titleWrongOff: 0, modelWrongOff: 0 };
  for (const [task, where, right] of JUDGE) {
    const { out, ms } = await timed('judgePage', [task, { ...where, distraction: isDistraction(where.domain) }]);
    times.push(ms);
    const title = classifyPage({ task, ...where }).verdict;
    const ok = (v) => right === 'any' || v === right;
    score.title += ok(title);
    score.model += ok(out?.verdict);
    score.titleWrongOff += title === 'off' && right === 'on';
    score.modelWrongOff += out?.verdict === 'off' && right === 'on';
    if (!ok(out?.verdict)) console.log(`  judged ${out?.verdict}, not ${right}: ${task} / ${where.title} (${out?.reason})`);
  }
  console.log(`judging: titles ${score.title}/${JUDGE.length}, model ${score.model}/${JUDGE.length}. Work called off task: titles ${score.titleWrongOff}, model ${score.modelWrongOff}`);

  const guessed = { title: 0, model: 0 };
  for (const [where, right] of GUESS) {
    const { out, ms } = await timed('guessTask', [where]);
    times.push(ms);
    const ok = (task) => (right ? right.some((w) => task?.toLowerCase().includes(w)) : !task);
    guessed.title += ok(inferTask(where)?.task);
    guessed.model += ok(out?.task);
    console.log(`  ${ok(out?.task) ? 'ok   ' : 'WRONG'} ${where.title} -> ${out?.task}`);
  }
  console.log(`guessing: titles ${guessed.title}/${GUESS.length}, model ${guessed.model}/${GUESS.length}`);
  times.sort((a, b) => a - b);
  console.log(`time: ${times.at(-1)} ms at most, median ${times[times.length >> 1]} ms`);
} finally {
  await browser?.close().catch(() => {});
  child.kill();
}
