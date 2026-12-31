// Opens the packed store version in a real Chromium, with every website
// replaced by a made-up page.

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

export const STORE = resolve(import.meta.dirname, '../../../dist/store');

const PAGES = {
  'https://work.test/lab': ['Buffer solutions lab', 'Purpose: to prepare a buffer and measure its pH.'],
  'https://other.test/shoes': ['Running shoes on sale', 'Free delivery.'],
  'https://www.youtube.com/watch': ['Top 10 goals of the season - YouTube', 'Highlights.'],
};

export async function openStore() {
  if (!existsSync(STORE)) throw new Error('Run "npm run pack" first');
  const context = await chromium.launchPersistentContext('', { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${STORE}`, `--load-extension=${STORE}`] });
  await context.route(/^https?:/, (route) => {
    const url = route.request().url();
    if (url.endsWith('/never.png')) return; // a picture that never arrives
    const [title, text] = PAGES[url] ?? ['A page', ''];
    const slow = url.includes('youtube') ? '<img src="/never.png">' : '';
    route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>${title}</title><p>${text}</p>${slow}` });
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const id = new URL(worker.url()).host;
  const errors = [];
  const watch = (page) => page.on('pageerror', (err) => errors.push(`${page.url()}: ${err.message}`));
  context.pages().forEach(watch);
  context.on('page', watch);
  return {
    context,
    id,
    errors,
    state: () => context.serviceWorkers()[0].evaluate(async () => (await chrome.storage.session.get('state')).state),
    // The panel in a tab: Playwright can't reach the real one.
    async panel() {
      const page = await context.newPage();
      await page.setViewportSize({ width: 340, height: 600 });
      await page.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'commit' });
      return page;
    },
  };
}
