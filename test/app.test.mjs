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

test('the capo is kept with the piece, and the whole piece plays its repeats', async () => {
  await open('/');
  await page.waitForSelector('#noread:not([hidden])');
  const piece = { kind: 'piece', id: 'rep', title: 'Repeat study', composer: '', tempo: 240, tuning: 'std', size: 0, order: 'start', created: 1, lines: [{ state: 'done', key: 0, time: '2/4',
    measures: [{ v: ['A5:2'], bar: '|:' }, { v: ['B5:2'], end: 1, bar: ':|' }, { v: ['C6:2'], end: 2 }, { v: ['D6:2'] }] }] };
  await page.evaluate((p) => localStorage.setItem('stand.docs', JSON.stringify({ 'piece-rep': p })), piece);
  await page.reload();
  await page.click('.piece:has-text("Repeat study")');
  assert.equal(await page.inputValue('#s-capo'), '0');
  await page.selectOption('#s-capo', '2');
  await page.reload(); // stays on the piece
  assert.equal(await page.inputValue('#s-capo'), '2');
  assert.match(await page.evaluate(() => localStorage.getItem('stand.docs')), /"capo":2/);

  await page.click('button:has-text("Play the whole piece")');
  assert.match(await page.innerText('.say'), /Repeats are played twice/);
  assert.match(await page.innerText('#board'), /Capo 2/);
  await page.evaluate(() => { // what the fretboard shows, slice by slice
    window.seen = [];
    new MutationObserver(() => window.seen.push(document.querySelector('#board svg')?.getAttribute('aria-label') || '')).observe(document.querySelector('#board'), { childList: true });
  });
  await page.click('#bar button.play');
  await page.waitForFunction(() => window.seen.some((l) => l.includes('string')) && window.seen.at(-1).endsWith('no notes'), null, { timeout: 15000 });
  const played = (await page.evaluate(() => window.seen)).filter((l) => l.includes('string')).map((l) => l.split('Left hand:')[1].match(/fret (\d+)/)[1]).filter((f, i, a) => f !== a[i - 1]);
  assert.deepEqual(played, ['5', '7', '5', '8', '10']); // A B A C D, frets counted from the capo
  assert.deepEqual(errors, []);
});

test('the home text and the photo picker agree: up to four pages', async () => {
  await open();
  assert.match(await page.innerText('#home'), /up to four pages/);
  await page.waitForSelector('#list .piece');
  await page.setInputFiles('#pick', [PHOTO, PHOTO, PHOTO, PHOTO, PHOTO]);
  await page.waitForFunction(() => document.querySelectorAll('.page').length === 4 && !document.body.textContent.includes('Straightening'), null, { timeout: 30000 });
  assert.equal(await page.locator('button:text-is("Photograph next page")').count(), 0);
  assert.deepEqual(errors, []);
});

test('the back arrow is level with the title next to it', async () => {
  await open();
  await page.locator('.piece', { hasText: 'Romance' }).click();
  await page.waitForSelector('.mid button');
  const [arrow, title] = await page.evaluate(() => ['#back svg', '#where'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return (r.top + r.bottom) / 2; }));
  assert.ok(Math.abs(arrow - title) < 1, `arrow at ${arrow}, title at ${title}`);
});
