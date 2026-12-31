// macOS helpers, all built into the OS: which app is in front, a screenshot,
// shrinking it, and a notification with sound.

import { execFile } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);

// Browsers the extension runs in.
export const BROWSERS = ['Google Chrome', 'Google Chrome Canary', 'Chromium', 'Brave Browser', 'Microsoft Edge', 'Arc'];

const FRONT_SCRIPT = `
tell application "System Events"
  set p to first application process whose frontmost is true
  set appName to name of p
  set winTitle to ""
  try
    set winTitle to name of front window of p
  end try
end tell
return appName & linefeed & winTitle`;

export async function frontmost() {
  const { stdout } = await run('osascript', ['-e', FRONT_SCRIPT], { timeout: 5000 });
  const [app = '', ...rest] = stdout.replace(/\n$/, '').split('\n');
  return { app: app.trim(), title: rest.join(' ').trim() };
}

export class PermissionError extends Error {}

// Screenshot of the main display, shrunk to keep the model fast. The file is
// deleted as soon as it's been read; only the base64 string is returned.
export async function screenshot(maxSize = 1280) {
  const base = join(tmpdir(), `ontask-${process.pid}-${Date.now()}`);
  const png = `${base}.png`;
  const jpg = `${base}.jpg`;
  try {
    try {
      await run('screencapture', ['-x', '-m', '-t', 'png', png], { timeout: 10000 });
    } catch (err) {
      throw new PermissionError(`screencapture failed: ${err.stderr || err.message}`);
    }
    await run('sips', ['-Z', String(maxSize), '-s', 'format', 'jpeg', '-s', 'formatOptions', '70', png, '--out', jpg], { timeout: 10000 });
    return (await readFile(jpg)).toString('base64');
  } catch (err) {
    if (err instanceof PermissionError) throw err;
    if (err.code === 'ENOENT') throw new PermissionError('No screenshot was produced. Screen Recording permission is probably off.');
    throw err;
  } finally {
    await rm(png, { force: true });
    await rm(jpg, { force: true });
  }
}

const NATIVE = join(dirname(fileURLToPath(import.meta.url)), '..', 'native');
const OCR_SCRIPT = join(NATIVE, 'ocr.js');
const WINDOW_SCRIPT = join(NATIVE, 'front-window.js');

// Text in an image, line by line, read with Apple's Vision framework on this Mac.
async function readText(png) {
  const { stdout } = await run('osascript', ['-l', 'JavaScript', OCR_SCRIPT, png], { timeout: 20000, maxBuffer: 8 * 1024 * 1024 });
  const out = JSON.parse(stdout);
  if (out.error) throw new Error(out.error);
  return out.lines.map((l) => l.text);
}

// The text on screen right now. The screenshot is deleted straight away.
export async function readScreenText() {
  const png = join(tmpdir(), `ontask-read-${process.pid}-${Date.now()}.png`);
  try {
    try {
      await run('screencapture', ['-x', '-m', '-t', 'png', png], { timeout: 10000 });
    } catch (err) {
      throw new PermissionError(`screencapture failed: ${err.stderr || err.message}`);
    }
    return await readText(png);
  } finally {
    await rm(png, { force: true });
  }
}

const BROWSER_TOP_MAX = 200; // points: more than this isn't a toolbar

// How much of the top of a browser window is tabs and toolbar, in points. In
// full screen Chrome keeps those in a window of their own, so it's nothing.
export function toolbarHeight(windowHeight, pageHeight) {
  if (!pageHeight) return 0;
  const top = Math.round(windowHeight - pageHeight);
  return top > 0 && top <= BROWSER_TOP_MAX ? top : 0;
}

// The window in front and nothing else: its app, title, picture and text. Not
// what's behind it, and not OnTask's own popup. `pageHeight` is the height of
// the page when it's a browser, so the titles of other tabs are left out too.
export async function lookAtFront({ pageHeight = 0, maxSize = 1280 } = {}) {
  const { stdout } = await run('osascript', ['-l', 'JavaScript', WINDOW_SCRIPT], { timeout: 5000 });
  const { app, window: win } = JSON.parse(stdout);
  if (!win) return { app, title: '', image: null, lines: [] };
  const base = join(tmpdir(), `ontask-front-${process.pid}-${Date.now()}`);
  const png = `${base}.png`;
  const jpg = `${base}.jpg`;
  try {
    try {
      await run('screencapture', ['-x', '-o', '-t', 'png', '-l', String(win.id), png], { timeout: 10000 });
    } catch (err) {
      throw new PermissionError(`screencapture failed: ${err.stderr || err.message}`);
    }
    const top = BROWSERS.includes(app) ? toolbarHeight(win.height, pageHeight) : 0;
    if (top) {
      const { stdout: size } = await run('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', png]);
      const [width, height] = [/pixelWidth: (\d+)/, /pixelHeight: (\d+)/].map((re) => Number(re.exec(size)?.[1]));
      const cut = Math.round((top / win.height) * height);
      // sips leaves the picture whole if either offset is 0, hence the 1.
      await run('sips', ['-c', String(height - cut), String(width - 1), '--cropOffset', String(cut), '1', png], { timeout: 10000 });
    }
    const [lines] = await Promise.all([
      readText(png).catch(() => []), // the picture alone will do
      run('sips', ['-Z', String(maxSize), '-s', 'format', 'jpeg', '-s', 'formatOptions', '70', png, '--out', jpg], { timeout: 10000 }),
    ]);
    return { app, title: win.title, image: (await readFile(jpg)).toString('base64'), lines };
  } finally {
    await rm(png, { force: true });
    await rm(jpg, { force: true });
  }
}

const quote = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

export async function notify(title, body, sound = true) {
  const script = `display notification ${quote(body)} with title ${quote(title)}${sound ? ' sound name "Glass"' : ''}`;
  await run('osascript', ['-e', script], { timeout: 5000 }).catch(() => {});
}
