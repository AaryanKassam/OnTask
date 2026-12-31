// Watches the screen while a session is running. It checks which app is in
// front every few seconds (cheap), and only takes a screenshot for the model
// when that changes or the last judgment is a couple of minutes old.
//
// When Chrome with the extension is in front, the extension does the
// prompting and this only feeds it a better verdict. For every other app,
// sustained drift gets a macOS notification, using the same dwell rule.

import * as defaultMac from './mac.js';
import { judgeScreen } from './vision.js';

const AWAY_APPS = ['loginwindow', 'ScreenSaverEngine']; // locked or screensaver
const RECHECK_MS = 2 * 60_000;
const PROMPTS_PER_HOUR = 6;

export function createWatcher({ hub, model, intervalSec = 20, dwellSec = 120, log = () => {}, mac = defaultMac, judge = judgeScreen, now = Date.now }) {
  let timer = null;
  let running = false;
  let last = null; // { key, at, result }
  let offSince = null;
  let lastPromptAt = null;
  let promptTimes = [];
  let sessionKey = null; // the session and its task: a new task needs new judgments
  let forceShot = false; // set by checkNow(): the page changed even if the title didn't

  function reset() {
    last = null;
    offSince = null;
    lastPromptAt = null;
  }

  async function check() {
    const session = hub.state.session;
    if (!session) {
      if (sessionKey) reset();
      sessionKey = null;
      hub.setWatcher('idle', 'Waiting for a session to start');
      return;
    }
    const current = `${session.id}|${session.task}`;
    if (current !== sessionKey) {
      reset();
      sessionKey = current;
    }
    if (session.timer?.phase === 'break') {
      reset(); // their time: no screenshots, and nothing they do is drift
      hub.setWatcher('idle', 'On a break');
      return;
    }

    if (session.pausedAt) {
      reset();
      hub.setWatcher('idle', 'Paused');
      return;
    }

    if (session.untitled) {
      reset(); // nothing to judge against until Chrome has asked
      hub.setWatcher('idle', 'Waiting to hear what the task is');
      return;
    }

    let front;
    try {
      front = await mac.frontmost();
    } catch {
      hub.setWatcher('no-permission', 'Allow your terminal to control System Events (Privacy & Security → Automation).');
      return;
    }
    if (AWAY_APPS.includes(front.app)) {
      offSince = null; // screen locked: they walked away, that's not drift
      return;
    }

    const t = now();
    const key = `${front.app}|${front.title}`;
    if (forceShot || !last || last.key !== key || t - last.at >= RECHECK_MS) {
      forceShot = false;
      let image;
      try {
        image = await mac.screenshot();
      } catch (err) {
        hub.setWatcher('no-permission', err instanceof defaultMac.PermissionError ? 'Turn on Screen Recording for your terminal (Privacy & Security), then restart it.' : String(err.message));
        return;
      }
      const result = await judge({ model, task: session.task, app: front.app, title: front.title, image });
      // The model takes a few seconds. If the session ended, the task changed
      // or a break started meanwhile, this answer is about something else.
      const latest = hub.state.session;
      if (!latest || `${latest.id}|${latest.task}` !== sessionKey || latest.untitled || latest.pausedAt || latest.timer?.phase === 'break') return;
      last = { key, at: t, result };
      hub.setScreen({ app: front.app, title: front.title, ...result, at: t });
      hub.setWatcher('watching', `${front.app} · ${result.activity}`);
      log(`${front.app.padEnd(16)} ${result.verdict.padEnd(9)} ${result.activity} (${(result.ms / 1000).toFixed(1)}s)`);
    }

    const { verdict, activity } = last.result;
    const extensionHandles = defaultMac.BROWSERS.includes(front.app) && hub.state.devices.extension;
    if (verdict === 'on' || extensionHandles) {
      offSince = null;
      return;
    }
    offSince ??= t;
    const threshold = dwellSec * 1000 * (verdict === 'ambiguous' ? 2 : 1);
    promptTimes = promptTimes.filter((p) => t - p < 3600_000);
    const quietLongEnough = lastPromptAt === null || t - lastPromptAt >= threshold * 2;
    if (t - offSince >= threshold && quietLongEnough && promptTimes.length < PROMPTS_PER_HOUR) {
      lastPromptAt = t;
      promptTimes.push(t);
      const mins = Math.round((t - offSince) / 60_000);
      await mac.notify('You’re off task', `${mins >= 1 ? `${mins} min` : 'A while'} on ${front.app}: ${activity}. Back to “${session.task}”?`);
      log(`notified: off task in ${front.app}`);
    }
  }

  let busy = false;
  let again = false;

  async function loop() {
    if (!running) return;
    clearTimeout(timer);
    if (busy) {
      again = true; // a check is in flight; run another right after it
      return;
    }
    busy = true;
    try {
      await check();
    } catch (err) {
      hub.setWatcher('error', String(err.message ?? err));
      log(`watcher error: ${err.message ?? err}`);
    }
    busy = false;
    if (!running) return;
    if (again) {
      again = false;
      timer = setTimeout(loop, 0);
    } else timer = setTimeout(loop, intervalSec * 1000);
  }

  return {
    start() {
      running = true;
      loop();
    },
    stop() {
      running = false;
      clearTimeout(timer);
    },
    // The extension saw a tab change: look now instead of at the next tick.
    checkNow() {
      forceShot = true;
      if (running) loop();
    },
    check, // exposed for tests
  };
}
