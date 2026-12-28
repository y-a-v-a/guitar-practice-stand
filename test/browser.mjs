// Shared browser setup for the Playwright tests: one static server and one Chromium per test file.
import { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../tools/serve.mjs';

export const PHOTO = new URL('./fixtures/score.jpg', import.meta.url).pathname;

// Call once at the top level of a test file. Returns a live object: env.page, env.errors, env.base are filled in as tests run.
export function useBrowser({ dir = 'site' } = {}) {
  const env = { page: null, errors: [], base: '', browser: null, server: null };
  before(async () => {
    env.server = await serve(0, dir);
    env.base = `http://127.0.0.1:${env.server.address().port}`;
    env.browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  });
  after(async () => { await env.browser?.close(); env.server?.closeAllConnections(); env.server?.close(); });

  // open(path, {width, height, seed, init, clock, route}) closes the previous page and opens a new one in a fresh context (fresh storage)
  env.open = async (path = '/?mock', o = {}) => {
    await env.page?.context().close();
    const ctx = await env.browser.newContext({ viewport: { width: o.width || 390, height: o.height || 760 } });
    const page = await ctx.newPage();
    env.page = page;
    env.errors = [];
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => env.errors.push(String(e)));
    await page.route('**/*', (r) => (/^(http:\/\/127\.0\.0\.1|blob:|data:)/.test(r.request().url()) ? r.continue() : r.abort()));
    if (o.route) await page.route(...o.route);
    if (o.clock) await page.clock.install({ time: o.clock });
    if (o.seed) await page.addInitScript((seed) => { window.mockSeed = seed; }, o.seed);
    if (o.init) await page.addInitScript(o.init);
    await page.goto(env.base + path);
    return page;
  };
  return env;
}

/* small page helpers, all take the page first */

export const bar = (page, text) => page.click(`#bar button:has-text("${text}")`);
export const docsOf = (page) => page.evaluate(() => Object.fromEntries([...window.docs].map(([k, v]) => [k, JSON.parse(JSON.stringify(v))])));
// wait until the debounced save has put something into the fake storage that satisfies fn(docsObject)
export const waitDocs = (page, fn, arg) => page.waitForFunction(([src, a]) => (0, eval)(src)(Object.fromEntries(window.docs), a), [String(fn), arg]);
export const noOverflow = async (page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'page scrolls sideways');

// home -> the example piece's practice view of its first suggested task
export async function openExample(page) {
  await page.waitForSelector('.piece');
  await page.locator('.piece', { hasText: 'Romance' }).click();
  await page.waitForSelector('.mid button');
}

// pick a photo, read every line with the mock, and wait until the piece is in storage
export async function readPhoto(page, photo = PHOTO) {
  await page.waitForSelector('#list .piece');
  await page.setInputFiles('#pick', photo);
  await page.waitForSelector('.band');
  await page.click('button.go');
  await page.waitForSelector('.note:has-text("All ")', { timeout: 20000 });
  await page.waitForFunction(() => [...window.docs.values()].some((d) => d.kind === 'piece' && d.lines.every((l) => l.state === 'done' || l.state === 'fail')));
}
