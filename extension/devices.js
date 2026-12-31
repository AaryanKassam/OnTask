// The phones page: every phone paired with this computer, which ones follow
// OnTask sessions, and pairing a new one.

import { qrSvg } from './qr.js';
import { logo } from './target.js';

const $ = (sel) => document.querySelector(sel);
async function send(msg) {
  try {
    return await chrome.runtime.sendMessage(msg);
  } catch {
    return null; // background restarting; the next refresh tries again
  }
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

function ago(ms) {
  const m = Math.round(ms / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

const WATCHER = {
  watching: 'watching the screen',
  idle: 'ready',
  starting: 'starting',
  'no-permission': 'needs Screen Recording for Google Chrome in System Settings, Privacy & Security',
  'no-model': 'needs the screen model, so run Set Up OnTask.command again',
  off: 'screen watching off',
  error: 'the screen watcher hit an error',
};

let listKey = '';
let pairOpen = false;
let qrFor = '';
let knownIds = null;

function renderComputer(sync) {
  const hub = sync.status === 'connected' ? sync.hub : null;
  const name = sync.computer?.name ?? 'This Mac';
  let text;
  if (hub) text = `${name}, ${WATCHER[hub.watcher.status] ?? 'connected'}`;
  else if (sync.status === 'starting' || sync.status === 'connecting') text = 'Starting the companion';
  else if (sync.status === 'error' || sync.status === 'not-installed') text = sync.detail || 'Companion not set up';
  else text = sync.paired ? 'Companion not running' : 'Companion not set up';
  $('#computer-status').textContent = text;
  $('#setup').hidden = !!hub || sync.status === 'starting' || sync.status === 'connecting';
}

function renderDevices(sync, now) {
  const hub = sync.status === 'connected' ? sync.hub : null;
  const phones = hub?.devices.phones ?? [];
  $('#devices-card').hidden = !hub;
  if (!phones.length && listKey !== 'none') {
    listKey = 'none';
    $('#devices').replaceChildren(el('li', { className: 'muted', textContent: 'No phones yet.' }));
  }

  // A phone that just paired: close the pairing panel.
  const ids = phones.map((p) => p.id);
  if (knownIds && ids.some((id) => !knownIds.includes(id))) pairOpen = false;
  knownIds = ids;

  if (!phones.length) return;
  // Don't rebuild while a name is being edited.
  if (document.activeElement?.classList.contains('name')) return;
  const key = JSON.stringify(phones.map((p) => [p.id, p.name, p.connected, p.active, p.following, Math.round((now - p.lastSeen) / 60_000)]));
  if (key === listKey) return;
  listKey = key;

  $('#devices').replaceChildren(
    ...phones.map((p) => {
      const name = el('input', { className: 'name', value: p.name, ariaLabel: 'Device name', maxLength: 40, spellcheck: false });
      const save = () => {
        const v = name.value.trim();
        if (v && v !== p.name) send({ type: 'rename-phone', phoneId: p.id, name: v });
        else name.value = p.name;
      };
      name.addEventListener('keydown', (e) => e.key === 'Enter' && name.blur());
      name.addEventListener('blur', save);

      const toggle = el('input', { type: 'checkbox', className: 'switch', checked: p.active, ariaLabel: `${p.name} follows OnTask sessions` });
      toggle.addEventListener('change', () => send({ type: 'set-phone-active', phoneId: p.id, active: toggle.checked }));

      const forget = el('button', { className: 'link', type: 'button', textContent: 'Forget', title: `Unpair ${p.name}` });
      forget.onclick = () => {
        if (confirm(`Unpair ${p.name}? To use it again you’d scan the code once more.`)) send({ type: 'forget-phone', phoneId: p.id });
      };

      const status = !p.active ? 'Paired, not following sessions' : p.following ? 'Active in this session' : p.connected ? 'Connected' : `Last seen ${ago(now - p.lastSeen)}`;
      return el('li', {}, [el('div', { className: 'info' }, [name, el('div', { className: 'muted small', textContent: status })]), el('label', { className: 'follow' }, ['Follow', toggle]), forget]);
    }),
  );
}

function renderPair(sync) {
  const hub = sync.status === 'connected' ? sync.hub : null;
  $('#pair-toggle').hidden = !hub;
  $('#pair-toggle').textContent = pairOpen ? 'Done' : 'Pair a phone';
  $('#pair').hidden = !(hub && pairOpen);
  if (!hub || !pairOpen) return;
  if (sync.pairUrl && sync.pairUrl !== qrFor) {
    qrFor = sync.pairUrl;
    $('#qr').replaceChildren(qrSvg(sync.pairUrl, 'QR code for pairing a phone with OnTask'));
  }
  const c = sync.computer;
  $('#manual').textContent = c ? `No camera? Choose Type it in and enter ${c.host || c.addresses?.[0] || 'this Mac’s address'} with code ${sync.code ?? ''}.` : '';
}

async function refresh() {
  const view = await send({ type: 'get-view' });
  if (!view) return;
  $('#stale').hidden = view.version === chrome.runtime.getManifest().version;
  const sync = view.sync ?? { status: 'off' };
  // With nothing paired yet, open straight to pairing.
  if (knownIds === null && sync.status === 'connected' && !(sync.hub?.devices.phones ?? []).length) pairOpen = true;
  renderComputer(sync);
  renderDevices(sync, view.now);
  renderPair(sync);
}

$('#brand').prepend(logo());

$('#reload').addEventListener('click', () => {
  chrome.runtime.reload();
  setTimeout(() => location.reload(), 800);
});

$('#pair-toggle').addEventListener('click', () => {
  pairOpen = !pairOpen;
  refresh();
});

refresh();
setInterval(refresh, 1500);
