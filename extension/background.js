// The monitoring loop. Runs only on tab changes, never on a polling timer:
//
//   observing  → ask what you're working on; if no answer in 20s, guess
//   confirming → "Are you working on …?" is on screen, waiting for an answer
//   active     → classify each tab against the task; sustained drift prompts
//
// All state lives in chrome.storage.session because the service worker can be
// torn down between any two events.

import { classifyPage, inferTask, domainOf, cleanTitle, isDistraction, isNeutralUrl, titleShape, tokenize } from './classifier.js';
import { initSync, connect as connectSync, getSync, pair, request as syncRequest, send as syncSend } from './sync.js';
import { analyzeText, readVisiblePage, studyAllowanceMs, studyPrompt } from './reading.js';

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
const OPEN_TAB_WEIGHT_MS = 1500; // tabs already open at start count a little
const MIN_OBSERVED_MS = 10_000;
const ASK_LIMIT = 3; // pages an unanswered question follows you to before it gives up
const EXPIRE_MS = 15_000; // "Reading?" and "Still with it?" go away this long after you move
const AWAY_LIMIT_MS = 60 * 60_000; // gone this long: the session ended when you left
const RESUME_WITHIN_MS = 30 * 60_000; // offer to pick a session back up after a restart
const MAX_CACHE = 300;
const MAX_OBSERVATIONS = 200;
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
  const drifting = s.mode === 'active' && !inBreak(s) && s.current?.verdict === 'off';
  let text = s.mode === 'observing' || s.mode === 'confirming' ? '?' : drifting ? 'off' : '';
  let color = text === 'off' ? '#c2410c' : '#6b7280';
  if (!text && s.mode === 'active' && s.timer) {
    const mins = s.timer.endsAt === null ? Math.floor((Date.now() - s.timer.phaseStartedAt) / 60_000) : Math.ceil((s.timer.endsAt - Date.now()) / 60_000);
    text = `${Math.max(0, mins)}m`;
    color = inBreak(s) ? '#b45309' : '#1f5c42';
  }
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
}

const inBreak = (s) => s.timer?.phase === 'break';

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

// Events arrive concurrently; every read-modify-write of state goes through here.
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

function addObservation(s, page, ms) {
  const key = cacheKey(page);
  const o = (s.observations[key] ??= { domain: page.domain, title: page.title, ms: 0 });
  o.ms += ms;
  const keys = Object.keys(s.observations);
  if (keys.length > MAX_OBSERVATIONS) delete s.observations[keys[0]];
}

// Credit the time since the last transition to whatever the current page was.
function accrue(s, now) {
  const c = s.current;
  if (!c) return;
  let ms = now - c.since;
  c.since = now;
  if (ms <= 0) return;
  // The clock is brought up to date every minute, so a long gap means the
  // computer was asleep. Count the minute before it, not the whole night.
  if (ms > 3 * 60_000 && s.lastTick) ms = Math.min(ms, 60_000);
  if (s.mode === 'observing' || s.mode === 'confirming') {
    if (!c.neutral && !c.placeholder) {
      addObservation(s, c, ms);
      s.observedMs += ms;
    }
  } else if (s.mode === 'active') {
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
    observations: {},
    observedMs: 0,
    current: null,
    idle: false,
    blurred: false,
    awaySince: null,
    lastTick: null,
    observeTries: 0,
    declinedGuesses: [],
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
  const front = await chrome.windows.getLastFocused().catch(() => null);
  s.blurred = front?.focused === false;
  s.lastTick = now;
  await chrome.alarms.create('tick', { periodInMinutes: 1 });
  if (task) {
    await activate(s, task, remote ? 'remote' : 'declared', [], remote);
  } else {
    for (const tab of await chrome.tabs.query({})) {
      const p = pageOf(tab);
      if (!p.neutral && !p.placeholder) addObservation(s, p, OPEN_TAB_WEIGHT_MS);
    }
    await setAlarm('observe', s.observeUntil);
    // Ask first. The card follows them to the first page it can be shown on.
    s.prompt = newPrompt('ask', { seconds: ASK_SECONDS });
  }
  await saveState(s);
  await evaluate();
}

// Back after a restart or a long time away: offer the task they were on.
async function offerResume(task) {
  await startSession(null);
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
    task,
    taskSource: source,
    contextTokens,
    activeSince: Date.now(),
    ...forgetJudgments(),
  });
  await clearAlarm('observe');
  if (remote?.timer) await adoptTimer(s, remote.timer);
  else await startTimer(s, await getSettings());
  // Share the session with the phone, unless it came from there.
  s.syncId = remote?.id ?? crypto.randomUUID();
  if (!remote) syncSend({ type: 'session-start', session: { id: s.syncId, task, startedAt: s.activeSince, timer: s.timer } });
  else if (!remote.timer) shareTimer(s);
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
  if (s.syncId) syncSend({ type: 'session-update', id: s.syncId, timer: s.timer });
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
  if (s.timer?.endsAt) await setAlarm('timer', s.timer.endsAt);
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
}

async function onTimer() {
  const s = await loadState();
  if (s.mode !== 'active' || !s.timer || s.timer.endsAt === null) return;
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
    await stopSession({ endedAt });
    // The session is gone, so this card has nothing to answer to; it only closes.
    if (current?.tabId && !current.neutral) await injectOverlay(current.tabId, { id: 'done', kind: 'done', task });
    else syncSend({ type: 'notify', title: 'Session done', body: task });
    await playChime();
    return;
  }
  // The computer slept through the end of the block and the whole break with
  // it: they've had their break, so start the next block.
  const missedBreak = s.timer.phase === 'focus' && now - s.timer.endsAt >= s.timer.breakMin * 60_000;
  if (missedBreak) s.timer = { ...s.timer, blocksDone: s.timer.blocksDone + 1 };
  if (s.timer.phase === 'focus' && !missedBreak) {
    await beginBreak(s, now);
  } else {
    await resumeFocus(s, now);
    if (s.prompt) await hidePrompt(s);
    s.prompt = newPrompt('resume', { task: s.task });
    await showPrompt(s);
  }
  await saveState(s);
  await playChime();
}

// A break before the timer says so. In Flowtime this is the only way to get one.
async function takeBreak() {
  const s = await loadState();
  if (s.mode !== 'active' || s.timer?.phase !== 'focus') return;
  const now = Date.now();
  accrue(s, now);
  await beginBreak(s, now);
  await saveState(s);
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

async function stopSession({ fromRemote = false, endedAt = null } = {}) {
  const s = await loadState();
  if (s.mode === 'off') return;
  if (s.syncId && !fromRemote) syncSend({ type: 'session-end', id: s.syncId });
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
  const asleep = s.lastTick && now - s.lastTick >= AWAY_LIMIT_MS;
  const leftAt = asleep ? s.lastTick : s.idle ? s.awaySince : null;
  if (s.mode === 'active' && leftAt && now - leftAt >= AWAY_LIMIT_MS) {
    await stopSession({ endedAt: leftAt });
    if (s.idle && !asleep) await saveState({ mode: 'off', endedId: s.syncId, resumeTask: s.task }); // ask when they're back
    else await offerResume(s.task);
    return;
  }
  accrue(s, now);
  s.lastTick = now;
  await saveState(s);
  if (s.mode === 'active') await chrome.storage.local.set({ checkpoint: { at: now, state: { ...s, prompt: null, current: null, cache: {}, observations: {} } } });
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
  return recent ? offerResume(saved.task) : startSession(null);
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
  if (p.kind === 'break' || p.kind === 'resume') return !p.shownUrls.length;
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
  if (ready && s.prompt && shouldFollow(s, page)) await showPrompt(s);

  if (s.mode === 'active' && ready) {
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
      } else {
        remember(s, page, guess);
        await applyVerdict(s, guess);
      }
    }
  }
  // Neutral and still-loading pages leave any running drift clock alone.
  await saveState(s);
}

async function applyVerdict(s, { verdict, reason }) {
  const c = s.current;
  c.verdict = verdict;
  c.reason = reason;
  if (verdict === 'on') {
    if (!c.external) s.lastOnTask = { tabId: c.tabId, url: c.url };
    await resetDrift(s);
  } else if (!inBreak(s) && !c.external) {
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
  if (s.mode !== 'active' || inBreak(s) || !c || c.external || !s.driftStart || !['off', 'ambiguous'].includes(c.verdict)) return;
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
  s.prompt = newPrompt('drift', { task: s.task, domain: c.domain, pageKey: cacheKey(c), single: isDistraction(c.domain), driftStart: s.driftStart });
  await showPrompt(s);
  await scheduleDwell(s);
  await saveState(s);
  await playChime();
}

// --- inference --------------------------------------------------------------

// Nothing to guess from yet: look again, less and less often.
async function tryLater(s) {
  s.observeTries++;
  s.observeUntil = Date.now() + Math.min(10 * 60_000, ASK_SECONDS * 1000 * 2 ** (s.observeTries - 1));
  await setAlarm('observe', s.observeUntil);
  await saveState(s);
}

async function runInference(force) {
  const job = await locked(async () => {
    const s = await loadState();
    if (s.mode !== 'observing' || (s.inferringSince && Date.now() - s.inferringSince < 30_000)) return null;
    const now = Date.now();
    // Nobody's there to answer; pick this up when they're back.
    if (!force && (s.idle || now < s.observeUntil - 250)) return null;
    if (s.askTyping && !force) {
      // They're typing their answer; don't swap the card out from under them.
      s.observeUntil = now + ASK_SECONDS * 1000;
      s.askTyping = false;
      await setAlarm('observe', s.observeUntil);
      await saveState(s);
      return null;
    }
    accrue(s, now);
    const observations = Object.values(s.observations);
    if (!observations.length || (!force && s.observedMs < MIN_OBSERVED_MS)) {
      // Not enough to go on yet (e.g. they've been on the new tab page).
      await tryLater(s);
      return null;
    }
    s.inferringSince = now;
    await saveState(s);
    return observations;
  });
  if (!job) return;

  // The local model on the companion guesses best (it can also see the
  // screen); keyword matching is the fallback when it isn't running.
  const local = inferTask(job);
  const reply = await syncRequest({ type: 'infer', pages: job }, 25_000);
  const task = reply?.task || local?.task || null;

  await locked(async () => {
    const s = await loadState();
    if (s.mode !== 'observing') return;
    s.inferringSince = null;
    if (!task || (!force && s.declinedGuesses.includes(task.toLowerCase()))) return tryLater(s);
    if (s.prompt) await hidePrompt(s);
    s.mode = 'confirming';
    s.guess = task;
    s.guessTokens = local?.contextTokens ?? [];
    s.prompt = newPrompt('confirm', { guess: task });
    await showPrompt(s);
    await saveState(s);
    await playChime();
  });
}

// --- prompts ----------------------------------------------------------------

function newPrompt(kind, fields) {
  return { id: crypto.randomUUID(), kind, ...fields, tabIds: [], shownUrls: [], windowId: null };
}

function promptView({ tabIds, shownUrls, windowId, pageKey, ...view }) {
  return view;
}

async function injectOverlay(tabId, view) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['overlay.js'] });
    await chrome.scripting.executeScript({ target: { tabId }, func: (v) => window.__onTaskOverlay.show(v), args: [view] });
    return true;
  } catch {
    return false; // pages extensions can't touch: new tab, chrome://, the Web Store, PDFs
  }
}

async function showPrompt(s) {
  const p = s.prompt;
  const c = s.current;
  if (!c || c.external) {
    // Not in Chrome. The companion can still tell them, and evaluate() shows
    // the card when they come back.
    if (p.kind === 'break') syncSend({ type: 'notify', title: p.isLong ? 'Long break' : 'Break time', body: `${p.minutes} minutes.` });
    if (p.kind === 'resume') syncSend({ type: 'notify', title: 'Break’s over', body: `Back to ${s.task}.` });
    if (p.kind === 'idle') syncSend({ type: 'notify', title: 'Still with it?', body: `No typing or scrolling for ${p.idleMinutes} minutes.` });
    return;
  }
  if (!c.neutral && (await injectOverlay(c.tabId, promptView(p)))) {
    if (!p.tabIds.includes(c.tabId)) p.tabIds.push(c.tabId);
    p.shownUrls.push(placeKey(c));
    return;
  }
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
  const win = await chrome.windows.create({ url: chrome.runtime.getURL('prompt.html'), type: 'popup', width, height, focused: !quiet, ...placement });
  p.windowId = win.id;
  p.shownUrls.push(placeKey(c));
}

async function hidePrompt(s) {
  const p = s.prompt;
  if (!p) return;
  s.prompt = null;
  for (const tabId of p.tabIds) {
    chrome.scripting.executeScript({ target: { tabId }, func: () => window.__onTaskOverlay?.hide() }).catch(() => {});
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
      await activate(s, s.guess, 'inferred', s.guessTokens);
      break;
    case 'confirm-correct':
      await activate(s, value.trim(), 'corrected', []);
      break;
    case 'ask-set':
      await activate(s, value.trim(), 'declared', []);
      break;
    // 'ask-later' just closes the card; the guess still comes after 20 seconds.
    case 'confirm-later':
      // They said not now: leave them alone for a while, and don't repeat this guess.
      s.mode = 'observing';
      s.declinedGuesses.push((s.guess || '').toLowerCase());
      s.observations = {};
      s.observedMs = 0;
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
        if (s.current && placeKey(s.current) === st.key) {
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
    // 'break-ok', 'resume-ok' and 'idle-here' just close the card.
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
  if (s.mode === 'active') {
    await resetDrift(s);
    Object.assign(s, { task, taskSource: 'declared', contextTokens: [], ...forgetJudgments() });
    if (s.syncId) syncSend({ type: 'session-update', id: s.syncId, task });
  } else await activate(s, task, 'declared', []);
  await saveState(s);
  await evaluate();
}

// What the toolbar popup shows: state with the current segment's time counted in.
async function view() {
  const state = structuredClone(await loadState());
  const settings = await getSettings();
  if (state.mode !== 'off') {
    accrue(state, Date.now());
    state.topDrift = topDomains(state.stats.driftDomains);
    delete state.observations;
    delete state.cache;
  }
  const { lastSummary = null } = await chrome.storage.local.get('lastSummary');
  const { history = [] } = await chrome.storage.local.get('history');
  const midnight = new Date(Date.now()).setHours(0, 0, 0, 0);
  return {
    version: chrome.runtime.getManifest().version, // lets pages spot a stale service worker
    state,
    lastSummary,
    todayMs: history.filter((h) => h.endedAt >= midnight).reduce((sum, h) => sum + h.onMs, 0),
    sync: await getSync(),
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
    await startTimer(s, next);
    if (s.timer) s.timer.blocksDone = blocksDone;
    if (s.prompt?.kind === 'break') await hidePrompt(s);
    shareTimer(s);
    await saveState(s);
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
  // The first time the companion is up with no phone paired, offer pairing.
  if (isWelcome && !(hub.devices.phones ?? []).length) {
    const { pairOffered } = await chrome.storage.local.get('pairOffered');
    if (!pairOffered) {
      await chrome.storage.local.set({ pairOffered: true });
      openDevicesTab();
    }
  }
  const s = await loadState();
  const remote = hub.session;

  // A session started on the phone: take on its task here too.
  if (remote && remote.source !== 'extension' && remote.id !== s.syncId && remote.id !== s.endedId) {
    if (s.mode === 'off') return startSession(remote.task, remote);
    accrue(s, Date.now());
    if (s.prompt) await hidePrompt(s);
    await activate(s, remote.task, 'remote', [], remote);
    await saveState(s);
    return evaluate();
  }

  // The companion restarted and lost the session: tell it again.
  if (isWelcome && !remote && s.mode === 'active' && s.syncId) {
    syncSend({ type: 'session-start', session: { id: s.syncId, task: s.task, startedAt: s.activeSince, timer: s.timer } });
  }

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
  if (by !== 'extension' && s.mode !== 'off' && s.syncId === id) await stopSession({ fromRemote: true });
}

initSync({
  onState: (hub, isWelcome) => locked(() => onHubState(hub, isWelcome)),
  onSessionEnded: (msg) => locked(() => onSessionEnded(msg)),
  onControl: (action) => locked(action === 'break' ? takeBreak : skipBreak),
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
    'ask-typing': () =>
      locked(async () => {
        const s = await loadState();
        if (s.prompt?.kind !== 'ask' || s.askTyping) return;
        s.askTyping = true;
        await saveState(s);
      }),
    'pair-companion': () => pair(msg.code, msg.port),
    'forget-phone': () => syncSend({ type: 'forget', phoneId: msg.phoneId }),
    'set-phone-active': () => syncSend({ type: 'set-active', phoneId: msg.phoneId, active: !!msg.active }),
    'rename-phone': () => syncSend({ type: 'rename', phoneId: msg.phoneId, name: msg.name }),
    'open-devices': () => openDevicesTab(),
  };
  const handler = handlers[msg?.type];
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

// A minute without input. On a page full of text that probably means
// reading, so ask quietly instead of assuming they've gone; on a textbook
// page with exercises, ask whether they're doing the questions. Otherwise,
// check in once the idle limit is reached.
async function onStill(s, settings, now) {
  s.stillSince = now - STILL_SECONDS * 1000;
  const c = s.current;
  if (!settings.idleMinutes) return; // asked never to be checked on
  let waitMs = idleLimitMs(settings);
  if (s.mode === 'active' && c && !c.neutral && !c.external && !inBreak(s) && !(await isAudible(c))) {
    if (studyActive(s, now)) {
      await setAlarm('idle-check', s.study.until);
      return;
    }
    const key = placeKey(c);
    const analysis = s.studyDeclined?.[key] ? null : await readCurrentPage(c);
    const kind = studyPrompt(analysis);
    if (kind) {
      s.study = { key, kind, analysis, until: null };
      if (s.prompt) await hidePrompt(s);
      s.prompt = newPrompt(kind, {
        words: analysis.words,
        totalWords: analysis.totalWords,
        minutes: Math.max(1, Math.round(analysis.readMs / 60_000)),
      });
      await showPrompt(s); // no chime: this one shouldn't pull them out of the page
      s.stats.studyAsks = (s.stats.studyAsks || 0) + 1;
      // Give them the benefit of the doubt while the question is up.
      waitMs = Math.max(waitMs, studyAllowanceMs(kind, analysis, now, s.timer?.phase === 'focus' ? s.timer.endsAt : null));
    }
  }
  await setAlarm('idle-check', s.stillSince + waitMs);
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
  if (s.mode === 'active' && !inBreak(s) && s.current && !s.current.neutral) {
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
  if (chime) await playChime();
}

// A locked screen is someone who walked away on purpose.
chrome.idle.onStateChanged.addListener((idleState) =>
  locked(async () => {
    const s = await loadState();
    if (s.mode === 'off') {
      if (idleState === 'active' && s.resumeTask) await offerResume(s.resumeTask);
      return;
    }
    const now = Date.now();
    if (idleState === 'active') {
      Object.assign(s, { stillSince: null, idle: false, awaySince: null });
      await clearAlarm('idle-check');
      // They're back, or they moved on without answering. Leave the card up
      // long enough to click, then clear it.
      if (['reading', 'questions', 'idle'].includes(s.prompt?.kind)) {
        s.prompt.expiresAt = now + EXPIRE_MS;
        await setAlarm('prompt-expire', s.prompt.expiresAt);
      }
      if (s.mode === 'observing' && now >= s.observeUntil) {
        s.observeUntil = now + ASK_SECONDS * 1000;
        await setAlarm('observe', s.observeUntil);
      }
    } else if (idleState === 'locked') {
      Object.assign(s, { stillSince: null, idle: true, awaySince: s.awaySince ?? now, study: null });
      await clearAlarm('idle-check');
    } else await onStill(s, await getSettings(), now);
    await saveState(s);
    await evaluate();
  }),
);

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
