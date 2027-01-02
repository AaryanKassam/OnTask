// A small fake of the chrome.* APIs background.js uses, with a controllable
// clock, so whole sessions can be driven from Node tests.

const ev = () => {
  const ls = [];
  return { addListener: (f) => ls.push(f), fire: (...a) => ls.map((f) => f(...a)) };
};
const store = (obj) => ({
  get: async (k) => ({ [k]: structuredClone(obj[k]) }),
  set: async (o) => Object.assign(obj, structuredClone(o)),
  remove: async (k) => delete obj[k],
});

export function installChrome({ now = Date.UTC(2026, 9, 12, 14), tabs = [], settings } = {}) {
  const t = {
    now,
    session: {},
    local: settings ? { settings } : {},
    alarms: {},
    injected: [], // overlay cards shown: { tabId, view }
    hidden: 0,
    touched: 0, // times a script was put in a page, to read it or show a card
    windows: [], // fallback prompt windows
    opened: [], // tabs created
    chimes: 0,
    tabs: tabs.map((tab, i) => ({ windowId: 1, status: 'complete', active: i === 0, ...tab })),
  };
  Date.now = () => t.now;
  let offscreen = false;

  globalThis.chrome = {
    storage: { session: store(t.session), local: store(t.local) },
    idle: { setDetectionInterval: (n) => (t.idleInterval = n), onStateChanged: ev() },
    action: { setBadgeText: (o) => (t.badge = o.text), setBadgeBackgroundColor() {} },
    alarms: {
      create: async (n, o) => (t.alarms[n] = o.when ?? `every ${o.periodInMinutes}m`),
      clear: async (n) => delete t.alarms[n],
      clearAll: async () => Object.keys(t.alarms).forEach((k) => delete t.alarms[k]),
      onAlarm: ev(),
    },
    tabs: {
      query: async (q) => t.tabs.filter((x) => (!q.active || x.active) && (!q.url || x.url === q.url)),
      get: async (id) => {
        const tab = t.tabs.find((x) => x.id === id);
        if (!tab) throw new Error('no tab');
        return tab;
      },
      update: async (id) => {
        t.tabs.forEach((x) => (x.active = x.id === id));
        chrome.tabs.onActivated.fire({ tabId: id });
        return t.tabs.find((x) => x.id === id);
      },
      create: async (o) => {
        t.opened.push(o.url);
        const tab = { id: 900 + t.opened.length, windowId: 1, status: 'complete', url: o.url, title: o.url };
        t.tabs.forEach((x) => (x.active = false));
        t.tabs.push({ ...tab, active: true });
        chrome.tabs.onActivated.fire({ tabId: tab.id });
        return tab;
      },
      onActivated: ev(),
      onUpdated: ev(),
      onRemoved: ev(),
    },
    windows: {
      WINDOW_ID_NONE: -1,
      update: async () => {},
      remove: async () => {},
      getLastFocused: async () => ({ left: 0, top: 0, width: 1200, focused: true }),
      create: async (o) => {
        if (t.offScreen && o.left != null) throw new Error('Invalid value for bounds.');
        t.windows.push(o);
        return { id: 99 };
      },
      onFocusChanged: ev(),
      onRemoved: ev(),
    },
    scripting: {
      executeScript: async (o) => {
        t.touched++;
        const tab = t.tabs.find((x) => x.id === o.target.tabId);
        if (tab?.url?.startsWith('chrome') || tab?.unreadable) throw new Error('Cannot access this page');
        if (tab?.stuck) return new Promise(() => {}); // a page that never answers
        if (o.func?.name === 'readVisiblePage') return [{ result: tab?.page ?? { lines: [], totalWords: 0 } }];
        if (o.args) t.injected.push({ tabId: o.target.tabId, view: o.args[0] });
        else if (o.func) t.hidden++;
      },
    },
    runtime: {
      getURL: (p) => `chrome-extension://test/${p}`,
      getManifest: () => ({ version: 'test' }),
      onMessage: ev(),
      onInstalled: ev(),
      onStartup: ev(),
      getContexts: async () => (offscreen ? [{}] : []),
      sendMessage: async (m) => {
        if (m.target === 'offscreen') t.chimes++;
      },
    },
    permissions: { onAdded: ev() },
    offscreen: { createDocument: async () => (offscreen = true) },
  };

  const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
  Object.assign(t, {
    settle,
    state: () => t.session.state,
    lastCard: () => t.injected.at(-1)?.view,
    send: (msg) =>
      new Promise((resolve, reject) => {
        // An unknown message gets no reply; fail instead of waiting forever.
        if (!chrome.runtime.onMessage.fire(msg, {}, resolve).includes(true)) reject(new Error(`nothing handles "${msg.type}"`));
      }),
    async answer(action, value) {
      const r = await t.send({ type: 'answer', promptId: t.state().prompt.id, action, value });
      await settle();
      return r;
    },
    async visit(id, url, title) {
      let tab = t.tabs.find((x) => x.id === id);
      if (!tab) t.tabs.push((tab = { id, windowId: 1, status: 'complete' }));
      Object.assign(tab, { url, title, status: 'complete' });
      t.tabs.forEach((x) => (x.active = x.id === id));
      chrome.tabs.onActivated.fire({ tabId: id });
      await settle();
    },
    // The page changed without a tab switch, as single-page sites do.
    async update(id, patch) {
      const tab = Object.assign(t.tabs.find((x) => x.id === id), patch);
      chrome.tabs.onUpdated.fire(id, patch, tab);
      await settle();
    },
    async blur(away = true) {
      chrome.windows.onFocusChanged.fire(away ? -1 : 1);
      await settle();
    },
    async idle(state) {
      chrome.idle.onStateChanged.fire(state);
      await settle(60);
    },
    async fire(name) {
      chrome.alarms.onAlarm.fire({ name });
      await settle(60);
    },
    async advanceTo(name) {
      t.now = t.alarms[name];
      await t.fire(name);
    },
  });
  return t;
}
