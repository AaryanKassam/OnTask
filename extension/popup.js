// The toolbar panel. Asks the background for its state once a second while
// open, and rebuilds the body only when the mode changes, so typing in a
// field isn't interrupted.

import { logo, target } from './target.js';

const $ = (sel) => document.querySelector(sel);

// Replies are null if the background didn't answer (e.g. it's restarting).
async function send(msg) {
  try {
    return await chrome.runtime.sendMessage(msg);
  } catch {
    return null;
  }
}

let renderedKey = null;
let editingTask = false;
let unanswered = 0;

function fmt(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function clock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

const drifts = (n) => (n ? `${n} drift${n === 1 ? '' : 's'}` : 'no drifts');

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

// A button that does one thing, and can't be pressed twice while it does it.
function action(text, className, run) {
  const b = el('button', { type: 'button', className, textContent: text });
  b.onclick = async () => {
    b.disabled = true;
    await run();
    b.disabled = false;
    refresh(true);
  };
  return b;
}

function taskForm({ placeholder, button, type }) {
  const input = el('input', { id: 'task-input', placeholder, autocomplete: 'off', maxLength: 200, ariaLabel: 'What are you working on?' });
  const submit = el('button', { className: 'primary', textContent: button });
  const form = el('form', { className: 'row' }, [input, submit]);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const task = input.value.trim();
    if (type === 'set-task' && !task) return input.focus();
    submit.disabled = true;
    editingTask = false;
    await send({ type, task });
    refresh(true);
  });
  return form;
}

function bar({ onMs, offMs, ambiguousMs }) {
  const part = (className, ms) => {
    const i = el('i', { className });
    i.style.flex = String(ms);
    return i;
  };
  return el('div', { className: 'bar' }, [['on', onMs], ['off', offMs], ['unclear', ambiguousMs]].filter(([, ms]) => ms > 0).map(([c, ms]) => part(c, ms)));
}

const question = (text) => el('p', { className: 'question', textContent: text });
const stop = (text, className) => action(text, className, () => send({ type: 'stop' }));

function build(v) {
  const s = v.state;
  const main = $('#main');
  main.replaceChildren();

  if (s.mode === 'off') {
    main.append(
      question('What are you working on?'),
      taskForm({ placeholder: 'Leave empty to let it guess', button: 'Start', type: 'start' }),
    );
    const last = v.lastSummary;
    if (last) {
      const today = v.todayMs >= 60_000 ? el('span', { className: 'muted small', textContent: `${fmt(v.todayMs)} on task today` }) : '';
      main.append(
        el('div', { className: 'last' }, [
          el('div', { className: 'split' }, [el('span', { className: 'muted small', textContent: 'Last session' }), today]),
          el('strong', { textContent: last.task }),
          bar(last),
          el('p', { className: 'muted small', textContent: `${fmt(last.onMs)} on task, ${fmt(last.offMs)} off, ${drifts(last.drifts)}` }),
        ]),
      );
    }
  }

  if (s.mode === 'observing') {
    main.append(
      question('What are you working on?'),
      taskForm({ placeholder: 'CS 246 notes', button: 'Start', type: 'set-task' }),
      el('p', { className: 'muted small note', id: 'countdown' }),
      el('div', { className: 'actions' }, [action('Guess now', 'secondary', () => send({ type: 'guess-now' })), stop('Turn off', 'secondary')]),
    );
  }

  if (s.mode === 'confirming') {
    const no = el('div', { className: 'note', hidden: true }, [taskForm({ placeholder: 'What is it then?', button: 'Start', type: 'set-task' })]);
    main.append(
      question(s.prompt?.resumed ? `Pick up “${s.guess}” again?` : `Working on “${s.guess}”?`),
      el('div', { className: 'row' }, [
        action('Yes', 'primary grow', () => (s.prompt ? send({ type: 'answer', promptId: s.prompt.id, action: 'confirm-yes' }) : send({ type: 'set-task', task: s.guess }))),
        el('button', { type: 'button', className: 'secondary grow', textContent: 'No', onclick: () => {
          no.hidden = false;
          no.querySelector('input').focus();
        } }),
      ]),
      no,
    );
  }

  if (s.mode === 'active') {
    const t = s.timer;
    main.append(
      el('div', { className: 'session' }, [
        el('div', { className: 'dial', id: 'dial' }),
        el('div', {}, [el('div', { className: 'phase', id: 'phase' }), el('div', { className: 'time num', id: 'time' })]),
      ]),
    );
    if (editingTask) {
      main.append(el('div', { className: 'task' }, [taskForm({ placeholder: s.task, button: 'Change', type: 'set-task' })]));
      $('#task-input').value = s.task;
      $('#task-input').select();
    } else {
      const change = el('button', { type: 'button', className: 'link small', textContent: 'Change' });
      change.onclick = () => {
        editingTask = true;
        refresh(true);
      };
      main.append(el('div', { className: 'task split' }, [el('strong', { textContent: s.task }), change]));
    }
    main.append(
      el('p', { className: 'now', id: 'now' }),
      el('div', { id: 'bar' }),
      el('p', { className: 'muted small num', id: 'totals' }),
      el('ul', { className: 'drifts num', id: 'drift-list' }),
      el('div', { className: 'actions' }, [
        ...(t?.phase === 'break' ? [action('Skip break', 'primary', () => send({ type: 'skip-break' }))] : []),
        ...(t?.phase === 'focus' ? [action('Take a break', 'secondary', () => send({ type: 'take-break' }))] : []),
        stop('End session', 'secondary'),
      ]),
    );
  }
}

const VERDICT_TEXT = { on: 'On task', off: 'Off task', ambiguous: 'Not sure', neutral: 'Not counted' };

function update(v) {
  const s = v.state;
  let status = { off: 'Off', observing: 'Watching', confirming: 'Watching' }[s.mode];
  let tone = '';

  if (s.mode === 'observing') {
    const left = Math.max(0, s.observeUntil - v.now);
    $('#countdown').textContent = s.inferringSince ? 'Working it out.' : `Or carry on, and it will guess in ${fmt(left)}.`;
  }

  if (s.mode === 'active') {
    const t = s.timer;
    const onBreak = t?.phase === 'break';
    const c = s.current;
    status = onBreak ? 'On a break' : c ? VERDICT_TEXT[c.verdict] ?? 'Checking' : 'Paused';
    tone = onBreak ? '' : c?.verdict ?? '';

    const open = !t || t.endsAt === null; // Flowtime, or no timer: count up
    const length = open ? 0 : t.endsAt - t.phaseStartedAt;
    const spent = v.now - (t?.phaseStartedAt ?? s.activeSince);
    $('#time').textContent = clock(open ? spent : t.endsAt - v.now);
    $('#phase').textContent = onBreak ? (t.isLong ? 'Long break' : 'Break') : t ? `Focus, block ${t.blocksDone + 1}` : 'Focus';
    // One ring per block up to the long break. A break empties its own ring.
    const rings = t?.longEvery || (open ? 1 : 3);
    const done = t ? (onBreak ? (t.blocksDone - 1) % rings : t.blocksDone % rings) : 0;
    $('#dial').replaceChildren(target({ rings, done: Math.max(0, done), progress: open ? 1 : onBreak ? 1 - spent / length : spent / length, color: onBreak ? 'var(--off)' : 'var(--accent)' }));

    const now = $('#now');
    now.className = `now${!onBreak && c?.verdict === 'off' ? ' off' : ''}`;
    if (onBreak) now.textContent = 'Nothing is counted until it ends.';
    else if (!c) now.textContent = s.idle ? 'You’ve been still, so the clock is paused.' : 'You’re outside Chrome, so the clock is paused.';
    else if (c.verdict === 'neutral') now.textContent = 'A browser page. Not counted either way.';
    else now.textContent = [c.domain, c.reason].filter(Boolean).join(': ');

    const { onMs, offMs, drifts: n } = s.stats;
    $('#bar').replaceChildren(bar(s.stats));
    $('#totals').textContent = `${fmt(onMs)} on task, ${fmt(offMs)} off, ${drifts(n)}`;
    $('#drift-list').replaceChildren(
      ...s.topDrift.filter((d) => d.ms >= 1000).slice(0, 3).map((d) => el('li', {}, [el('span', { textContent: d.domain }), el('span', { textContent: fmt(d.ms) })])),
    );
  }

  $('#status').textContent = status;
  $('#status').className = `status ${tone}`;
  updateCompanion(v);
}

const WATCHER_TEXT = {
  watching: 'Watching the screen',
  idle: 'Ready',
  starting: 'Starting',
  'no-permission': 'Needs Screen Recording permission',
  'no-model': 'Needs the screen model. Run the setup again.',
  off: 'Connected, screen watching off',
  error: 'The screen watcher hit an error',
};

function updateCompanion(v) {
  const sync = v.sync ?? { status: 'off' };
  const hub = sync.status === 'connected' ? sync.hub : null;
  let text;
  if (hub) text = WATCHER_TEXT[hub.watcher.status] ?? 'Connected';
  else if (sync.status === 'starting' || sync.status === 'connecting') text = 'Starting';
  else if (sync.status === 'error') text = sync.detail || 'Wrong pairing code';
  else if (sync.paired && sync.status !== 'not-installed') text = 'Not running';
  else text = 'Not set up';
  $('#companion-status').textContent = text;
  $('#companion-form').hidden = !!hub || sync.status === 'starting' || (sync.paired && !['not-installed', 'error'].includes(sync.status));

  const phones = hub?.devices.phones ?? [];
  const live = phones.filter((p) => p.connected && p.active);
  $('#phones-text').textContent = !hub ? 'Set up' : !phones.length ? 'Pair' : live.length === 1 ? `${live[0].name}, connected` : live.length ? `${live.length} connected` : 'Not connected';
}

async function refresh(force = false) {
  const view = await send({ type: 'get-view' });
  unanswered = view?.state ? 0 : unanswered + 1;
  // The panel is loaded fresh every time, but the background keeps running
  // whatever version Chrome last loaded. If they differ, or it has stopped
  // answering, offer a reload.
  $('#stale').hidden = view?.state ? view.version === chrome.runtime.getManifest().version : unanswered < 3;
  if (!view?.state) return;
  initSettings(view);
  const s = view.state;
  const key = [s.mode, s.task, s.guess, s.prompt?.kind === 'confirm' ? s.prompt.id : '', editingTask, s.timer?.phase].join('|');
  if (force || key !== renderedKey) {
    renderedKey = key;
    build(view);
  }
  update(view);
}

let settingsReady = false;

// Fill in the settings from the first reply that has them.
function initSettings(v) {
  if (settingsReady || !v.settings) return;
  settingsReady = true;
  const st = v.settings;
  const save = (settings) => send({ type: 'save-settings', settings });
  const pick = (sel, value, onPick) => {
    const node = $(sel);
    // A value from an older version that's no longer offered.
    if (![...node.options].some((o) => o.value === String(value))) node.add(new Option(`${value} seconds`, String(value)));
    node.value = String(value);
    node.onchange = () => onPick(node.value);
  };
  const showCustom = () => ($('#custom-times').hidden = $('#timer').value !== 'custom');

  pick('#timer', st.timer, async (timer) => {
    showCustom();
    await save({ timer });
    refresh(true);
  });
  pick('#dwell', st.dwellSeconds, (n) => save({ dwellSeconds: Number(n) }));
  pick('#idle', st.idleMinutes, (n) => save({ idleMinutes: Number(n) }));
  showCustom();

  const minutes = (sel, key, lo, hi) => {
    const input = $(sel);
    input.value = String(st[key]);
    input.onchange = () => {
      const n = Math.min(hi, Math.max(lo, Math.round(Number(input.value) || lo)));
      input.value = String(n);
      save({ [key]: n });
    };
  };
  minutes('#custom-focus', 'customFocusMin', 5, 180);
  minutes('#custom-break', 'customBreakMin', 1, 60);

  $('#sound').checked = st.sound;
  $('#sound').onchange = (e) => save({ sound: e.target.checked });
  $('#test-sound').onclick = () => send({ type: 'test-sound' });
}

$('#brand').prepend(logo());
$('#settings-toggle').onclick = () => {
  const open = $('#settings').hidden;
  $('#settings').hidden = !open;
  $('#home').hidden = open;
  $('#settings-toggle').setAttribute('aria-expanded', String(open));
};
$('#phones').onclick = async () => {
  await send({ type: 'open-devices' });
  window.close();
};
$('#reload').onclick = () => chrome.runtime.reload();
$('#companion-form').onsubmit = async (e) => {
  e.preventDefault();
  await send({ type: 'pair-companion', code: $('#companion-code').value });
  $('#companion-code').value = '';
  setTimeout(() => refresh(true), 400);
};

refresh(true);
setInterval(refresh, 1000);
