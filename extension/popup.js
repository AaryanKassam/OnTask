// Toolbar panel: live status, task, stats, and settings. Polls the background
// once a second while open; rebuilds the body only when the mode changes so
// typing in a field isn't interrupted.

const $ = (sel) => document.querySelector(sel);
// Replies are null if the background didn't answer (e.g. it's restarting).
async function send(msg) {
  try {
    return await chrome.runtime.sendMessage(msg);
  } catch {
    return null;
  }
}

// The popup is loaded fresh from disk every time, but the background keeps
// running whatever version Chrome last loaded. If they disagree, offer a reload.
function checkVersion(v) {
  $('#stale').hidden = !v || v.version === chrome.runtime.getManifest().version;
}

async function openDevices() {
  const url = chrome.runtime.getURL('devices.html');
  const [tab] = await chrome.tabs.query({ url });
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
  window.close();
}

let renderedKey = null;
let view = null;
let editingTask = false;

function fmt(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 10) return `${m}m ${s % 60}s`;
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

function taskForm({ label, placeholder, button, type }) {
  const input = el('input', { id: 'task-input', placeholder, autocomplete: 'off' });
  const form = el('form', { className: 'field' }, [
    el('span', { textContent: label }),
    el('div', { className: 'row' }, [input, el('button', { className: 'primary', textContent: button })]),
  ]);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const task = input.value.trim();
    if (type === 'set-task' && !task) return;
    editingTask = false;
    await send({ type, task });
    refresh(true);
  });
  return form;
}

function summaryBlock(sum) {
  if (!sum) return el('div');
  const total = sum.onMs + sum.offMs + sum.ambiguousMs;
  const pct = total ? Math.round((sum.onMs / total) * 100) : 0;
  const where = sum.driftDomains.length
    ? `Drift went to ${sum.driftDomains.slice(0, 3).map((d) => `${d.domain} (${fmt(d.ms)})`).join(', ')}.`
    : 'No drift.';
  return el('div', { className: 'summary' }, [
    el('h3', { textContent: 'Last session' }),
    el('div', { textContent: `“${sum.task}”: ${fmt(sum.endedAt - sum.startedAt)} total, ${pct}% on task, ${sum.drifts} drift${sum.drifts === 1 ? '' : 's'}.` }),
    el('div', { className: 'muted small', textContent: where }),
  ]);
}

function build(v) {
  const s = v.state;
  const main = $('#main');
  main.replaceChildren();

  if (s.mode === 'off') {
    main.append(
      el('p', { className: 'lead', textContent: 'Not running' }),
      el('p', { className: 'muted', textContent: 'Leave the box empty and I’ll work out what you’re doing from your tabs.' }),
      taskForm({ label: 'What are you working on?', placeholder: 'Optional', button: 'Start', type: 'start' }),
      summaryBlock(v.lastSummary),
    );
  }

  if (s.mode === 'observing') {
    const guessNow = el('button', { className: 'secondary', textContent: 'Guess now' });
    guessNow.onclick = async () => {
      guessNow.disabled = true;
      guessNow.textContent = 'Guessing…';
      await send({ type: 'guess-now' });
      refresh(true);
    };
    main.append(
      taskForm({ label: 'What are you working on?', placeholder: 'e.g. CS 246 notes', button: 'Start', type: 'set-task' }),
      el('p', { className: 'muted', id: 'countdown' }),
      el('div', { className: 'actions' }, [guessNow, stopButton('Turn off')]),
    );
  }

  if (s.mode === 'confirming') {
    const yes = el('button', { className: 'primary', textContent: 'Yes, stay on task' });
    yes.onclick = async () => {
      await send({ type: 'answer', promptId: s.prompt?.id, action: 'confirm-yes' });
      refresh(true);
    };
    main.append(
      el('p', { className: 'lead', textContent: `Are you working on “${s.guess}”?` }),
      el('p', { className: 'muted', textContent: v.sync?.status === 'connected' ? 'Guessed by the model on this Mac from your screen and recent tabs.' : 'Guessed from the words in your recent tab titles.' }),
      el('div', { className: 'actions' }, [yes]),
      taskForm({ label: 'No, I’m working on', placeholder: 'e.g. CS 246 assignment', button: 'Set', type: 'set-task' }),
    );
  }

  if (s.mode === 'active') {
    const change = el('button', { className: 'link', textContent: 'Change' });
    change.onclick = () => {
      editingTask = true;
      refresh(true);
    };
    main.append(
      el('div', { className: 'task' }, [
        el('span', { className: 'label', textContent: 'Working on' }),
        el('div', { className: 'task-line' }, [el('strong', { textContent: s.task }), change]),
      ]),
      el('p', { className: 'timer-line', id: 'timer-line', hidden: true }),
      el('p', { className: 'timer-line', id: 'linked-line', hidden: true }),
    );
    if (s.timer?.flow && s.timer.phase === 'focus') {
      const take = el('button', { className: 'primary full', textContent: 'Take a break' });
      take.onclick = async () => {
        await send({ type: 'take-break' });
        refresh(true);
      };
      main.append(el('div', { className: 'actions' }, [take]));
    }
    if (s.timer?.phase === 'break') {
      main.append(
        el('span', { className: 'label', textContent: 'On your break' }),
        el('div', { className: 'sites' }, [['TikTok', 'tiktok'], ['YouTube', 'youtube'], ['Instagram', 'instagram'], ['X', 'x']].map(([label, site]) => {
          const b = el('button', { className: 'secondary', textContent: label });
          b.onclick = () => send({ type: 'open-break-site', site });
          return b;
        })),
      );
    }
    if (editingTask) {
      main.append(taskForm({ label: 'New task', placeholder: s.task, button: 'Set', type: 'set-task' }));
      $('#task-input')?.focus();
    }
    main.append(
      el('div', { className: 'now', id: 'now' }),
      el('div', { className: 'stats' }, [
        el('div', { className: 'stat' }, [el('b', { id: 'on-time' }), el('span', { textContent: 'On task' })]),
        el('div', { className: 'stat' }, [el('b', { id: 'off-time' }), el('span', { textContent: 'Off task' })]),
        el('div', { className: 'stat' }, [el('b', { id: 'drifts' }), el('span', { textContent: 'Drifts' })]),
      ]),
      el('span', { className: 'label', textContent: 'Where the drift went' }),
      el('ul', { className: 'list', id: 'drift-list' }),
      stopButton('End session', 'full'),
    );
  }
}

function stopButton(text, extra = '') {
  const b = el('button', { className: `secondary ${extra}`, textContent: text });
  b.onclick = async () => {
    await send({ type: 'stop' });
    refresh(true);
  };
  return b;
}

const VERDICT_TEXT = { on: 'On task', off: 'Off task', ambiguous: 'Unclear', neutral: 'Browser page' };

function update(v) {
  const s = v.state;
  const status = $('#status');
  let pill = { off: 'Off', observing: 'Watching', confirming: 'Waiting for you' }[s.mode];
  let cls = '';
  if (s.mode === 'active') {
    const verdict = s.current?.verdict;
    pill = s.timer?.phase === 'break' ? 'On a break' : s.current ? VERDICT_TEXT[verdict] ?? 'Checking…' : 'Away';
    cls = s.timer?.phase === 'break' ? '' : verdict ?? '';
    const line = $('#timer-line');
    line.hidden = !s.timer;
    if (s.timer) {
      const open = s.timer.endsAt === null; // Flowtime focus
      const t = fmt(open ? v.now - s.timer.phaseStartedAt : Math.max(0, s.timer.endsAt - v.now));
      line.textContent = s.timer.phase === 'break'
        ? `${s.timer.isLong ? 'Long break' : 'Break'} · ${t} left`
        : `Focus block ${s.timer.blocksDone + 1} · ${open ? `${t} so far` : `${t} left`}`;
    }
    const hub = v.sync?.status === 'connected' ? v.sync.hub : null;
    const linked = $('#linked-line');
    const parts = [];
    if (hub?.devices.phone) parts.push(hub.phone.away ? 'Phone: picked up' : `Phone: ${hub.phone.checks} check${hub.phone.checks === 1 ? '' : 's'}`);
    if (hub?.screen && hub.watcher.status === 'watching') parts.push(`Screen: ${hub.screen.activity}`);
    linked.hidden = !parts.length;
    linked.textContent = parts.join(' · ');
  }
  updateCompanion(v);
  status.textContent = pill;
  status.className = `pill ${cls}`;

  if (s.mode === 'observing') {
    const left = Math.max(0, s.observeUntil - v.now);
    $('#countdown').textContent = s.inferringSince ? 'Working out what you’re doing…' : `No answer? I’ll guess in ${fmt(left)} and check with you.`;
  }

  if (s.mode === 'active') {
    const c = s.current;
    const now = $('#now');
    if (!c) now.replaceChildren(el('div', { className: 'why', textContent: 'Chrome isn’t in front, or you’ve been idle. The clock is paused.' }));
    else if (c.neutral) now.replaceChildren(el('div', { className: 'why', textContent: 'On a browser page. Not counted either way.' }));
    else {
      let why = c.reason || 'Checking…';
      if (s.driftStart && (c.verdict === 'off' || c.verdict === 'ambiguous')) why += ` · drifting for ${fmt(v.now - s.driftStart)}`;
      now.replaceChildren(el('div', { className: 'where', textContent: c.domain }), el('div', { className: 'why', textContent: why }));
    }
    $('#on-time').textContent = fmt(s.stats.onMs);
    $('#off-time').textContent = fmt(s.stats.offMs + s.stats.ambiguousMs);
    $('#drifts').textContent = String(s.stats.drifts);
    const list = $('#drift-list');
    list.replaceChildren(
      ...(s.topDrift.length
        ? s.topDrift.map((d) => el('li', {}, [el('span', { textContent: d.domain }), el('span', { textContent: fmt(d.ms) })]))
        : [el('li', { className: 'muted', textContent: 'Nowhere yet' })]),
    );
  }
}

async function refresh(force = false) {
  view = await send({ type: 'get-view' });
  checkVersion(view);
  initSettings(view);
  if (!view?.state) return;
  const s = view.state;
  const key = [s.mode, s.task, s.guess, s.prompt?.id, editingTask, s.timer?.kind, s.timer?.phase].join('|');
  if (force || key !== renderedKey) {
    renderedKey = key;
    build(view);
  }
  update(view);
}

const WATCHER_TEXT = {
  watching: 'watching the screen',
  idle: 'ready to watch the screen',
  'no-permission': 'screen watching needs permission',
  'no-model': 'screen watching needs the model',
  off: 'screen watching off',
  error: 'screen watcher error',
};

function ago(ms) {
  const m = Math.round(ms / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

let devicesKey = '';

function updateCompanion(v) {
  const sync = v.sync ?? { status: 'off' };
  const hub = sync.status === 'connected' ? sync.hub : null;
  const where = sync.computer?.name ? ` on ${sync.computer.name}` : '';
  let text;
  if (hub) {
    text = `Running${where} · ${WATCHER_TEXT[hub.watcher.status] ?? hub.watcher.status}`;
    if (['no-permission', 'no-model', 'error'].includes(hub.watcher.status) && hub.watcher.detail) text += `: ${hub.watcher.detail}`;
  } else if (sync.status === 'not-installed') text = 'Not set up yet.';
  else if (sync.status === 'error') text = sync.detail || 'Wrong pairing code';
  else if (sync.status === 'starting') text = 'Starting…';
  else if (sync.paired) text = 'Not connected. Is the companion running?';
  else text = 'Not set up yet.';
  $('#companion-status').textContent = text;
  $('#companion-setup').hidden = !!hub || (sync.paired && sync.status !== 'not-installed' && sync.status !== 'error');

  // Paired devices, by name, rebuilt only when something about them changes.
  const phones = hub?.devices.phones ?? [];
  const key = JSON.stringify([!!hub, phones.map((p) => [p.name, p.connected, p.active])]);
  if (key === devicesKey) return;
  devicesKey = key;
  $('#device-list').replaceChildren(
    ...phones.map((p) =>
      el('li', {}, [
        el('span', {}, [el('span', { className: `dot${p.connected ? ' live' : ''}` }), el('span', { className: 'device-name', textContent: p.name })]),
        el('span', { className: 'muted small', textContent: !p.active ? 'Off' : p.connected ? 'Connected' : 'Not connected' }),
      ]),
    ),
  );
  $('#device-empty').textContent = !hub ? 'Set up the companion to pair your phone.' : phones.length ? '' : 'None yet. Click Manage to pair your phone.';
  $('#manage-devices').textContent = hub && !phones.length ? 'Pair a phone' : 'Manage';
}

let settingsReady = false;

// Fill in the settings from the first reply that has them.
function initSettings(v) {
  if (settingsReady || !v?.settings) return;
  settingsReady = true;
  const st = { dwellSeconds: 120, timer: 'pomodoro', idleMinutes: 5, sound: true, customFocusMin: 30, customBreakMin: 5, ...v.settings };
  $('#dwell').value = String(st.dwellSeconds);
  $('#dwell').onchange = (e) => send({ type: 'save-settings', settings: { dwellSeconds: Number(e.target.value) } });
  $('#timer').value = st.timer;
  $('#idle').value = String(st.idleMinutes);
  $('#sound').checked = st.sound;
  const showCustom = () => ($('#custom-times').hidden = $('#timer').value !== 'custom');
  $('#custom-focus').value = String(st.customFocusMin);
  $('#custom-break').value = String(st.customBreakMin);
  showCustom();
  $('#timer').onchange = (e) => {
    showCustom();
    send({ type: 'save-settings', settings: { timer: e.target.value } });
  };
  const minutes = (input, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(input.value) || lo)));
  $('#custom-focus').onchange = (e) => send({ type: 'save-settings', settings: { customFocusMin: minutes(e.target, 5, 180) } });
  $('#custom-break').onchange = (e) => send({ type: 'save-settings', settings: { customBreakMin: minutes(e.target, 1, 60) } });
  $('#idle').onchange = (e) => send({ type: 'save-settings', settings: { idleMinutes: Number(e.target.value) } });
  $('#sound').onchange = (e) => send({ type: 'save-settings', settings: { sound: e.target.checked } });
  $('#test-sound').onclick = () => send({ type: 'test-sound' });
  $('#manage-devices').addEventListener('click', openDevices);
  $('#reload').addEventListener('click', () => chrome.runtime.reload());
  $('#companion-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await send({ type: 'pair-companion', code: $('#companion-code').value });
    $('#companion-code').value = '';
    setTimeout(() => refresh(true), 400);
  });
}

refresh(true);
setInterval(refresh, 1000);
