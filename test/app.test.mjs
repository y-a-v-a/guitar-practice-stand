import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../tools/serve.mjs';

const PHOTO = new URL('./fixtures/score.jpg', import.meta.url).pathname;
let server, browser, page, errors, PORT;

before(async () => { server = await serve(0); PORT = server.address().port; browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined }); });
after(async () => { await browser?.close(); server?.closeAllConnections(); server?.close(); });
const open = async (path = '/?mock') => {
  await page?.close();
  page = await browser.newPage({ viewport: { width: 390, height: 760 } });
  errors = [];
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.route('**/*', (r) => (/^(http:\/\/127\.0\.0\.1|blob:|data:)/.test(r.request().url()) ? r.continue() : r.abort()));
  await page.goto(`http://127.0.0.1:${PORT}${path}`);
};
const bar = (t) => page.click(`#bar button:has-text("${t}")`);

test('a crooked, shadowed photo is split into its six lines', async () => {
  await open();
  await page.setInputFiles('#pick', PHOTO);
  await page.waitForSelector('.band');
  assert.equal(await page.locator('.band').count(), 6);
});

test('reading stops at a rate limit and continues where it left off', async () => {
  await page.evaluate(() => { window.failAt = 2; });
  await page.click('button.go');
  await page.waitForSelector('button:has-text("Continue reading")');
  await page.evaluate(() => { window.failAt = -1; });
  await page.click('button:has-text("Continue reading")');
  await page.waitForSelector('.note:has-text("All 6 lines read")');
  assert.equal(await page.inputValue('#f-title'), 'Test minuet');
  assert.ok((await page.locator('.flag').allInnerTexts()).some((t) => t.includes('adds up to 2 beats instead of 3')));
  assert.deepEqual(errors, []);
});

test('tapping a note corrects it, and undo puts it back', async () => {
  const first = () => page.evaluate(() => [...window.docs.values()].find((d) => d.kind === 'piece').lines[0].measures[0].v[0]);
  // saving is debounced, so wait until the piece has reached storage
  await page.waitForFunction(() => [...window.docs.values()].some((d) => d.kind === 'piece' && d.lines.every((l) => l.state === 'done')));
  const was = await first();
  await page.locator('.hit').first().click({ force: true });
  await page.click('#edit button[aria-label="One step up"]');
  await page.waitForTimeout(900);
  assert.notEqual(await first(), was);
  await page.click('#edit button:has-text("Undo")');
  await page.waitForTimeout(900);
  assert.equal(await first(), was);
});

test('one section goes from first listen to learned', async () => {
  await open();
  await page.click('.piece');
  await page.click('.mid button');
  await bar('I know how it goes');
  for (let i = 0; i < 19; i++) await page.keyboard.press('PageDown'); // page-turn pedal
  assert.equal(await page.innerText('.steps [aria-current]'), 'Voices');
  await bar('Both are secure');
  for (let i = 0; i < 3; i++) await bar('Clean');
  assert.equal(await page.innerText('.steps [aria-current]'), 'Tempo');
  for (let i = 0; i < 5; i++) await bar('Clean');
  assert.match(await page.innerText('.say'), /^Learned/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.deepEqual(errors, []);
});

test('without a host, the example still works and progress stays in the browser', async () => {
  await open('/');
  await page.waitForSelector('#noread:not([hidden])');
  await page.click('.piece');
  await page.click('.mid button');
  await bar('I know how it goes');
  assert.match(await page.evaluate(() => localStorage.getItem('stand.docs')), /"s":1/);
});
