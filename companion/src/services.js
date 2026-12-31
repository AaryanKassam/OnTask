// The other things the companion starts so you don't have to: Ollama (the
// local model server) if it isn't running, and the server the phone loads
// the OnTask app from in Expo Go.

import { spawn } from 'node:child_process';
import { existsSync, openSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelStatus } from './vision.js';

const MOBILE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'mobile');
export const APP_PORT = 8081;
const PORTS_TO_TRY = 10;
const EXPO_CLI = ['node_modules', 'expo', 'bin', 'cli'];

export const portInUse = (port) =>
  new Promise((resolve) => {
    const socket = createConnection({ port, host: '127.0.0.1' });
    socket.once('connect', () => (socket.destroy(), resolve(true)));
    socket.once('error', () => resolve(false));
  });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Start `ollama serve` if Ollama isn't answering, and wait for it to come up.
// It's left running afterwards, like the Ollama app would be.
export async function ensureOllama(model, log) {
  let status = await modelStatus(model);
  if (status !== 'no-ollama') return status;
  try {
    const child = spawn('ollama', ['serve'], { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
    log('started Ollama');
  } catch {
    return status;
  }
  for (let i = 0; i < 20 && status === 'no-ollama'; i++) {
    await wait(500);
    status = await modelStatus(model);
  }
  return status;
}

// Whether the Expo server on this port is OnTask's. Every Expo project starts
// on 8081, so something answering there proves nothing.
async function servesOnTask(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/`, { headers: { 'expo-platform': 'ios' }, signal: AbortSignal.timeout(2500) });
    return (await res.json()).extra?.expoClient?.slug === 'ontask';
  } catch {
    return false;
  }
}

// Where the phone app is served: a server that's already running it (say,
// `npx expo start` in a terminal), or else the first free port. Null when
// there's nothing to serve it with.
export async function findAppPort(first = APP_PORT, { serves = servesOnTask, dir = MOBILE_DIR } = {}) {
  const ports = Array.from({ length: PORTS_TO_TRY }, (_, i) => first + i);
  const found = await Promise.all(ports.map(async (port) => ((await portInUse(port)) ? ((await serves(port)) ? 'ontask' : 'taken') : 'free')));
  const running = found.indexOf('ontask');
  if (running >= 0) return { port: ports[running], running: true };
  const free = found.indexOf('free');
  return free >= 0 && existsSync(join(dir, ...EXPO_CLI)) ? { port: ports[free], running: false } : null;
}

// Run the Expo dev server for the phone app. Output goes to the log file.
export function startAppServer({ logFile, log, port }) {
  const out = logFile ? openSync(logFile, 'a') : 'ignore';
  // Not --offline: Expo Go only opens projects served by the account it's
  // signed in to, and an offline server doesn't say whose it is.
  // Its own process group, so stopping it also stops the helpers Expo starts.
  const child = spawn(process.execPath, [join(MOBILE_DIR, ...EXPO_CLI), 'start', '--port', String(port)], {
    cwd: MOBILE_DIR,
    env: { ...process.env, CI: '1' },
    stdio: ['ignore', out, out],
    detached: true,
  });
  child.on('error', (err) => log(`phone app server failed: ${err.message}`));
  log(`serving the phone app on port ${port}`);
  return {
    stop() {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        // already gone
      }
    },
  };
}
