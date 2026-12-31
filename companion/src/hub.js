// The hub the phone app and the Chrome extension connect to. It holds one
// shared session and relays what each device knows: the task, phone pickups,
// and what's on screen. Only the list of paired phones is kept on disk.
//
// Signing in: the extension presents its own key; a paired phone presents the
// key it got when it paired; a new phone presents the pairing code and a name
// for itself, and gets its key back.

import { WebSocketServer } from 'ws';
import { isPushToken } from './push.js';

const DEVICES = ['extension', 'phone'];
const HELLO_TIMEOUT_MS = 5000;
const MAX_BAD_CODES = 10; // wrong codes allowed per window, from everyone together
const BAD_CODE_WINDOW_MS = 10 * 60_000;
const EXTENSION_GRACE_MS = 3 * 60_000; // Chrome's background restarts often; quitting lasts longer

export const normalizeCode = (code) => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// A web page can open a socket to this computer, but its Origin header gives
// it away. The phone app sends this hub's own address, the extension its own.
function fromWebPage(req) {
  const { origin, host } = req.headers;
  if (!origin || !/^https?:/i.test(origin)) return false;
  return origin.replace(/^https?:\/\//i, '').toLowerCase() !== String(host).toLowerCase();
}

// In-memory stand-in for config.js, for tests and --no-save runs.
export function memoryAuth(code) {
  const devices = [];
  return {
    code,
    extensionToken: `ext-${code}`,
    phones: () => devices.map(({ id, name, pairedAt, lastSeen, active }) => ({ id, name, pairedAt, lastSeen, active: active !== false })),
    findByToken: (token) => devices.find((d) => d.token === token) ?? null,
    async addPhone(name) {
      const d = { id: `phone-${devices.length + 1}`, name: name || 'Phone', token: `tok-${devices.length + 1}-${Math.random().toString(36).slice(2)}`, pairedAt: Date.now(), lastSeen: Date.now(), active: true };
      devices.push(d);
      return d;
    },
    async removePhone(id) {
      devices.splice(0, devices.length, ...devices.filter((d) => d.id !== id));
    },
    async setActive(id, active) {
      const d = devices.find((x) => x.id === id);
      if (d) d.active = !!active;
    },
    async rename(id, name) {
      const d = devices.find((x) => x.id === id);
      if (d) d.name = name;
    },
    async touch() {},
    pushToken: (id) => devices.find((x) => x.id === id)?.pushToken ?? null,
    async setPushToken(id, token) {
      const d = devices.find((x) => x.id === id);
      if (d) d.pushToken = token;
    },
  };
}

export function createHub({ port, host = '0.0.0.0', code, auth = memoryAuth(code), computer = { name: 'This computer', host: '', addresses: [] }, log = () => {}, extensionGraceMs = EXTENSION_GRACE_MS, push = async () => {} }) {
  const wss = new WebSocketServer({ port, host, maxPayload: 64 * 1024, verifyClient: ({ req }) => !fromWebPage(req) });
  let badCodes = [];
  let extensionGone = null;
  const clients = new Map(); // socket -> { device, phoneId, name, active, open }
  const followed = new Map(); // phone id -> the session it's in, remembered while it's out of reach
  const stopped = new Map(); // sessions someone ended -> who, so a device that missed it can't bring one back
  const listeners = new Set();
  const requestHandlers = new Map(); // message type -> (device, msg, reply) => void
  const state = {
    session: null, // { id, task, startedAt, source, timer, pausedAt }
    ended: null, // { id, by }: the last one to end
    devices: { extension: false, phone: false, phones: [] }, // phones: [{ id, name, connected, lastSeen }]
    phone: { away: false, since: null, checks: 0 },
    screen: null, // { app, title, verdict, activity, reason, at }
    watcher: { status: 'starting', detail: '' },
  };

  const send = (ws, msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));

  function toAll(msg) {
    for (const [ws, info] of clients) if (info.device) send(ws, msg);
  }

  // A phone that's switched off in Chrome stays connected but sees no session.
  const viewFor = (info) =>
    info.device === 'phone' && !info.active ? { ...state, session: null, screen: null, phone: { away: false, since: null, checks: 0 } } : state;

  function changed() {
    refreshDevices();
    for (const [ws, info] of clients) if (info.device) send(ws, { type: 'state', state: viewFor(info) });
    for (const l of listeners) l(state);
  }

  const you = (info) => ({ id: info.phoneId ?? null, name: info.name, active: info.active !== false });

  // Chrome turned a phone on or off, or renamed it: tell that phone.
  async function updatePhone(id, patch) {
    if ('active' in patch) await auth.setActive(id, patch.active);
    if ('name' in patch) await auth.rename(id, patch.name);
    const p = auth.phones().find((x) => x.id === id);
    if (!p) return;
    for (const [ws, info] of clients) {
      if (info.phoneId !== id) continue;
      Object.assign(info, { name: p.name, active: p.active });
      send(ws, { type: 'you', you: you(info) });
    }
    refreshDevices();
    changed();
  }

  function refreshDevices() {
    const infos = [...clients.values()];
    const phones = auth.phones().map((p) => ({ ...p, connected: infos.some((c) => c.phoneId === p.id), following: !!state.session && infos.some((c) => c.phoneId === p.id && c.following === state.session.id) }));
    state.devices = { extension: infos.some((c) => c.device === 'extension'), phone: phones.some((p) => p.connected), phones };
  }

  // Tell phones that don't have OnTask in front of them.
  function pushToPhones(kind, sessionId) {
    const infos = [...clients.values()];
    const away = auth.phones().filter((p) => p.active && !infos.some((c) => c.phoneId === p.id && c.open) && (kind === 'started' || followed.get(p.id) === sessionId));
    return Promise.all(
      away.map(async (p) => {
        const token = auth.pushToken(p.id);
        if (!token) return;
        try {
          if ((await push(token, kind, sessionId)) === 'gone') await auth.setPushToken(p.id, null);
          else log(`notified ${p.name}: ${kind}`);
        } catch (err) {
          log(`couldn't notify ${p.name}: ${err.message}`);
        }
      }),
    );
  }

  async function forgetPhone(id) {
    followed.delete(id);
    await auth.removePhone(id);
    for (const [ws, info] of clients) {
      if (info.phoneId === id) {
        send(ws, { type: 'error', code: 'forgotten', message: 'This phone was removed from OnTask on your computer.' });
        ws.close(4004, 'forgotten');
      }
    }
    refreshDevices();
    changed();
  }

  async function signIn(ws, info, msg, req) {
    const reject = (message, code = 'bad-code') => {
      send(ws, { type: 'error', code, message });
      ws.close(4003, code);
    };
    // Six characters is a short code, so don't allow endless guesses at it.
    const codeMatches = (given) => {
      const now = Date.now();
      badCodes = badCodes.filter((at) => now - at < BAD_CODE_WINDOW_MS);
      if (badCodes.length >= MAX_BAD_CODES) return false;
      if (normalizeCode(given) === auth.code) return true;
      badCodes.push(now);
      return false;
    };
    if (msg.type !== 'hello' || !DEVICES.includes(msg.device)) return reject('Say hello first');
    if (msg.device === 'extension') {
      if (msg.token !== auth.extensionToken && !codeMatches(msg.token)) return reject('Wrong pairing code');
      Object.assign(info, { device: 'extension', name: 'Chrome' });
      clearTimeout(extensionGone);
    } else {
      let phone = msg.token ? auth.findByToken(msg.token) : null;
      if (!phone && msg.pair) {
        if (!codeMatches(msg.pair.code)) return reject('Wrong pairing code');
        phone = await auth.addPhone(msg.pair.name);
        send(ws, { type: 'paired', token: phone.token, phone: { id: phone.id, name: phone.name } });
        log(`paired a new phone: ${phone.name}`);
      }
      if (!phone) {
        return msg.token ? reject('This phone was removed from OnTask on your computer. Pair it again.', 'forgotten') : reject('Wrong pairing code');
      }
      Object.assign(info, { device: 'phone', phoneId: phone.id, name: phone.name, active: phone.active !== false, open: true });
      auth.touch(phone.id);
    }
    refreshDevices();
    log(`${info.name} connected (${req.socket.remoteAddress})`);
    send(ws, { type: 'welcome', state: viewFor(info), computer: { ...computer, port }, you: you(info) });
    changed();
  }

  function markStopped(id, by) {
    stopped.set(id, by);
    if (stopped.size > 50) stopped.delete(stopped.keys().next().value);
  }

  // `by` is the device that stopped it, or 'closed' when Chrome went away,
  // which may yet come back to it. `done`: it ran its course, so phones already
  // have a notification of their own.
  async function endSession(by, done = false) {
    if (!state.session) return;
    const { id } = state.session;
    if (by !== 'closed') markStopped(id, by);
    state.session = null;
    state.ended = { id, by };
    state.phone = { away: false, since: null, checks: 0 };
    state.screen = null;
    toAll({ type: 'session-ended', id, by });
    changed();
    const pushed = done ? null : pushToPhones('ended', id);
    for (const [phoneId, followedId] of followed) if (followedId === id) followed.delete(phoneId);
    await pushed;
  }

  function cleanTimer(t) {
    if (!t || typeof t !== 'object') return null;
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
    return {
      kind: String(t.kind ?? '').slice(0, 20),
      phase: t.phase === 'break' ? 'break' : 'focus',
      endsAt: num(t.endsAt),
      phaseStartedAt: num(t.phaseStartedAt),
      blocksDone: num(t.blocksDone) ?? 0,
      isLong: !!t.isLong,
      // The lengths, so the phone knows the blocks ahead even when it can't
      // reach this computer, and Chrome can carry on a timer the phone started.
      flow: !!t.flow,
      focusMin: num(t.focusMin),
      breakMin: num(t.breakMin),
      longMin: num(t.longMin),
      longEvery: num(t.longEvery) ?? 0,
      blocks: num(t.blocks) || null, // where it stops, if the phone set a number
    };
  }

  function handle(info, msg, reply) {
    const { device } = info;
    if (device === 'phone' && !info.active && !['forget', 'open', 'push-token'].includes(msg.type)) return; // switched off in Chrome
    const custom = requestHandlers.get(msg.type);
    if (custom) return custom(device, msg, reply);
    switch (msg.type) {
      case 'forget': // a phone unpairing itself, or Chrome removing one
        if (device === 'phone') forgetPhone(info.phoneId);
        else if (msg.phoneId) forgetPhone(String(msg.phoneId));
        break;
      case 'set-active':
        if (device === 'extension' && msg.phoneId) updatePhone(String(msg.phoneId), { active: !!msg.active });
        break;
      case 'rename':
        if (device === 'extension' && msg.phoneId && String(msg.name ?? '').trim()) updatePhone(String(msg.phoneId), { name: String(msg.name).trim().slice(0, 40) });
        break;
      case 'session-start': {
        const s = msg.session ?? {};
        if (!s.id) return;
        // It was ended while this device was out of touch.
        if (stopped.has(String(s.id))) {
          reply({ type: 'session-ended', id: String(s.id), by: stopped.get(String(s.id)) });
          return;
        }
        // A phone session started without a task. Phones on older versions call
        // that "Focus".
        const untitled = !s.task || (s.untitled ?? (device === 'phone' && /^focus$/i.test(String(s.task).trim())));
        state.session = {
          id: String(s.id).slice(0, 64),
          task: String(s.task || 'Focus').slice(0, 200),
          untitled: !!untitled,
          startedAt: Number(s.startedAt) || Date.now(),
          source: device,
          timer: cleanTimer(s.timer),
          pausedAt: Number(s.pausedAt) || null, // the clock stands still from here
        };
        state.phone = { away: false, since: null, checks: 0 };
        state.screen = null;
        log(`${info.name} started “${state.session.task}”`);
        changed();
        // `again`: Chrome reconnected mid-session, which is no news.
        if (device === 'extension' && !s.again) pushToPhones('started', state.session.id);
        break;
      }
      case 'session-update': // the timer moved on, or the task changed
        if (!state.session || String(msg.id) !== state.session.id) return;
        if ('timer' in msg) state.session = { ...state.session, timer: cleanTimer(msg.timer) };
        if ('pausedAt' in msg) state.session = { ...state.session, pausedAt: Number(msg.pausedAt) || null };
        if (msg.task && msg.task !== state.session.task) state.screen = null; // judged against the old task
        if (msg.task) state.session = { ...state.session, task: String(msg.task).slice(0, 200), untitled: false };
        changed();
        break;
      case 'session-end':
        if (state.session && String(msg.id) === state.session.id) {
          log(`${info.name} ended the session`);
          endSession(device, !!msg.done);
        } else if (msg.id) markStopped(String(msg.id).slice(0, 64), device); // Chrome may not have shared it again yet
        break;
      case 'control': // the phone asks Chrome, which runs the timer, to start or skip a break, or to carry on
        if (device !== 'phone' || !['break', 'skip', 'resume'].includes(msg.action)) return;
        for (const [ws, other] of clients) if (other.device === 'extension') send(ws, { type: 'control', action: msg.action });
        break;
      case 'following': // the session this phone is showing, or null
        if (device !== 'phone') return;
        info.following = msg.id ? String(msg.id).slice(0, 64) : null;
        if (info.following) followed.set(info.phoneId, info.following);
        else followed.delete(info.phoneId);
        changed();
        break;
      case 'open': // whether OnTask is in front on this phone
        if (device === 'phone') info.open = !!msg.open;
        break;
      case 'push-token':
        if (device === 'phone' && isPushToken(msg.token)) auth.setPushToken(info.phoneId, msg.token);
        break;
      case 'phone-away':
        if (device !== 'phone') return;
        state.phone = { ...state.phone, away: true, since: Date.now() };
        changed();
        break;
      case 'phone-back':
        if (device !== 'phone') return;
        state.phone = { ...state.phone, away: false, since: null };
        changed();
        break;
      case 'phone-check': // the user confirmed they were on their phone
        if (device !== 'phone') return;
        state.phone = { ...state.phone, checks: state.phone.checks + 1 };
        log(`${info.name} was picked up mid-block`);
        changed();
        break;
      // 'ping' keeps the extension's service worker awake; nothing to do.
    }
  }

  wss.on('connection', (ws, req) => {
    const info = { device: null, phoneId: null, name: null, signingIn: false };
    clients.set(ws, info);
    const helloTimer = setTimeout(() => ws.close(4001, 'hello required'), HELLO_TIMEOUT_MS);

    ws.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (!clients.has(ws)) return;
      if (!info.device) {
        // Nothing is shared until a connection signs in, so a web page or
        // another device on the network can't read or change the session.
        if (info.signingIn) return;
        info.signingIn = true;
        clearTimeout(helloTimer);
        await signIn(ws, info, msg, req);
        info.signingIn = false;
        return;
      }
      handle(info, msg, (out) => send(ws, out));
    });

    ws.on('close', () => {
      clearTimeout(helloTimer);
      clients.delete(ws);
      if (info.device) {
        refreshDevices();
        log(`${info.name} disconnected`);
        // Chrome was quit mid-session: end it, or phones would follow a timer
        // nobody is running.
        if (info.device === 'extension' && !state.devices.extension) {
          clearTimeout(extensionGone);
          extensionGone = setTimeout(() => !state.devices.extension && endSession('closed'), extensionGraceMs);
          extensionGone.unref();
        }
        changed();
      }
    });
    ws.on('error', () => {});
  });

  return {
    state,
    ready: new Promise((resolve, reject) => {
      wss.once('listening', resolve);
      wss.once('error', reject);
    }),
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    forgetPhone,
    updatePhone,
    endSession,
    // Requests that need the screen watcher, e.g. 'check-now' and 'infer'.
    onRequest(type, fn) {
      requestHandlers.set(type, fn);
    },
    setScreen(screen) {
      state.screen = screen;
      changed();
    },
    setWatcher(status, detail = '') {
      if (state.watcher.status === status && state.watcher.detail === detail) return;
      state.watcher = { status, detail };
      changed();
    },
    close: () => new Promise((resolve) => {
      clearTimeout(extensionGone);
      for (const ws of clients.keys()) ws.terminate();
      wss.close(() => resolve());
    }),
  };
}
