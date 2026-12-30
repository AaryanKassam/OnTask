// Phone app state. There is at most one session: one started here, one run
// alongside Latent, or the computer's, which this phone follows. plan.ts says
// what a session means at any moment; this file decides which one it is, and
// passes it to the lock and the notifications.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import * as alerts from './alerts.ts';
import { fmtDur } from './format.ts';
import * as lock from './lock.ts';
import * as plan from './plan.ts';
import type { Rhythm, RhythmId, Session } from './plan.ts';
import * as sync from './sync.ts';

// The computer this phone is paired with. Saved once at pairing, then kept
// up to date (its IP address can change) every time they connect.
export interface PairedComputer {
  name: string; // e.g. Aaryan's MacBook Air
  host: string; // Bonjour name, stays the same when the IP address changes
  ip: string; // last address seen, the fallback
  port: number;
  token: string; // this phone's key
  phoneName: string;
}

export interface PairingLink {
  host: string;
  ip: string;
  port: number;
  code: string;
  computerName: string;
}

export interface Settings {
  computer: PairedComputer | null;
  sound: boolean;
  vibration: boolean;
  keepAwake: boolean;
  leaveReminder: boolean; // "Still on task?" when apps can't be locked
  rhythm: RhythmId;
  customFocusMin: number;
  customBreakMin: number;
  blocks: number;
  latent: boolean; // sessions started here run alongside Latent
  latentAutoStart: boolean; // opening Latent starts one
  latentLock: boolean; // Latent locks every app itself
  otherLock: boolean; // some other app does, all the time
}

export interface Thought {
  at: number;
  text: string;
  done: boolean;
}

export interface Finished {
  task: string;
  focusedMs: number;
  endedAt: number;
}

interface Data {
  loaded: boolean;
  settings: Settings;
  remote: { status: sync.SyncStatus; detail: string; hub: sync.HubState | null };
  session: Session | null;
  declinedId: string | null; // "Not now" for this computer session
  endedId: string | null; // ended here; the computer is told until it agrees
  invite: string | null; // a session whose notification was tapped, until it's answered
  lastLink: string | null; // the pairing link last acted on
  scanned: PairingLink | null; // a scanned code waiting for a tap on Pair
  thoughts: Thought[];
  finished: Finished | null; // the session that ended last, until dismissed
  history: Finished[];
  awaySince: number | null;
  pairing: (PairingLink & { phoneName: string }) | null; // pairing in progress
  notice: string | null; // e.g. "unpaired on your computer"
  active: boolean; // switched on in Chrome
  lock: lock.LockStatus | null;
}

const DEFAULT_SETTINGS: Settings = {
  computer: null,
  sound: true,
  vibration: true,
  keepAwake: true,
  leaveReminder: true,
  rhythm: 'pomodoro',
  customFocusMin: 30,
  customBreakMin: 5,
  blocks: 4,
  latent: false,
  latentAutoStart: false,
  latentLock: false,
  otherLock: false,
};
export const MAX_BLOCKS = 8;
const NO_TASK = 'Focus'; // shown when none was given; Chrome asks what it is
export const DEFAULT_NAME = Platform.OS === 'android' ? 'My Android phone' : 'My iPhone';
const KEY = 'ontask.phone';
const GRACE_MS = 15_000; // shorter trips away are a glance, not a pickup
const LEAVE_IDS = ['leave-1', 'leave-2'];
const HISTORY_LIMIT = 100;

let data: Data = {
  loaded: false,
  settings: DEFAULT_SETTINGS,
  remote: { status: 'off', detail: '', hub: null },
  session: null,
  declinedId: null,
  endedId: null,
  invite: null,
  lastLink: null,
  scanned: null,
  thoughts: [],
  finished: null,
  history: [],
  awaySince: null,
  pairing: null,
  notice: null,
  active: true,
  lock: null,
};
let appActive = AppState.currentState === 'active';
let notifiedId: string | null = null;
let lastPhase: string | null = null;
let sharedId: string | null = null; // the session of ours Chrome has been given
let closedId: string | null = null; // the session Chrome was in when it went away
let pushToken: string | null = null; // set when the computer can notify this phone itself
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

const SAVED = ['settings', 'session', 'declinedId', 'endedId', 'lastLink', 'thoughts', 'finished', 'history'] as const;

function commit(patch: Partial<Data>) {
  data = { ...data, ...patch };
  listeners.forEach((l) => l());
  if (!data.loaded) return; // never overwrite what's saved before reading it
  if (SAVED.some((k) => k in patch)) AsyncStorage.setItem(KEY, JSON.stringify(Object.fromEntries(SAVED.map((k) => [k, data[k]])))).catch(() => {});
}

export function useData(): Data {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => data,
    () => data,
  );
}

export function load(): Promise<void> {
  loading ??= (async () => {
    let saved: Partial<Data> = {};
    try {
      saved = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '{}');
    } catch {
      // start fresh
    }
    const known = Object.fromEntries(SAVED.filter((k) => saved[k] !== undefined).map((k) => [k, saved[k]]));
    data = { ...data, ...known, settings: { ...DEFAULT_SETTINGS, ...saved.settings }, lock: lock.readStatus() };
    await alerts.setupAlerts().catch(() => {});
    commit({ loaded: true });
    catchUp();
    configureSync();
  })();
  return loading;
}

// --- the session ------------------------------------------------------------

export function rhythmOf(s: Settings): Rhythm {
  if (s.rhythm === 'custom') return { focusMin: s.customFocusMin, breakMin: s.customBreakMin, longMin: s.customBreakMin * 3, longEvery: 4 };
  return plan.RHYTHMS[s.rhythm] ?? plan.RHYTHMS.pomodoro;
}

const minutes = (ms: number) => Math.max(1, Math.round(ms / 60_000));

export const standsDown = (d: Data, source: Session['source']) => lock.standDown(source, d.settings, d.lock);

// What the notifications say at each turn, and who does the locking.
function withNotes(s: Session): Session {
  const otherLock = standsDown(data, s.source) !== null;
  const open = lock.isReady(data.lock) && !otherLock ? ' Your apps are open.' : '';
  const held = plan.pausedOnComputer(s);
  const segments = s.segments.map((g, i) => ({
    ...g,
    note:
      i === 0 || held
        ? undefined
        : g.phase === 'break'
          ? { title: g.long ? 'Long break' : 'Break', body: `${minutes(g.end - g.start)} minutes.${open}` }
          : { title: 'Break’s over', body: s.source === 'latent' ? `Open Latent to start block ${g.block}.` : `Back to ${s.task}.` },
  }));
  if (held) return { ...s, segments, otherLock, endNote: { title: 'Still paused', body: `${s.task} is paused on your computer.${open}` } };
  return { ...s, segments, otherLock, endNote: s.blocks ? { title: 'Session done', body: `${s.task}.${open}` } : undefined };
}

// The one way the session changes: saved, locked and scheduled together.
function setSession(session: Session | null, patch: Partial<Data> = {}) {
  const next = session && withNotes(session);
  commit({ ...patch, session: next });
  lock.apply(next);
  if (!lock.canLock) alerts.scheduleSession(next, data.settings.sound);
  if (!next) lastPhase = null;
  reportFollowing();
}

// So Chrome can show which phones are in the session.
function reportFollowing() {
  const s = data.session;
  sync.send({ type: 'following', id: s && s.source !== 'latent' ? s.id : null });
}

function finish(at = Date.now()) {
  const s = data.session;
  if (!s) return;
  const endedAt = Math.min(at, plan.endsAt(s));
  const focusedMs = plan.focusedMs(s, endedAt);
  alerts.cancel(...LEAVE_IDS);
  // Opened Latent for a moment, or changed your mind: not worth a summary.
  if (focusedMs < 60_000) {
    setSession(null, { awaySince: null });
    return;
  }
  const finished = { task: s.task, focusedMs, endedAt };
  setSession(null, { finished, history: [finished, ...data.history].slice(0, HISTORY_LIMIT), awaySince: null });
}

function alertUser() {
  if (data.settings.sound) alerts.chime();
  if (data.settings.vibration) alerts.buzz();
}

// Called every second while the app is open, and when it comes back.
export function tick(now = Date.now()) {
  if (data.session?.source === 'latent') followLatent();
  const s = data.session;
  if (!s) return;
  const { phase, index } = plan.statusAt(s, now);
  if (phase === 'over') {
    // A long pause on the computer opens the apps, but isn't the end of it.
    if (plan.pausedOnComputer(s) && computerSession()?.id === s.id) return;
    if (appActive && lastPhase) alertUser();
    finish(now);
    return;
  }
  const key = `${phase}:${index}`;
  if (lastPhase && key !== lastPhase && appActive && phase !== 'paused') alertUser();
  lastPhase = key;
}

// The automation can report Latent closing a moment after OnTask is in front.
function followLatent() {
  const running = lock.runningSession();
  const s = data.session;
  if (running && s && running.id === s.id && (running.latentClosedAt !== s.latentClosedAt || plan.endsAt(running) !== plan.endsAt(s))) commit({ session: running });
}

// iOS may have moved the session on, or started one, while we were asleep.
function catchUp() {
  const running = lock.runningSession();
  if (running && (running.id !== data.session?.id || running.source === 'latent')) commit({ session: running });
  commit({ lock: lock.readStatus() });
  lastPhase = null; // whatever changed while away was already announced
  tick();
}

export function start(task: string) {
  const { settings, remote } = data;
  const now = Date.now();
  const rhythm = rhythmOf(settings);
  const blocks = Math.min(MAX_BLOCKS, Math.max(1, settings.blocks));
  const session: Session = {
    id: `phone-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    task: task.trim() || NO_TASK,
    source: settings.latent ? 'latent' : 'phone',
    startedAt: now,
    segments: plan.buildSegments(rhythm, blocks, now),
    blocks,
    openEnded: false,
    auto: false,
    // When Latent tells us it's open, wait for that, so both clocks start together.
    latentClosedAt: settings.latent && data.lock?.latentSeen ? now : null,
  };
  setSession(session, { invite: null, thoughts: data.thoughts.filter((t) => !t.done), finished: null });
  lastPhase = null;
  tick(now);
  if (settings.vibration) alerts.buzz('lock');
  askPermissions(session.id);
  if (remote.status === 'connected') share();
}

// Both are asked for the first time they matter, one after the other.
async function askPermissions(id: string) {
  if (await alerts.ensureNotificationPermission()) {
    // Notifications asked for before permission was given are dropped.
    if (!lock.canLock && data.session?.id === id) alerts.scheduleSession(data.session, data.settings.sound);
    registerPush();
  }
  if (data.lock?.access === 'undetermined' && !data.session?.otherLock) await setUpLock();
}

// Start our session in Chrome too: it then runs the timer and watches the
// screen. If the computer wasn't in reach yet, this happens when it is, from
// wherever the session has got to. A Latent session stays here, since its
// clock stops and starts with Latent.
function share() {
  const s = data.session;
  if (!s || s.source !== 'phone' || !data.active || sharedId === s.id) return;
  const now = Date.now();
  const { phase, index } = plan.statusAt(s, now);
  if (phase !== 'focus' && phase !== 'break') return;
  sharedId = s.id;
  const g = s.segments[index];
  const timer = { kind: 'phone', phase, phaseStartedAt: g.start, endsAt: g.end, blocksDone: phase === 'break' ? g.block : g.block - 1, isLong: g.long, ...rhythmOf(data.settings), blocks: s.blocks };
  sync.send({ type: 'session-start', session: { id: s.id, task: s.task === NO_TASK ? '' : s.task, startedAt: s.startedAt, timer } });
}

// Chrome runs the timer of a shared session, so ask it. Out of reach, do it here.
function control(action: 'break' | 'skip' | 'resume') {
  const s = data.session;
  if (!s) return;
  if (s.source === 'computer' && data.remote.status === 'connected' && data.remote.hub?.devices.extension) sync.send({ type: 'control', action });
  else if (action !== 'resume') {
    setSession(plan.cutShort(s, Date.now()));
    lastPhase = null; // they pressed the button; no need to chime
    tick();
  }
}
export const takeBreak = () => control('break');
export const skipBreak = () => control('skip');
export const resume = () => control('resume');

// End the session, here and on the computer, whichever started it. If the
// computer is out of reach it's told as soon as it isn't.
export function end() {
  const s = data.session;
  if (!s) return;
  if (s.source !== 'latent') sync.send({ type: 'session-end', id: s.id });
  commit({ declinedId: s.id, endedId: s.id });
  finish();
}

// The computer ended it. Heard over the Wi-Fi, or from a notification.
export function endedOnComputer(id: string) {
  if (id !== data.session?.id) return;
  if (appActive) alertUser();
  finish();
}

const computerSession = () => (data.active ? (data.remote.hub?.session ?? null) : null);

export function follow() {
  const s = computerSession();
  if (!s) return;
  setSession(plan.fromComputer(s), { declinedId: null, invite: null, finished: null, thoughts: data.thoughts.filter((t) => !t.done) });
  lastPhase = null;
  tick();
  if (data.settings.vibration) alerts.buzz('lock');
  askPermissions(s.id);
}

export const decline = () => commit({ declinedId: computerSession()?.id ?? data.invite, invite: null });

// A notification from the computer was tapped.
export async function openNews({ kind, id }: alerts.News) {
  await load();
  if (kind === 'ended') endedOnComputer(id);
  else if (id !== data.session?.id && id !== data.endedId) commit({ invite: id, declinedId: null });
  sync.connect();
}

// The computer's session, when there's one to offer.
export function offered(d: Data) {
  const s = d.active && d.remote.status === 'connected' ? d.remote.hub?.session : null;
  return s && !d.session && s.id !== d.declinedId ? s : null;
}

// --- locking and Latent -----------------------------------------------------

export async function setUpLock() {
  if (data.lock?.access !== 'approved') await lock.requestAccess();
  lockChanged();
}

export async function chooseKept() {
  await lock.pickKept();
  lockChanged();
}

// Applies to the block they're in, too.
function lockChanged() {
  commit({ lock: lock.readStatus() });
  if (data.session) setSession(data.session);
  shareLatentPlan();
}

// What iOS starts by itself when Latent opens.
function shareLatentPlan() {
  const { settings } = data;
  if (!settings.latent || !settings.latentAutoStart) return lock.setLatentPlan(null);
  lock.setLatentPlan(
    withNotes({ id: 'plan', task: 'Latent session', source: 'latent', startedAt: 0, segments: plan.buildSegments(rhythmOf(settings), settings.blocks, 0), blocks: settings.blocks, openEnded: false, auto: true, latentClosedAt: null }),
  );
}

export function updateSettings(patch: Partial<Omit<Settings, 'computer'>>) {
  commit({ settings: { ...data.settings, ...patch } });
  if ('otherLock' in patch || 'latentLock' in patch) lockChanged();
  else shareLatentPlan();
}

// --- link to the computer ---------------------------------------------------

const syncHandlers: sync.SyncHandlers = {
  onStatus(status, detail) {
    if (data.remote.status === status && data.remote.detail === detail) return;
    commit({ remote: { status, detail, hub: status === 'connected' ? data.remote.hub : null } });
  },
  onState(hub, isWelcome) {
    commit({ remote: { status: 'connected', detail: '', hub } });
    const s = hub.session;
    const mine = data.session;
    if (isWelcome) {
      sync.send({ type: 'open', open: appActive });
      reportFollowing();
      registerPush();
    }
    if (s && s.id === data.endedId) {
      sync.send({ type: 'session-end', id: s.id }); // it missed this the first time
      return;
    }
    if (!s) share();
    if (mine && s && s.id === mine.id) {
      // Only when the timer or task moved: this arrives on every screen check too.
      const next = plan.fromComputer(s);
      const outline = (x: Session) => JSON.stringify([x.task, x.source, x.blocks, x.latentClosedAt, x.segments.map((g) => [g.phase, g.start, g.end])]);
      if (outline(next) !== outline(mine)) setSession(next);
      tick();
      return;
    }
    // The companion restarted and Chrome hasn't told it about the session yet.
    if (mine && !s && !hub.devices.extension && hub.ended?.id !== mine.id) return;
    // It ended while we were out of touch, or Chrome moved on to another.
    if (mine?.source === 'computer') finish();
    if (!s || !data.active || data.session) return;
    if (s.id === closedId) {
      closedId = null;
      follow(); // Chrome restarted and carried on, so there's nothing new to confirm
    } else if (s.id !== data.declinedId && s.id !== notifiedId) {
      notifiedId = s.id;
      if (appActive) alertUser();
      else if (!pushToken) alerts.notifyNow('OnTask started on your computer', 'Tap to confirm and start it here too.', data.settings.sound, { kind: 'started', id: s.id });
    }
  },
  onSessionEnded({ id, by }) {
    if (id !== data.session?.id) return;
    if (by === 'closed') closedId = id;
    endedOnComputer(id);
    if (!appActive && !pushToken) alerts.notifyNow('Session ended on your computer', 'It’s over here too.', data.settings.sound);
  },
  onPaired(token, phone) {
    const p = data.pairing;
    if (!p) return;
    const computer: PairedComputer = { name: p.computerName, host: p.host, ip: p.ip, port: p.port, token, phoneName: phone.name };
    sync.adoptToken(token); // reconnect as this phone from now on, not with the code
    commit({ settings: { ...data.settings, computer }, pairing: null, notice: null });
    // So it can say when a session starts there.
    alerts.ensureNotificationPermission().then(registerPush);
  },
  onWelcome(computer) {
    const c = data.settings.computer;
    if (!c) return;
    const ip = computer.addresses[0] ?? c.ip;
    if (c.name === computer.name && c.host === computer.host && c.ip === ip && c.port === computer.port) return;
    commit({ settings: { ...data.settings, computer: { ...c, name: computer.name, host: computer.host || c.host, ip, port: computer.port } } });
  },
  onYou(you) {
    const c = data.settings.computer;
    const settings = c && c.phoneName !== you.name ? { ...data.settings, computer: { ...c, phoneName: you.name } } : data.settings;
    commit({ settings, active: you.active });
    // Switched off in Chrome: stop following its session.
    if (!you.active && data.session?.source === 'computer') finish();
  },
  onForgotten() {
    if (data.session?.source === 'computer') finish();
    commit({ settings: { ...data.settings, computer: null }, notice: 'This phone was unpaired on your computer.' });
    syncHandlers.onStatus('off', '');
  },
};

// Lets the computer reach this phone while OnTask is closed.
async function registerPush() {
  if (!data.settings.computer) return;
  pushToken = await alerts.pushToken();
  if (pushToken) sync.send({ type: 'push-token', token: pushToken });
}

function configureSync() {
  const c = data.settings.computer;
  const p = data.pairing;
  if (c) sync.configure({ hosts: [c.host, c.ip], port: c.port, token: c.token }, syncHandlers);
  else if (p) sync.configure({ hosts: [p.ip, p.host], port: p.port, pair: { code: p.code, name: p.phoneName } }, syncHandlers);
  else sync.configure(null, syncHandlers);
}

// Read a pairing link from the QR code shown in Chrome. It works whether it
// was scanned by the phone's camera (an Expo Go link) or inside the app.
export function parsePairingLink(params: Record<string, string | string[] | undefined>): PairingLink | null {
  const one = (k: string) => {
    const v = params[k];
    return (Array.isArray(v) ? v[0] : v)?.trim() ?? '';
  };
  const link = { host: one('h'), ip: one('i'), port: Number(one('p')) || 4517, code: sync.cleanCode(one('c')), computerName: one('n') || 'your computer' };
  return (link.host || link.ip) && link.code ? link : null;
}

export function pairingLinkFromUrl(raw: string): PairingLink | null {
  const query = raw.split('?')[1];
  if (!query) return null;
  return parsePairingLink(Object.fromEntries(new URLSearchParams(query)));
}

// A scanned code. Scanning is the go-ahead, so a phone with no computer pairs
// at once. It waits for a tap when that would replace a computer, or when it's
// an old launch link coming round again after the app reloads.
// Returns whether there's something to show on the pairing screen.
export function takeLink(link: PairingLink, fresh: boolean): boolean {
  const key = JSON.stringify(link);
  const seen = !fresh && key === data.lastLink;
  if (seen && (data.settings.computer || data.pairing)) return false;
  commit({ lastLink: key });
  if (isSameComputer(link)) refreshAddress(link);
  else if (seen || data.settings.computer) commit({ scanned: link });
  else pairWith(link, DEFAULT_NAME);
  return true;
}

export function pairWith(link: PairingLink, phoneName: string) {
  // Pairing with a new computer replaces the old one.
  if (data.session?.source === 'computer') finish();
  commit({ settings: { ...data.settings, computer: null }, pairing: { ...link, phoneName: phoneName.trim() || 'My phone' }, scanned: null, notice: null });
  configureSync();
}

// Scanning the QR code again from the same computer (to reopen the app after
// its address changed) shouldn't pair a second time: just note the address.
export function isSameComputer(link: PairingLink) {
  const c = data.settings.computer;
  return !!c && !!link.host && c.host === link.host;
}

export function refreshAddress(link: PairingLink) {
  const c = data.settings.computer;
  if (!c) return;
  commit({ settings: { ...data.settings, computer: { ...c, ip: link.ip || c.ip, port: link.port } } });
  configureSync();
}

export function cancelPairing() {
  commit({ pairing: null });
  configureSync();
}

// Unpair this phone. The computer forgets its key too.
export function unpair() {
  if (data.session?.source === 'computer') finish();
  sync.send({ type: 'forget' });
  commit({ settings: { ...data.settings, computer: null }, pairing: null });
  setTimeout(configureSync, 300); // let the forget message go out first
}

// --- thoughts and summary ---------------------------------------------------

export const dropScanned = () => commit({ scanned: null });
export const dismissSummary = () => commit({ finished: null });
export const parkThought = (text: string) => commit({ thoughts: [...data.thoughts, { at: Date.now(), text, done: false }] });
export const toggleThought = (at: number) => commit({ thoughts: data.thoughts.map((t) => (t.at === at ? { ...t, done: !t.done } : t)) });

export function focusedToday(d: Data, now = Date.now()): number {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  return d.history.filter((h) => h.endedAt >= midnight).reduce((sum, h) => sum + h.focusedMs, 0);
}

// --- leaving and coming back ------------------------------------------------

// With apps locked, leaving is fine: what's left open is what they chose to
// leave open. Without the lock, a reminder is all there is.
function onLeave(now: number) {
  const s = data.session;
  if (!s || s.source === 'latent' || s.otherLock || lock.isReady(data.lock)) return;
  const status = plan.statusAt(s, now);
  if (status.phase !== 'focus') return;
  commit({ awaySince: now });
  sync.send({ type: 'phone-away' });
  if (!data.settings.leaveReminder) return;
  const left = s.openEnded ? '' : `, ${fmtDur(status.left)} left in this block`;
  const reminders = [
    { id: LEAVE_IDS[0], after: GRACE_MS, title: 'Still on task?', body: `${s.task}${left}.` },
    { id: LEAVE_IDS[1], after: GRACE_MS + 3 * 60_000, title: 'You left OnTask', body: `${s.task} is waiting.` },
  ];
  for (const r of reminders) if (r.after < status.left) alerts.scheduleAt(r.id, now + r.after, r.title, r.body, data.settings.sound);
}

function onReturn(now: number) {
  alerts.cancel(...LEAVE_IDS);
  catchUp();
  sync.connect(); // the socket may have dropped while in the background
  if (data.awaySince === null) return;
  const away = now - data.awaySince;
  sync.send({ type: 'phone-back' });
  if (away >= GRACE_MS) sync.send({ type: 'phone-check' });
  commit({ awaySince: null });
}

export function onAppStateChange(status: AppStateStatus) {
  if (status === 'background' && appActive) {
    appActive = false;
    sync.send({ type: 'open', open: false });
    if (data.loaded) onLeave(Date.now());
  } else if (status === 'active' && !appActive) {
    appActive = true;
    sync.send({ type: 'open', open: true });
    if (data.loaded) onReturn(Date.now());
  }
}
