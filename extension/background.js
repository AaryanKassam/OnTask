// The monitoring loop. Runs only on tab changes, never on a polling timer:
//
//   observing  → ask what you're working on; if no answer in 20s, guess from
//                what's on screen
//   confirming → "Are you working on …?" is on screen, waiting for an answer
//   active     → classify each tab against the task; sustained drift prompts
//
// All state lives in chrome.storage.session because the service worker can be
// torn down between any two events.

import { PHONE } from './edition.js';
import { classifyPage, inferTask, domainOf, cleanTitle, isDistraction, isNeutralUrl, titleShape, tokenize } from './classifier.js';
import { initSync, connect as connectSync, getSync, pair, request as syncRequest, send as syncSend } from './sync.js';
import { analyzeText, readVisiblePage, studyAllowanceMs, studyPrompt } from './reading.js';
import { guessTask, judgePage, modelState, warmUp } from './model.js';

const DEFAULTS = { dwellSeconds: 120, timer: 'pomodoro', customFocusMin: 30, customBreakMin: 5, idleMinutes: 5, sound: true };
const ASK_SECONDS = 20; // how long to wait for "what are you working on?" before guessing
// Focus/break rhythms: focus, break, long break (minutes), long break every N blocks.
// Flowtime has no fixed focus length; its break is a fifth of the focus.
const TIMERS = {
  pomodoro: { focusMin: 25, breakMin: 5, longMin: 15, longEvery: 4 },
  sprint: { focusMin: 15, breakMin: 3, longMin: 10, longEvery: 4 },
  fiftyTwo: { focusMin: 52, breakMin: 17, longMin: 17, longEvery: 0 },
  deep: { focusMin: 90, breakMin: 20, longMin: 20, longEvery: 0 },
  flow: { flow: true },
};
function timerSpec(kind, settings) {
  if (kind === 'custom') return { focusMin: settings.customFocusMin, breakMin: settings.customBreakMin, longMin: settings.customBreakMin * 3, longEvery: 4 };
  return TIMERS[kind] ?? null;
}
const PROMPTS_PER_HOUR = 6;
const SNOOZE_MS = 5 * 60 * 1000;
const SETTLE_MS = 5000; // on a page this long before it's guessed from
const SAME_SCREEN_MS = 3 * 60_000; // a page that gave no guess isn't tried again sooner
const ELSEWHERE_RETRY_MS = 2 * 60_000; // the same, for other apps
const ASK_LIMIT = 3; // pages an unanswered question follows you to before it gives up
const EXPIRE_MS = 15_000; // "Reading?" and "Still with it?" go away this long after you move
const AWAY_LIMIT_MS = 60 * 60_000; // gone this long: the session ended when you left
const READ_LIMIT_MS = 2000; // a page that takes longer to hand over its text goes by its title
const GLANCE_MS = 1000; // pages left sooner than this aren't worth reading
const MODEL_CHECK_MS = 60_000; // how often to ask Chrome whether its model is there
const RESUME_WITHIN_MS = 30 * 60_000; // offer to pick a session back up after a restart
const MAX_CACHE = 300;
const HISTORY_LIMIT = 30;

// Chrome reports "idle" after a minute without typing, scrolling or clicking.
// That's early enough to ask about reading before the clock would pause; the
// idle limit in settings decides when to actually check in.
const STILL_SECONDS = 60;
chrome.idle.setDetectionInterval(STILL_SECONDS);

// --- alarms -----------------------------------------------------------------

// In the store version Chrome won't fire an alarm sooner than 30 seconds, so
// shorter waits also get a timeout. Both may fire: every handler checks that
// it's really due.
const MIN_ALARM_MS = 30_000;
const SESSION_ALARMS = ['observe', 'dwell', 'timer', 'tick', 'idle-check', 'prompt-expire'];
const timeouts = new Map();

async function setAlarm(name, when) {
  clearTimeout(timeouts.get(name));
  timeouts.delete(name);
  await chrome.alarms.create(name, { when });
  const wait = when - Date.now();
  if (wait >= MIN_ALARM_MS) return;
  const id = setTimeout(() => {
    timeouts.delete(name);
    onAlarm(name);
  }, Math.max(0, wait) + 50);
  id.unref?.(); // Node, in tests
  timeouts.set(name, id);
}

async function clearAlarm(name) {
  clearTimeout(timeouts.get(name));
  timeouts.delete(name);
  await chrome.alarms.clear(name);
}

// Only the session's own: 'sync' keeps the companion connected between sessions.
const clearSessionAlarms = () => Promise.all(SESSION_ALARMS.map(clearAlarm));

// --- storage ----------------------------------------------------------------

async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULTS, ...settings };
}

async function loadState() {
  const { state } = await chrome.storage.session.get('state');
  return state ?? { mode: 'off' };
}

async function saveState(s) {
  await chrome.storage.session.set({ state: s });
  updateBadge(s);
}

function updateBadge(s) {
  const drifting = s.mode === 'active' && !resting(s) && s.current?.verdict === 'off';
  let text = s.mode === 'observing' || s.mode === 'confirming' ? '?' : drifting ? 'off' : '';
  let color = text === 'off' ? '#b4410c' : '#58625c';
  if (s.mode === 'active' && s.pausedAt) text = 'II';
  else if (!text && s.mode === 'active' && s.timer) {
    const mins = s.timer.endsAt === null ? Math.floor((Date.now() - s.timer.phaseStartedAt) / 60_000) : Math.ceil((s.timer.endsAt - Date.now()) / 60_000);
    text = `${Math.max(0, mins)}m`;
    color = inBreak(s) ? '#b4410c' : '#1f5c42';
  }
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
}

const inBreak = (s) => s.timer?.phase === 'break';
// On a break or paused: nothing is judged, counted or asked.
const resting = (s) => inBreak(s) || !!s.pausedAt;

// Service workers can't play audio, so chimes go through an offscreen page.
async function playChime(always = false) {
  if (!always && !(await getSettings()).sound) return;
  try {
    const open = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    if (!open.length) {
      await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['AUDIO_PLAYBACK'], justification: 'Play OnTask alert chimes' });
    }
    await chrome.runtime.sendMessage({ target: 'offscreen', type: 'chime' });
  } catch (err) {
    console.warn('[OnTask] chime failed', err);
  }
}

// Events arrive concurrently; every read-modify-write of state goes through
// here, one at a time. A click waits for whatever is ahead of it, so nothing
// slow belongs inside: reading a page, asking a model, waiting on the
// companion and drawing on a page all happen outside, and come back in with
// what they found.
let queue = Promise.resolve();
function locked(fn) {
  const run = queue.then(() => fn());
  queue = run.catch((err) => console.error('[OnTask]', err));
  return run;
}

// --- pages and time ---------------------------------------------------------

function pageOf(tab) {
  const url = tab.url || tab.pendingUrl || '';
  return {
    tabId: tab.id,
    windowId: tab.windowId,
    url,
    domain: domainOf(url),
    title: cleanTitle(tab.title),
    // While a page loads Chrome reports its URL as the title; wait for the real one.
    placeholder: tab.status !== 'complete' && (!tab.title || url.includes(tab.title) || tab.title.includes('://')),
    neutral: isNeutralUrl(url),
    ours: url.startsWith(chrome.runtime.getURL('prompt.html')),
  };
}

// The same page, ignoring title changes that are only numbers (a ticking
// timer, an unread count). A real title change on the same address counts as
// a new page: YouTube and other single-page sites change the address first
// and the title a moment later.
const samePage = (next, prev) =>
  !!next && !!prev && next.tabId === prev.tabId && next.url === prev.url && next.placeholder === prev.placeholder && titleShape(next.title) === titleShape(prev.title);
const cacheKey = (p) => `${p.domain}|${p.title}`;
const placeKey = (p) => `${p.tabId}|${p.url}`;

function remember(s, page, result) {
  s.cache[cacheKey(page)] = result;
  const keys = Object.keys(s.cache);
  if (keys.length > MAX_CACHE) delete s.cache[keys[0]];
}

async function activePage() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab ? pageOf(tab) : null;
}

// A session started on the phone may not say what it's for. The timer runs, but
// nothing is judged until they've said, or confirmed a guess.
const UNTITLED = 'Focus';
const isAsking = (s) => s.mode === 'observing' || (s.mode === 'active' && s.untitled && s.asking);

// Credit the time since the last transition to whatever the current page was.
function accrue(s, now) {
  const c = s.current;
  if (!c) return;
  let ms = now - c.since;
  c.since = now;
  if (ms <= 0 || s.pausedAt) return;
  // The clock is brought up to date every minute, so a long gap means the
  // computer was asleep. Count the minute before it, not the whole night.
  if (ms > 3 * 60_000 && s.lastTick) ms = Math.min(ms, 60_000);
  if (s.mode === 'active' && !s.untitled) {
    const st = s.stats;
    if (inBreak(s)) st.breakMs = (st.breakMs || 0) + ms; // breaks are neither on nor off task
    else if (c.verdict === 'on') st.onMs += ms;
    else if (c.verdict === 'off') {
      st.offMs += ms;
      st.driftDomains[c.domain] = (st.driftDomains[c.domain] || 0) + ms;
    } else if (c.verdict === 'ambiguous') {
      st.ambiguousMs += ms;
      st.unclearDomains[c.domain] = (st.unclearDomains[c.domain] || 0) + ms;
    }
  }
}

// --- session lifecycle ------------------------------------------------------

function freshState(now, settings) {
  return {
    mode: 'observing',
    startedAt: now,
    activeSince: null,
    task: null,
    taskSource: null,
    guess: null,
    guessTokens: [],
    contextTokens: [],
    observeUntil: now + ASK_SECONDS * 1000,
    current: null,
    idle: false,
    blurred: false,
    awaySince: null,
    lastTick: null,
    guessedFrom: null, // the last screen that gave no guess: { key, at }
    guessFailed: false, // they pressed Guess and there was nothing to go on
    declinedGuesses: [],
    untitled: false, // running, but the task isn't known yet
    asking: false, // untitled, and waiting to guess
    endedId: null, // the session before this one, in case the companion missed its end
    pairAsked: false, // offered to pair a phone this session
    allowList: [], // sites that count for this task
    allowPages: [], // single pages that count, on sites that mostly don't
    cache: {},
    lastOnTask: null, // { tabId, url }
    dwellMultiplier: 1,
    driftStart: null,
    driftCounted: false,
    lastDriftPromptAt: null,
    snoozeUntil: 0,
    prompt: null,
    promptTimes: [],
    timer: null,
    pausedAt: null,
    pausedMs: 0, // earlier pauses, for a session with no timer
    syncId: null, // shared session id when linked through the companion
    screenAt: 0,
    screenWatching: false,
    stats: { onMs: 0, offMs: 0, ambiguousMs: 0, breakMs: 0, drifts: 0, idles: 0, driftDomains: {}, unclearDomains: {} },
  };
}

// `remote` is a session started on the phone: { id, timer }.
async function startSession(task, remote = null) {
  const settings = await getSettings();
  const old = await loadState();
  if (old.prompt) await hidePrompt(old);
  await clearSessionAlarms();
  const now = Date.now();
  const s = freshState(now, settings);
  s.endedId = old.syncId ?? old.endedId ?? null;
  const front = await chrome.windows.getLastFocused().catch(() => null);
  s.blurred = front?.focused === false;
  s.lastTick = now;
  await chrome.alarms.create('tick', { periodInMinutes: 1 });
  warmUp({ guessing: !task });
  if (task || remote) {
    await activate(s, task, remote ? 'remote' : 'declared', [], remote);
  } else {
    await ask(s);
  }
  await saveState(s);
  await evaluate();
}

// Ask first, then guess from what's on screen. The card follows them to the
// first page it can be shown on.
async function ask(s) {
  s.observeUntil = Date.now() + ASK_SECONDS * 1000;
  await setAlarm('observe', s.observeUntil);
  if (s.prompt) await hidePrompt(s);
  s.prompt = newPrompt('ask', { seconds: ASK_SECONDS });
}

// Back after a restart or a long time away: offer the task they were on.
async function offerResume(task) {
  await startSession(null);
  if (!task) return;
  const s = await loadState();
  if (s.prompt) await hidePrompt(s);
  await clearAlarm('observe');
  s.mode = 'confirming';
  s.guess = task;
  s.prompt = newPrompt('confirm', { guess: task, resumed: true });
  await showPrompt(s);
  await saveState(s);
}

async function activate(s, task, source, contextTokens, remote = null) {
  Object.assign(s, {
    mode: 'active',
    task: task || UNTITLED,
    untitled: !task,
    asking: !task,
    taskSource: source,
    contextTokens,
    activeSince: Date.now(),
    pausedAt: null,
    pausedMs: 0,
    ...forgetJudgments(),
  });
  await clearAlarm('observe');
  if (remote?.timer) await adoptTimer(s, remote.timer);
  else await startTimer(s, await getSettings());
  // Share the session with the phone, unless it came from there.
  s.syncId = remote?.id ?? crypto.randomUUID();
  if (!remote) announce(s);
  else if (!remote.timer) shareTimer(s);
  if (s.untitled) await ask(s);
}

// `again` is for a companion that lost track of it, so phones aren't notified twice.
const announce = (s, again = false) => syncSend({ type: 'session-start', session: { id: s.syncId, task: s.task, untitled: s.untitled, startedAt: s.activeSince, timer: s.timer, pausedAt: s.pausedAt, again } });

// They've said, confirmed or changed what they're doing. Mid-session that keeps
// the timer, the stats and the phone.
async function nameTask(s, task, source, contextTokens = []) {
  if (s.mode !== 'active') return activate(s, task, source, contextTokens);
  await resetDrift(s);
  await clearAlarm('observe');
  Object.assign(s, { task, untitled: false, asking: false, taskSource: source, ...forgetJudgments(), contextTokens });
  if (s.syncId) syncSend({ type: 'session-update', id: s.syncId, task });
}

// What was judged against one task says nothing about the next.
const forgetJudgments = () => ({
  cache: {},
  allowList: [],
  allowPages: [],
  lastOnTask: null,
  current: null, // forces the page in front of them to be classified fresh
  driftStart: null,
  driftCounted: false,
  lastDriftPromptAt: null,
  snoozeUntil: 0,
  study: null,
  studyDeclined: {},
  screenAt: 0,
});

// The phone mirrors the timer, so every change goes to the companion.
function shareTimer(s) {
  if (s.syncId) syncSend({ type: 'session-update', id: s.syncId, timer: s.timer, pausedAt: s.pausedAt });
}

// --- focus/break timer ------------------------------------------------------

async function startTimer(s, settings) {
  const spec = timerSpec(settings.timer, settings);
  if (!spec) {
    s.timer = null;
    await clearAlarm('timer');
    return;
  }
  const now = Date.now();
  s.timer = { kind: settings.timer, ...spec, phase: 'focus', phaseStartedAt: now, endsAt: spec.flow ? null : now + spec.focusMin * 60_000, blocksDone: 0, isLong: false };
  await scheduleTimer(s);
}

async function scheduleTimer(s) {
  if (s.timer?.endsAt && !s.pausedAt) await setAlarm('timer', s.timer.endsAt);
  else await clearAlarm('timer');
}

// Take over a timer the phone started, mid-block, with its own lengths.
async function adoptTimer(s, timer) {
  s.timer = { kind: 'phone', focusMin: 25, breakMin: 5, longMin: 15, longEvery: 4, blocksDone: 0, isLong: false, ...timer };
  await scheduleTimer(s);
}

async function beginBreak(s, now) {
  const t = s.timer;
  // A block cut short before halfway doesn't count toward the long break.
  const counts = t.flow || !t.endsAt || now - t.phaseStartedAt >= (t.endsAt - t.phaseStartedAt) / 2;
  const blocksDone = t.blocksDone + (counts ? 1 : 0);
  const isLong = counts && !t.flow && t.longEvery > 0 && blocksDone % t.longEvery === 0;
  const minutes = t.flow ? Math.min(20, Math.max(2, Math.round((now - t.phaseStartedAt) / 5 / 60_000))) : isLong ? t.longMin : t.breakMin;
  s.timer = { ...t, phase: 'break', blocksDone, isLong, phaseStartedAt: now, endsAt: now + minutes * 60_000 };
  await scheduleTimer(s);
  await resetDrift(s); // no drift prompts on a break
  if (s.prompt) await hidePrompt(s);
  s.prompt = newPrompt('break', { minutes, blocksDone, isLong });
  await showPrompt(s);
  shareTimer(s);
}

// After a break, drift is measured from the moment focus resumes.
async function resumeFocus(s, now) {
  const t = s.timer;
  s.timer = { ...t, phase: 'focus', phaseStartedAt: now, endsAt: t.flow ? null : now + t.focusMin * 60_000 };
  await scheduleTimer(s);
  if (s.current && ['off', 'ambiguous'].includes(s.current.verdict)) {
    s.driftStart = now;
    await scheduleDwell(s);
  }
  shareTimer(s);
  if (s.untitled) {
    s.asking = true;
    await ask(s);
    await showPrompt(s);
  }
}

async function onTimer() {
  const s = await loadState();
  if (s.mode !== 'active' || s.pausedAt || !s.timer || s.timer.endsAt === null) return;
  const now = Date.now();
  if (now < s.timer.endsAt - 250) {
    await setAlarm('timer', s.timer.endsAt);
    return;
  }
  accrue(s, now);
  // A session planned on the phone has a set number of blocks.
  if (s.timer.phase === 'focus' && s.timer.blocks && s.timer.blocksDone + 1 >= s.timer.blocks) {
    const { task, current } = s;
    const endedAt = s.timer.endsAt;
    await stopSession({ endedAt, done: true });
    // The session is gone, so this card has nothing to answer to; it only closes.
    if (current?.tabId && !current.neutral) injectOverlay(current.tabId, { id: 'done', kind: 'done', task });
    else syncSend({ type: 'notify', title: 'Session done', body: task });
    playChime();
    return;
  }
  // The computer slept through the end of the block and the whole break with
  // it: they've had their break, so start the next block.
  const missedBreak = s.timer.phase === 'focus' && now - s.timer.endsAt >= s.timer.breakMin * 60_000;
  if (missedBreak) s.timer = { ...s.timer, blocksDone: s.timer.blocksDone + 1 };
  if (s.timer.phase === 'focus' && !missedBreak) {
    await beginBreak(s, now);
  } else {
    if (s.prompt) await hidePrompt(s);
    await resumeFocus(s, now);
    if (!s.untitled) {
      s.prompt = newPrompt('resume', { task: s.task });
      await showPrompt(s);
    }
  }
  await saveState(s);
  playChime();
}

// A break before the timer says so. In Flowtime this is the only way to get one.
async function takeBreak() {
  const s = await loadState();
  if (s.mode !== 'active' || s.pausedAt || s.timer?.phase !== 'focus') return;
  const now = Date.now();
  accrue(s, now);
  await beginBreak(s, now);
  await saveState(s);
}

// Stop the clock where it is, for a knock at the door. Unlike a break it has no
// end, so an hour later the session is over (see onTick).
async function pause() {
  const s = await loadState();
  if (s.mode !== 'active' || resting(s)) return;
  const now = Date.now();
  accrue(s, now);
  await resetDrift(s);
  if (s.prompt) await hidePrompt(s);
  await Promise.all(['timer', 'observe', 'idle-check'].map(clearAlarm));
  s.study = null;
  s.pausedAt = now;
  shareTimer(s);
  await saveState(s);
}

// The block moves whole, so what was left when they paused is still left.
async function unpause() {
  const s = await loadState();
  if (s.mode !== 'active' || !s.pausedAt) return;
  const now = Date.now();
  accrue(s, now);
  const by = now - s.pausedAt;
  if (s.timer) s.timer = { ...s.timer, phaseStartedAt: s.timer.phaseStartedAt + by, endsAt: s.timer.endsAt && s.timer.endsAt + by };
  s.pausedAt = null;
  s.pausedMs += by;
  s.current = null; // look at the page again
  await scheduleTimer(s);
  shareTimer(s);
  if (s.untitled) {
    s.asking = true;
    await ask(s);
  }
  await saveState(s);
  await evaluate();
}

async function skipBreak() {
  const s = await loadState();
  if (s.mode !== 'active' || !inBreak(s)) return;
  const now = Date.now();
  accrue(s, now);
  await resumeFocus(s, now);
  if (s.prompt?.kind === 'break') await hidePrompt(s);
  await saveState(s);
  await evaluate();
}

const summaryOf = (s, endedAt) => ({
  task: s.task,
  startedAt: s.activeSince,
  endedAt: Math.max(s.activeSince, endedAt),
  onMs: s.stats.onMs,
  offMs: s.stats.offMs,
  ambiguousMs: s.stats.ambiguousMs,
  drifts: s.stats.drifts,
  idles: s.stats.idles || 0,
  driftDomains: topDomains(s.stats.driftDomains),
});

async function record(summary) {
  const { history = [] } = await chrome.storage.local.get('history');
  await chrome.storage.local.set({ lastSummary: summary, history: [summary, ...history].slice(0, HISTORY_LIMIT) });
}

async function stopSession({ fromRemote = false, endedAt = null, done = false } = {}) {
  const s = await loadState();
  if (s.mode === 'off') return;
  if (s.syncId && !fromRemote) syncSend({ type: 'session-end', id: s.syncId, done });
  const now = Date.now();
  accrue(s, now);
  if (s.prompt) await hidePrompt(s);
  await clearSessionAlarms();
  if (s.task && s.activeSince) await record(summaryOf(s, endedAt ?? now));
  await chrome.storage.local.remove('checkpoint');
  // The companion may still be sending news of this session; don't rejoin it.
  await saveState({ mode: 'off', endedId: s.syncId });
}

// Once a minute: bring the clock up to date and save the session to disk, so
// a crash, an update or quitting Chrome doesn't lose it.
async function onTick() {
  const s = await loadState();
  if (s.mode === 'off') return;
  const now = Date.now();
  if (s.pausedAt && now - s.pausedAt >= AWAY_LIMIT_MS) return stopSession({ endedAt: s.pausedAt });
  const asleep = s.lastTick && now - s.lastTick >= AWAY_LIMIT_MS;
  const leftAt = asleep ? s.lastTick : s.idle ? s.awaySince : null;
  if (s.mode === 'active' && leftAt && now - leftAt >= AWAY_LIMIT_MS) {
    await stopSession({ endedAt: leftAt });
    const task = s.untitled ? null : s.task;
    if (s.idle && !asleep) await saveState({ mode: 'off', endedId: s.syncId, resume: true, resumeTask: task }); // ask when they're back
    else await offerResume(task);
    return;
  }
  accrue(s, now);
  s.lastTick = now;
  // Chrome stopped this worker while it was reading a page. Read it again.
  const lost = s.current?.checking && now - s.current.enteredAt >= 60_000;
  if (lost) s.current = null;
  await saveState(s);
  if (lost) await evaluate();
  if (s.mode === 'active') await chrome.storage.local.set({ checkpoint: { at: now, state: { ...s, prompt: null, current: null, cache: {} } } });
}

// A session cut off by Chrome closing or the extension updating.
async function recover(updated) {
  const { checkpoint } = await chrome.storage.local.get('checkpoint');
  if (!checkpoint?.state?.task) return startSession(null);
  await chrome.storage.local.remove('checkpoint');
  const { at, state: saved } = checkpoint;
  const recent = Date.now() - at < RESUME_WITHIN_MS;
  if (updated && recent) {
    // An update reloads the extension mid-session. Carry on as if it hadn't.
    const s = { ...freshState(Date.now(), await getSettings()), ...saved, idle: false, blurred: false, stillSince: null, lastTick: Date.now() };
    await clearSessionAlarms();
    await chrome.alarms.create('tick', { periodInMinutes: 1 });
    await scheduleTimer(s);
    await saveState(s);
    return evaluate();
  }
  await record(summaryOf(saved, at));
  await saveState({ mode: 'off', endedId: saved.syncId }); // so the phone isn't left in it
  return recent && !saved.untitled ? offerResume(saved.task) : startSession(null);
}

function topDomains(map, n = 5) {
  return Object.entries(map)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([domain, ms]) => ({ domain, ms }));
}

// --- the loop ---------------------------------------------------------------

// An unanswered question follows them to the next few pages. A break or
// "back to it" card that came up while they were in another app is shown once
// they return.
function shouldFollow(s, page) {
  const p = s.prompt;
  if (p.windowId) return false;
  if (p.kind === 'ask' || p.kind === 'confirm') return p.shownUrls.length < ASK_LIMIT && !p.shownUrls.includes(placeKey(page));
  if (['break', 'resume', 'pair'].includes(p.kind)) return !p.shownUrls.length;
  return false;
}

async function evaluate() {
  const s = await loadState();
  if (s.mode === 'off') return;
  if (s.blurred && !s.idle && s.current?.external) return; // the companion is watching that app
  const away = s.idle || s.blurred;
  const page = away ? null : await activePage();
  if (page?.ours) return; // our own prompt window, not somewhere the user went
  if (samePage(page, s.current)) return;

  const now = Date.now();
  accrue(s, now);
  s.current = page && { ...page, since: now, enteredAt: now, verdict: page.neutral ? 'neutral' : null, reason: null };
  if (!page) await resetDrift(s); // left the browser or went idle: we can't see them, so stop the clock

  const ready = page && !page.neutral && !page.placeholder;
  if (ready) await offerPairing(s);
  if (ready && s.prompt && shouldFollow(s, page)) await showPrompt(s);

  if (s.mode === 'active' && !s.untitled && !s.pausedAt && ready) {
    const cached = s.cache[cacheKey(page)];
    if (s.allowList.includes(page.domain) || s.allowPages.includes(cacheKey(page))) await applyVerdict(s, { verdict: 'on', reason: 'You said this counts' });
    else if (cached) await applyVerdict(s, cached);
    else {
      const guess = classifyPage({ task: s.task, contextTokens: s.contextTokens, domain: page.domain, title: page.title });
      if (s.screenWatching) {
        // The screen model has the final say. A title alone never marks a
        // page off task while it's looking; it's "checking" until it answers.
        syncSend({ type: 'check-now' });
        await applyVerdict(s, guess.verdict === 'on' ? guess : { verdict: 'ambiguous', reason: 'Checking the screen' });
      } else if ((guess.verdict !== 'on' || isDistraction(page.domain)) && (await modelReady())) {
        // One shared word is thin evidence on YouTube: an essay on World War I
        // would make a World Cup video work.
        await applyVerdict(s, guess.verdict === 'on' ? guess : { verdict: 'ambiguous', reason: 'Checking the page' });
        s.current.checking = true;
        judgeFromPage(page, s.task, guess);
      } else {
        remember(s, page, guess);
        await applyVerdict(s, guess);
      }
    }
  }
  // Neutral and still-loading pages leave any running drift clock alone.
  await saveState(s);
}

// Chrome can take most of a second to say whether its model is there, so this
// goes by its last answer and asks again on the side.
let modelCheckedAt = -Infinity;
async function modelReady() {
  if (Date.now() - modelCheckedAt > MODEL_CHECK_MS) checkModel();
  const { modelReady: ready = false } = await chrome.storage.session.get('modelReady');
  return ready;
}
async function checkModel() {
  modelCheckedAt = Date.now();
  await chrome.storage.session.set({ modelReady: (await modelState()) === 'available' });
}
checkModel();

// The title isn't enough to go on, so Chrome's model reads the page. It takes a
// second or two: only the page they're still on is read, and the answer is
// dropped if the task has changed by the time it comes.
let reading = 0;
async function judgeFromPage(page, task, fromTitle) {
  const turn = ++reading;
  await new Promise((r) => setTimeout(r, GLANCE_MS));
  if (turn !== reading) return;
  const { domain, title } = page;
  const answer = await judgePage(task, { domain, title, text: await pageText(page.tabId), distraction: isDistraction(domain) });
  await locked(async () => {
    const s = await loadState();
    if (s.mode !== 'active' || s.untitled || s.task !== task || s.screenWatching) return;
    const disagree = answer?.verdict === 'off' && fromTitle.verdict === 'on';
    const result = disagree ? { ...answer, verdict: 'ambiguous' } : answer ?? fromTitle;
    if (!s.allowPages.includes(cacheKey(page))) remember(s, page, result);
    if (s.current?.checking && samePage(page, s.current)) {
      accrue(s, Date.now());
      await applyVerdict(s, result);
    }
    await saveState(s);
  });
}

async function pageText(tabId) {
  const read = run(tabId, readVisiblePage).then(([frame]) => frame.result.lines.join('\n'));
  const giveUp = new Promise((r) => setTimeout(r, READ_LIMIT_MS, '')); // the page isn't responding
  // Nothing to read in a PDF, or a page Chrome doesn't let extensions read.
  return Promise.race([read, giveUp]).catch(() => '');
}

// With no phone paired, only half the distraction is covered. Asked once a
// session, when nothing else is being asked, until they say never again.
async function offerPairing(s) {
  if (s.mode !== 'active' || s.untitled || s.prompt || s.pairAsked || resting(s) || !(await wantsPhone())) return;
  s.pairAsked = true;
  s.prompt = newPrompt('pair');
}

async function wantsPhone() {
  if (!PHONE) return false;
  const { status, hub } = await getSync();
  // While the companion is starting there's no telling what's paired.
  const none = status === 'not-installed' || (status === 'connected' && !!hub && !(hub.devices.phones ?? []).length);
  if (!none) return false;
  const { neverPair } = await chrome.storage.local.get('neverPair');
  return !neverPair;
}

async function applyVerdict(s, { verdict, reason }) {
  const c = s.current;
  c.verdict = verdict;
  c.reason = reason;
  c.checking = false; // an answer still on its way doesn't replace this one
  if (verdict === 'on') {
    if (!c.external) s.lastOnTask = { tabId: c.tabId, url: c.url };
    await resetDrift(s);
  } else if (!resting(s) && !c.external) {
    // The clock runs across consecutive off-task pages, so hopping from one
    // video to the next doesn't restart it. Only returning to the task does.
    s.driftStart ??= c.enteredAt;
    await scheduleDwell(s);
  }
}

async function resetDrift(s) {
  s.driftStart = null;
  s.driftCounted = false;
  s.lastDriftPromptAt = null;
  await clearAlarm('dwell');
  if (s.prompt?.kind === 'drift') await hidePrompt(s);
}

// Off-task pages wait one dwell period; ambiguous ones wait two. An ignored
// prompt waits two more before asking again.
function dwellDueAt(s, settings) {
  const base = settings.dwellSeconds * 1000 * s.dwellMultiplier;
  const threshold = s.current?.verdict === 'ambiguous' ? base * 2 : base;
  let due = s.driftStart + threshold;
  if (s.lastDriftPromptAt) due = Math.max(due, s.lastDriftPromptAt + threshold * 2);
  return Math.max(due, s.snoozeUntil || 0);
}

async function scheduleDwell(s) {
  const settings = await getSettings();
  await setAlarm('dwell', Math.max(dwellDueAt(s, settings), Date.now() + 500));
}

async function onDwell() {
  const s = await loadState();
  const c = s.current;
  if (s.mode !== 'active' || resting(s) || !c || c.external || !s.driftStart || !['off', 'ambiguous'].includes(c.verdict)) return;
  const settings = await getSettings();
  const now = Date.now();
  const due = dwellDueAt(s, settings);
  if (now < due - 250) {
    await setAlarm('dwell', due);
    return;
  }
  s.promptTimes = s.promptTimes.filter((t) => now - t < 3600_000);
  if (s.promptTimes.length >= PROMPTS_PER_HOUR) {
    await setAlarm('dwell', s.promptTimes[0] + 3600_000);
    await saveState(s);
    return;
  }
  accrue(s, now);
  if (!s.driftCounted) {
    s.stats.drifts++;
    s.driftCounted = true;
  }
  s.promptTimes.push(now);
  s.lastDriftPromptAt = now;
  if (s.prompt) await hidePrompt(s);
  s.prompt = newPrompt('drift', { task: s.task, domain: c.domain, pageKey: cacheKey(c), single: isDistraction(c.domain), unsure: c.verdict === 'ambiguous', driftStart: s.driftStart });
  await showPrompt(s);
  await scheduleDwell(s);
  await saveState(s);
  playChime();
}

// --- inference --------------------------------------------------------------

async function tryLater(s, wait = ASK_SECONDS * 1000) {
  s.observeUntil = Date.now() + wait;
  await setAlarm('observe', s.observeUntil);
  await saveState(s);
}

// The companion can look at any app, not only Chrome.
async function canSeeScreen() {
  const { status, hub } = await getSync();
  return status === 'connected' && ['watching', 'idle'].includes(hub?.watcher?.status);
}

// Guesses from what's in front of them right now, never from other tabs or
// from what they had open earlier.
async function runInference(force) {
  const job = await locked(async () => {
    const s = await loadState();
    if (!isAsking(s) || (s.inferringSince && Date.now() - s.inferringSince < 45_000)) return null;
    const now = Date.now();
    // Nobody's there to answer; pick this up when they're back.
    if (!force && (s.idle || now < s.observeUntil - 250)) return null;
    if (resting(s)) return null; // asked again when they're back to it
    if (s.askTyping && !force) {
      // They're typing their answer; don't swap the card out from under them.
      s.askTyping = false;
      await tryLater(s);
      return null;
    }
    const c = s.current;
    const page = c && !c.neutral && !c.placeholder && !c.external ? c : null;
    if (!page && !(s.blurred && (await canSeeScreen()))) {
      s.guessFailed = force; // a new tab, say
      await tryLater(s);
      return null;
    }
    const key = page ? `${placeKey(page)}|${titleShape(page.title)}` : 'elsewhere';
    if (!force && page) {
      const settled = page.enteredAt + SETTLE_MS;
      const tried = s.guessedFrom?.key === key && now - s.guessedFrom.at < SAME_SCREEN_MS;
      if (now < settled || tried) {
        await tryLater(s, now < settled ? settled - now : undefined);
        return null;
      }
    }
    s.inferringSince = now;
    s.guessFailed = false;
    await saveState(s);
    return { key, page, covered: !!page && !!s.prompt?.tabIds.includes(page.tabId) };
  });
  if (!job) return;

  // The companion looks at the screen. Without it Chrome's own model reads the
  // page, and without that there's only the title.
  const { key, page, covered } = job;
  let reply = null;
  if (await canSeeScreen()) {
    // OnTask's own card would be in the picture too.
    if (covered) await onCard(page.tabId, () => run(page.tabId, () => window.__onTaskOverlay?.veil()));
    const pageHeight = page ? (await chrome.tabs.get(page.tabId).catch(() => null))?.height : 0;
    reply = await syncRequest({ type: 'infer', page: page && { title: page.title, domain: page.domain }, pageHeight }, 40_000);
  }
  const local = page && inferTask(page);
  const read = page && !reply?.looked ? await guessTask({ domain: page.domain, title: page.title, text: await pageText(page.tabId) }) : null;
  const task = reply?.looked ? reply.task : read ? read.task : local?.task || null;

  await locked(async () => {
    const s = await loadState();
    if (s.mode === 'off') return;
    s.inferringSince = null;
    if (!isAsking(s) || resting(s)) return saveState(s);
    if (!task || (!force && s.declinedGuesses.includes(task.toLowerCase()))) {
      s.guessedFrom = { key, at: Date.now() };
      s.guessFailed = force;
      return tryLater(s, page ? undefined : ELSEWHERE_RETRY_MS);
    }
    if (s.prompt) await hidePrompt(s);
    if (s.untitled) s.asking = false;
    else s.mode = 'confirming';
    s.guess = task;
    s.guessTokens = local?.contextTokens ?? [];
    s.prompt = newPrompt('confirm', { guess: task });
    await showPrompt(s);
    await saveState(s);
    playChime();
  });
}

// --- prompts ----------------------------------------------------------------

function newPrompt(kind, fields) {
  return { id: crypto.randomUUID(), kind, ...fields, tabIds: [], shownUrls: [], windowId: null };
}

function promptView({ tabIds, shownUrls, windowId, pageKey, ...view }) {
  return view;
}

// Without injectImmediately, Chrome waits for the page to finish loading.
const run = (tabId, func, ...args) => chrome.scripting.executeScript({ target: { tabId }, func, ...(args.length && { args }), injectImmediately: true });

// What happens to a tab's card happens in order, so one hidden while it was
// still being drawn doesn't stay on the page.
const cards = new Map();
function onCard(tabId, job) {
  const done = (cards.get(tabId) ?? Promise.resolve()).then(job).then(() => true, () => false);
  cards.set(tabId, done);
  done.then(() => cards.get(tabId) === done && cards.delete(tabId));
  return done;
}

// False on pages extensions can't touch: new tab, chrome://, the Web Store, PDFs.
const injectOverlay = (tabId, view) =>
  onCard(tabId, async () => {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['overlay.js'], injectImmediately: true });
    await run(tabId, (v) => window.__onTaskOverlay.show(v), view);
  });

async function showPrompt(s) {
  const p = s.prompt;
  const c = s.current;
  if (!c || c.external) {
    // Not in Chrome. The companion can still tell them, and evaluate() shows
    // the card when they come back.
    if (p.kind === 'break') syncSend({ type: 'notify', title: p.isLong ? 'Long break' : 'Break time', body: `${p.minutes} minutes.` });
    if (p.kind === 'resume') syncSend({ type: 'notify', title: 'Break’s over', body: `Back to ${s.task}.` });
    if (p.kind === 'confirm' && !p.resumed) syncSend({ type: 'notify', title: `Working on “${p.guess}”?`, body: 'Answer in Chrome.' });
    if (p.kind === 'idle') syncSend({ type: 'notify', title: 'Still with it?', body: `No typing or scrolling for ${p.idleMinutes} minutes.` });
    return;
  }
  if (c.neutral) return showInWindow(s);
  const place = placeKey(c);
  if (!p.tabIds.includes(c.tabId)) p.tabIds.push(c.tabId);
  p.shownUrls.push(place);
  injectOverlay(c.tabId, promptView(p)).then((shown) => shown || locked(async () => {
    const now = await loadState();
    if (now.prompt?.id !== p.id) return;
    now.prompt.tabIds = now.prompt.tabIds.filter((id) => id !== c.tabId);
    now.prompt.shownUrls = now.prompt.shownUrls.filter((x) => x !== place);
    if (now.current && !now.current.external) await showInWindow(now);
    await saveState(now);
  }));
}

// For pages a card can't be drawn on.
async function showInWindow(s) {
  const p = s.prompt;
  if (p.kind === 'pair') return; // not worth a window of its own: the next page will do
  // Reading and questions prompts shouldn't pull anyone out of what they're reading.
  const quiet = p.kind === 'reading' || p.kind === 'questions';
  if (p.windowId) {
    try {
      await chrome.windows.update(p.windowId, quiet ? { drawAttention: true } : { focused: true });
      return;
    } catch {
      p.windowId = null;
    }
  }
  const anchor = await chrome.windows.getLastFocused().catch(() => null);
  const width = 380;
  const height = 250;
  const placement = anchor?.left != null ? { left: Math.max(0, anchor.left + anchor.width - width - 24), top: anchor.top + 72 } : {};
  const open = (where) => chrome.windows.create({ url: chrome.runtime.getURL('prompt.html'), type: 'popup', width, height, focused: !quiet, ...where });
  // Chrome refuses a spot that's mostly off the screen. A card that can't be
  // shown must not undo what it was about, like the break that just began.
  const win = await open(placement).catch(() => open({})).catch(() => null);
  if (!win) return;
  p.windowId = win.id;
  p.shownUrls.push(placeKey(s.current));
}

async function hidePrompt(s) {
  const p = s.prompt;
  if (!p) return;
  s.prompt = null;
  for (const tabId of p.tabIds) {
    onCard(tabId, () => run(tabId, () => window.__onTaskOverlay?.hide()));
  }
  if (p.windowId) chrome.windows.remove(p.windowId).catch(() => {});
}

async function answer({ promptId, action, value }) {
  const s = await loadState();
  if (!s.prompt || s.prompt.id !== promptId) return;
  if ((action === 'confirm-correct' || action === 'ask-set') && !value?.trim()) return;
  const settings = await getSettings();
  const now = Date.now();
  const { domain, pageKey, single } = s.prompt;
  await hidePrompt(s);

  switch (action) {
    case 'confirm-yes':
      await nameTask(s, s.guess, 'inferred', s.guessTokens);
      break;
    case 'confirm-correct':
      await nameTask(s, value.trim(), 'corrected');
      break;
    case 'ask-set':
      await nameTask(s, value.trim(), 'declared');
      break;
    // 'ask-later' just closes the card; the guess still comes after 20 seconds.
    case 'confirm-later':
      // They said not now: leave them alone for a while, and don't repeat this guess.
      if (s.untitled) s.asking = true;
      else s.mode = 'observing';
      s.declinedGuesses.push((s.guess || '').toLowerCase());
      s.observeUntil = now + SNOOZE_MS;
      await setAlarm('observe', s.observeUntil);
      break;
    case 'resume-back':
    case 'drift-back': {
      // Going back confirms the page was a drift, even if we weren't sure.
      if (action === 'drift-back' && s.current?.verdict === 'ambiguous') {
        accrue(s, now);
        const ms = s.stats.unclearDomains[domain] || 0;
        delete s.stats.unclearDomains[domain];
        s.stats.ambiguousMs -= ms;
        s.stats.offMs += ms;
        if (ms) s.stats.driftDomains[domain] = (s.stats.driftDomains[domain] || 0) + ms;
        s.cache[pageKey] = { verdict: 'off', reason: 'You went back to your task from here' };
      }
      if (!(await returnToTask(s))) {
        // Nowhere to send them; give them a dwell period to find their work.
        s.snoozeUntil = now + settings.dwellSeconds * 1000;
        if (s.driftStart) await scheduleDwell(s);
      }
      break;
    }
    case 'drift-allow':
      // The human correction, and the timer gets more patient since it was
      // wrong once. On YouTube and the like only this page counts, plus pages
      // about the same thing: one lecture doesn't make every video work.
      if (single) {
        s.allowPages.push(pageKey);
        s.contextTokens = [...new Set([...s.contextTokens, ...tokenize(s.current?.title)])].slice(-24);
      } else if (!s.allowList.includes(domain)) s.allowList.push(domain);
      s.dwellMultiplier = Math.min(2, s.dwellMultiplier * 1.25);
      if (s.current && (single ? cacheKey(s.current) === pageKey : s.current.domain === domain)) {
        accrue(s, now);
        await applyVerdict(s, { verdict: 'on', reason: 'You said this counts' });
      }
      break;
    case 'drift-snooze':
      s.snoozeUntil = now + SNOOZE_MS;
      await scheduleDwell(s);
      break;
    case 'study-yes': {
      // They're reading or doing questions: keep the clock running and stay
      // quiet for as long as that should take.
      const st = s.study;
      if (st) {
        const blockEnd = s.timer?.phase === 'focus' ? s.timer.endsAt : null;
        // Never sooner than the idle limit they chose.
        st.until = Math.max(now + studyAllowanceMs(st.kind, st.analysis, now, blockEnd), (s.stillSince ?? now) + idleLimitMs(settings));
        s.idle = false;
        if (!s.untitled && s.current && placeKey(s.current) === st.key) {
          accrue(s, now);
          await applyVerdict(s, { verdict: 'on', reason: st.kind === 'questions' ? 'Doing the questions' : 'Reading' });
        }
        if (s.stillSince) await setAlarm('idle-check', st.until);
      }
      break;
    }
    case 'study-no':
      if (s.study) {
        s.studyDeclined = { ...(s.studyDeclined ?? {}), [s.study.key]: true };
        s.study = null;
        if (s.stillSince) await setAlarm('idle-check', Math.max(now + 1000, s.stillSince + idleLimitMs(settings)));
      }
      break;
    case 'break-skip':
      if (inBreak(s)) {
        accrue(s, now);
        await resumeFocus(s, now);
      }
      break;
    case 'idle-break':
      // Stepping away on purpose: start the break now, or without a timer,
      // hold off on drift prompts for 10 minutes.
      if (s.timer?.phase === 'focus') {
        await beginBreak(s, now);
        await hidePrompt(s); // they just asked for it; no need to announce it
        break;
      }
      s.snoozeUntil = now + 10 * 60_000;
      if (s.driftStart) await scheduleDwell(s);
      break;
    case 'pair-open':
      await openDevicesTab();
      break;
    case 'pair-never':
      await chrome.storage.local.set({ neverPair: true });
      break;
    // 'break-ok', 'resume-ok', 'idle-here' and 'pair-later' just close the card.
  }
  await saveState(s);
  if (s.mode === 'active' && !s.current) await evaluate();
}

// Switch to the last page that was on task. The drift often happened in that
// same tab, so if it has moved on, find the page elsewhere or open it again.
async function returnToTask(s) {
  const last = s.lastOnTask;
  if (!last) return false;
  let tab = await chrome.tabs.get(last.tabId).catch(() => null);
  if (tab?.url !== last.url) tab = (await chrome.tabs.query({})).find((x) => x.url === last.url) ?? null;
  if (tab && tab.id === s.current?.tabId) return false;
  try {
    if (tab) {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
    } else await chrome.tabs.create({ url: last.url });
    return true;
  } catch {
    return false;
  }
}

// Changing the task mid-session keeps the timer, the stats and the phone.
async function setTask(task) {
  if (!task) return;
  const s = await loadState();
  if (s.mode === 'off') return startSession(task);
  accrue(s, Date.now());
  if (s.prompt) await hidePrompt(s);
  await nameTask(s, task, 'declared');
  await saveState(s);
  await evaluate();
}

// What the toolbar popup shows: state with the current segment's time counted in.
async function view() {
  const [state, settings, sync, { lastSummary = null }, { history = [] }] = await Promise.all([
    loadState(),
    getSettings(),
    getSync(),
    chrome.storage.local.get('lastSummary'),
    chrome.storage.local.get('history'),
  ]);
  if (state.mode !== 'off') {
    accrue(state, Date.now());
    state.topDrift = topDomains(state.stats.driftDomains);
    delete state.cache;
  }
  const midnight = new Date(Date.now()).setHours(0, 0, 0, 0);
  return {
    version: chrome.runtime.getManifest().version, // lets pages spot a stale service worker
    state,
    lastSummary,
    todayMs: history.filter((h) => h.endedAt >= midnight).reduce((sum, h) => sum + h.onMs, 0),
    sync,
    offerPhone: state.mode !== 'off' && (await wantsPhone()),
    now: Date.now(),
    settings: {
      dwellSeconds: settings.dwellSeconds,
      timer: settings.timer,
      customFocusMin: settings.customFocusMin,
      customBreakMin: settings.customBreakMin,
      idleMinutes: settings.idleMinutes,
      sound: settings.sound,
    },
  };
}

async function saveSettings(patch) {
  const { settings } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...settings, ...patch } });
  const next = await getSettings();
  const s = await loadState();
  if (patch.dwellSeconds !== undefined && s.driftStart) await scheduleDwell(s);
  const timerChanged = patch.timer !== undefined || (next.timer === 'custom' && (patch.customFocusMin !== undefined || patch.customBreakMin !== undefined));
  if (timerChanged && s.mode === 'active') {
    accrue(s, Date.now());
    const blocksDone = s.timer?.blocksDone ?? 0;
    if (s.pausedAt) Object.assign(s, { pausedAt: null, current: null }); // a new timer starts running
    await startTimer(s, next);
    if (s.timer) s.timer.blocksDone = blocksDone;
    if (s.prompt?.kind === 'break') await hidePrompt(s);
    shareTimer(s);
    await saveState(s);
    await evaluate();
  }
}

// --- companion --------------------------------------------------------------

const BROWSER_APPS = ['Google Chrome', 'Google Chrome Canary', 'Chromium', 'Brave Browser', 'Microsoft Edge', 'Arc'];
const sameTitle = (a, b) => {
  const x = (a || '').trim().toLowerCase();
  const y = (b || '').trim().toLowerCase();
  return x.length > 2 && y.length > 2 && (x.includes(y) || y.includes(x));
};

// One phones page at a time: focus it if it's already open.
async function openDevicesTab() {
  const url = chrome.runtime.getURL('devices.html');
  const [open] = await chrome.tabs.query({ url });
  if (open) {
    await chrome.tabs.update(open.id, { active: true });
    await chrome.windows.update(open.windowId, { focused: true });
  } else await chrome.tabs.create({ url });
}

async function onHubState(hub, isWelcome) {
  const s = await loadState();
  let remote = hub.session;

  // Stopped here while the companion was out of touch: stop it there, and on
  // the phone, too.
  if (remote && remote.id === s.endedId) {
    syncSend({ type: 'session-end', id: remote.id });
    remote = null;
  }

  // The first news of which phones are paired may come after the page did.
  if (s.prompt?.kind === 'pair' && (hub.devices.phones ?? []).length) {
    await hidePrompt(s);
    await saveState(s);
  } else if (isWelcome && s.current && !s.current.neutral && !s.current.placeholder && !s.current.external) {
    await offerPairing(s);
    if (s.prompt?.kind === 'pair' && !s.prompt.shownUrls.length) {
      await showPrompt(s);
      await saveState(s);
    }
  }

  // A session started on the phone: take on its task here too.
  if (remote && remote.source !== 'extension' && remote.id !== s.syncId && remote.id !== s.endedId) {
    // Started there without a task while one is running here: it's the same work.
    const known = remote.untitled && s.mode === 'active' && !s.untitled ? s.task : null;
    const task = remote.untitled ? known : remote.task;
    if (s.mode === 'off') return startSession(task, remote);
    accrue(s, Date.now());
    if (s.prompt) await hidePrompt(s);
    await activate(s, task, 'remote', [], remote);
    if (known) syncSend({ type: 'session-update', id: s.syncId, task: known });
    await saveState(s);
    return evaluate();
  }

  // The companion restarted and lost the session, or missed this one starting:
  // tell it. If the phone ended it meanwhile, the answer is that it's over.
  if (isWelcome && remote?.id !== s.syncId && s.mode === 'active' && s.syncId) announce(s, !remote);

  const watching = s.mode === 'active' && remote?.id === s.syncId && ['watching', 'idle'].includes(hub.watcher.status);
  if (watching !== !!s.screenWatching) {
    s.screenWatching = watching;
    // It stopped looking: judge the page from its title instead of leaving it
    // on "Checking".
    if (!watching && s.mode === 'active' && !s.current?.external) {
      accrue(s, Date.now());
      s.current = null;
    }
    await saveState(s);
    if (watching) syncSend({ type: 'check-now' });
    else await evaluate();
  }

  // What's actually on screen beats a guess from the tab title, except for
  // sites the user has already said count.
  if (s.untitled) return;
  const screen = hub.screen;
  const c = s.current;

  // They're in another app, like Word or Preview. Work done there counts.
  if (s.mode === 'active' && s.blurred && !s.idle && remote?.id === s.syncId && screen && screen.at > (s.screenAt || 0) && !BROWSER_APPS.includes(screen.app)) {
    const now = Date.now();
    accrue(s, now);
    s.screenAt = screen.at;
    s.current = { external: true, tabId: null, url: `app:${screen.app}`, domain: screen.app, title: screen.title, since: now, enteredAt: now };
    await applyVerdict(s, { verdict: screen.verdict, reason: screen.activity });
    await saveState(s);
    return;
  }
  if (
    s.mode === 'active' && remote?.id === s.syncId && screen && screen.at > (s.screenAt || 0) &&
    c && !c.neutral && !c.external && BROWSER_APPS.includes(screen.app) && sameTitle(screen.title, c.title) &&
    !s.allowList.includes(c.domain) && !s.allowPages.includes(cacheKey(c)) && !studyActive(s)
  ) {
    s.screenAt = screen.at;
    const result = { verdict: screen.verdict, reason: screen.activity };
    remember(s, c, result);
    if (c.verdict !== screen.verdict || c.reason !== result.reason) {
      accrue(s, Date.now());
      await applyVerdict(s, result);
    }
    await saveState(s);
  }
}

async function onSessionEnded({ id, by }) {
  const s = await loadState();
  if (by === 'phone' && s.mode !== 'off' && s.syncId === id) await stopSession({ fromRemote: true });
}

initSync({
  onState: (hub, isWelcome) => locked(() => onHubState(hub, isWelcome)),
  onSessionEnded: (msg) => locked(() => onSessionEnded(msg)),
  onControl: (action) => locked({ break: takeBreak, skip: skipBreak, resume: unpause }[action] ?? (() => {})),
});

// --- wiring -----------------------------------------------------------------

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handlers = {
    'get-view': () => view(),
    'get-prompt': async () => {
      const s = await loadState();
      return s.prompt ? promptView(s.prompt) : null;
    },
    answer: () => locked(() => answer(msg)),
    start: () => locked(() => startSession(msg.task?.trim() || null)),
    stop: () => locked(() => stopSession()),
    'set-task': () => locked(() => setTask(msg.task?.trim())),
    'guess-now': () => runInference(true),
    'save-settings': () => locked(() => saveSettings(msg.settings)),
    'test-sound': () => playChime(true),
    'take-break': () => locked(takeBreak),
    'skip-break': () => locked(skipBreak),
    pause: () => locked(pause),
    unpause: () => locked(unpause),
    'ask-typing': () =>
      locked(async () => {
        const s = await loadState();
        if (s.prompt?.kind !== 'ask' || s.askTyping) return;
        s.askTyping = true;
        await saveState(s);
      }),
    'pair-companion': () => pair(msg.code, msg.port),
  };
  const phoneHandlers = {
    'forget-phone': () => syncSend({ type: 'forget', phoneId: msg.phoneId }),
    'set-phone-active': () => syncSend({ type: 'set-active', phoneId: msg.phoneId, active: !!msg.active }),
    'rename-phone': () => syncSend({ type: 'rename', phoneId: msg.phoneId, name: msg.name }),
    'open-devices': () => openDevicesTab(),
    'never-pair': () =>
      locked(async () => {
        await chrome.storage.local.set({ neverPair: true });
        const s = await loadState();
        if (s.prompt?.kind !== 'pair') return;
        await hidePrompt(s);
        await saveState(s);
      }),
  };
  const handler = handlers[msg?.type] ?? (PHONE ? phoneHandlers[msg?.type] : null);
  if (!handler) return false;
  (async () => {
    try {
      sendResponse((await handler()) ?? { ok: true });
    } catch (err) {
      sendResponse({ error: String(err) });
    }
  })();
  return true; // keeps the channel open for the async reply
});

chrome.tabs.onActivated.addListener(() => locked(evaluate));

chrome.tabs.onUpdated.addListener((_tabId, info, tab) => {
  if (tab.active && (info.url || info.title || info.status === 'complete')) locked(evaluate);
});

chrome.windows.onFocusChanged.addListener((windowId) =>
  locked(async () => {
    const s = await loadState();
    if (s.mode === 'off') return;
    s.blurred = windowId === chrome.windows.WINDOW_ID_NONE;
    if (!s.blurred && s.current?.external) {
      accrue(s, Date.now());
      s.current = null;
    }
    await saveState(s);
    await evaluate();
  }),
);

// The store version asks for the companion's permission only when it's wanted.
chrome.permissions.onAdded.addListener(() => connectSync());

// Closing the fallback prompt window without answering: show it again on the next page.
chrome.windows.onRemoved.addListener((windowId) =>
  locked(async () => {
    const s = await loadState();
    if (s.prompt?.windowId === windowId) {
      s.prompt.windowId = null;
      await saveState(s);
    }
  }),
);

// --- going still: reading, doing questions, or idle -------------------------

const idleLimitMs = (settings) => Math.max(2, settings.idleMinutes) * 60_000;

const studyActive = (s, now = Date.now()) => !!s.study?.until && s.study.until > now && !!s.current && placeKey(s.current) === s.study.key;

const isAudible = async (c) => !!c && !c.neutral && !c.external && !!(await chrome.tabs.get(c.tabId).catch(() => null))?.audible;

// What's on the page in front of them: read straight from the page, or, for
// PDFs and pages extensions can't read, from the screen via the companion.
async function readCurrentPage(c) {
  let page = null;
  try {
    // Course sites often put the reading in a frame, so look in all of them.
    const frames = await chrome.scripting.executeScript({ target: { tabId: c.tabId, allFrames: true }, func: readVisiblePage });
    const results = frames.map((f) => f.result).filter((r) => r?.lines?.length);
    if (results.length) page = { ...analyzeText(results.flatMap((r) => r.lines)), totalWords: results.reduce((n, r) => n + r.totalWords, 0) };
  } catch {
    // a PDF or a page Chrome doesn't let extensions read
  }
  if (studyPrompt(page)) return page;
  // Little or no readable text can also mean it's drawn, not written, as in
  // Google Docs and PDFs. The companion reads those off the screen.
  const reply = await syncRequest({ type: 'read-screen' }, 8000);
  return reply?.lines?.length ? { ...analyzeText(reply.lines), totalWords: null } : page;
}

// A minute without input. Check in once the idle limit is reached, unless the
// page they're on turns out to be something to read: that page is returned, for
// askAboutReading to look at.
async function onStill(s, settings, now) {
  s.stillSince = now - STILL_SECONDS * 1000;
  const c = s.current;
  if (!settings.idleMinutes) return null; // asked never to be checked on
  const studying = studyActive(s, now);
  await setAlarm('idle-check', studying ? s.study.until : s.stillSince + idleLimitMs(settings));
  return studying || !canAskAboutReading(s, c) || s.studyDeclined?.[placeKey(c)] ? null : c;
}

// Reading can be noticed before the task is known, but not over that question.
const canAskAboutReading = (s, c) => s.mode === 'active' && !!c && !c.neutral && !c.external && !resting(s) && !['ask', 'confirm'].includes(s.prompt?.kind);

// On a page full of text, being still probably means reading, so ask quietly
// instead of assuming they've gone; on a textbook page with exercises, ask
// whether they're doing the questions.
async function askAboutReading(page) {
  if (await isAudible(page)) return;
  const analysis = await readCurrentPage(page);
  const kind = studyPrompt(analysis);
  if (!kind) return;
  await locked(async () => {
    const s = await loadState();
    const c = s.current;
    // They may have moved, or moved on, while the page was being read.
    if (!s.stillSince || s.idle || !canAskAboutReading(s, c) || placeKey(c) !== placeKey(page)) return;
    const now = Date.now();
    s.study = { key: placeKey(c), kind, analysis, until: null };
    if (s.prompt) await hidePrompt(s);
    s.prompt = newPrompt(kind, {
      words: analysis.words,
      totalWords: analysis.totalWords,
      minutes: Math.max(1, Math.round(analysis.readMs / 60_000)),
    });
    await showPrompt(s); // no chime: this one shouldn't pull them out of the page
    s.stats.studyAsks = (s.stats.studyAsks || 0) + 1;
    // Give them the benefit of the doubt while the question is up.
    const waitMs = Math.max(idleLimitMs(await getSettings()), studyAllowanceMs(kind, analysis, now, s.timer?.phase === 'focus' ? s.timer.endsAt : null));
    await setAlarm('idle-check', s.stillSince + waitMs);
    await saveState(s);
  });
}

// Still idle at the limit (and not reading or doing questions): stop the
// clock, and in a session, chime and ask "Still with it?".
async function onIdleCheck() {
  const s = await loadState();
  if (s.mode === 'off' || s.idle || !s.stillSince) return;
  const now = Date.now();
  if (studyActive(s, now)) {
    await setAlarm('idle-check', s.study.until);
    return;
  }
  const settings = await getSettings();
  if (!settings.idleMinutes) return;
  if (now < s.stillSince + idleLimitMs(settings) - 250) {
    await setAlarm('idle-check', s.stillSince + idleLimitMs(settings));
    return;
  }
  // Something is playing (a lecture): they're listening. Look again when it
  // might have finished, or someone who fell asleep would count all night.
  if (await isAudible(s.current)) {
    await setAlarm('idle-check', now + 60_000);
    return;
  }
  let chime = false;
  if (s.mode === 'active' && !resting(s) && s.current && !s.current.neutral) {
    if (s.prompt) await hidePrompt(s);
    s.prompt = newPrompt('idle', { domain: s.current.domain, idleMinutes: Math.round((now - s.stillSince) / 60_000) });
    await showPrompt(s);
    s.stats.idles = (s.stats.idles || 0) + 1;
    chime = true;
  }
  s.idle = true;
  s.awaySince = s.stillSince;
  s.study = null;
  await saveState(s);
  await evaluate();
  if (chime) playChime();
}

// A locked screen is someone who walked away on purpose.
chrome.idle.onStateChanged.addListener(async (idleState) => {
  const page = await locked(async () => {
    const s = await loadState();
    if (s.mode === 'off') {
      if (idleState === 'active' && s.resume) await offerResume(s.resumeTask);
      return null;
    }
    const now = Date.now();
    let toRead = null;
    if (idleState === 'active') {
      Object.assign(s, { stillSince: null, idle: false, awaySince: null });
      await clearAlarm('idle-check');
      // They're back, or they moved on without answering. Leave the card up
      // long enough to click, then clear it.
      if (['reading', 'questions', 'idle'].includes(s.prompt?.kind)) {
        s.prompt.expiresAt = now + EXPIRE_MS;
        await setAlarm('prompt-expire', s.prompt.expiresAt);
      }
      if (isAsking(s) && !resting(s) && now >= s.observeUntil) {
        s.observeUntil = now + ASK_SECONDS * 1000;
        await setAlarm('observe', s.observeUntil);
      }
    } else if (idleState === 'locked') {
      Object.assign(s, { stillSince: null, idle: true, awaySince: s.awaySince ?? now, study: null });
      await clearAlarm('idle-check');
    } else toRead = await onStill(s, await getSettings(), now);
    await saveState(s);
    await evaluate();
    return toRead;
  });
  if (page) await askAboutReading(page);
});

async function onPromptExpire() {
  const s = await loadState();
  if (!s.prompt?.expiresAt || Date.now() < s.prompt.expiresAt - 250) return;
  await hidePrompt(s);
  await saveState(s);
}

const ALARMS = {
  observe: () => runInference(false),
  dwell: () => locked(onDwell),
  timer: () => locked(onTimer),
  tick: () => locked(onTick),
  'idle-check': () => locked(onIdleCheck),
  'prompt-expire': () => locked(onPromptExpire),
  sync: () => connectSync(),
};
const onAlarm = (name) => ALARMS[name]?.();
chrome.alarms.onAlarm.addListener((alarm) => onAlarm(alarm.name));

// Earlier versions could store a Claude API key; don't keep one around.
async function dropStoredApiKey() {
  const { settings } = await chrome.storage.local.get('settings');
  if (settings && 'apiKey' in settings) {
    delete settings.apiKey;
    await chrome.storage.local.set({ settings });
  }
}

// On from the moment it's installed and every time the browser starts. A
// Chrome update fires both events; only the second one starts anything.
chrome.runtime.onInstalled.addListener((details) => {
  if (details?.reason === 'chrome_update') return;
  locked(async () => {
    await dropStoredApiKey();
    await recover(details?.reason === 'update');
  });
});
chrome.runtime.onStartup.addListener(() => locked(() => recover(false)));
