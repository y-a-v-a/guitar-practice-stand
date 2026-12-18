import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { serve } from '../tools/serve.mjs';
import { fromMusicXML } from '../site/musicxml.js';

const fixture = (f) => new URL(`./fixtures/${f}`, import.meta.url).pathname;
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

test('a MusicXML file becomes a piece that can be practiced', async () => {
  await open();
  await page.setInputFiles('#xmlin', fixture('dance-two-parts.musicxml'));
  await page.waitForSelector('h1:has-text("Little dance")');
  assert.match(await page.innerText('.note'), /tied notes/);
  await page.waitForFunction(() => [...window.docs.values()].some((d) => d.kind === 'piece' && d.title === 'Little dance'));
  const saved = await page.evaluate(() => [...window.docs.values()].find((d) => d.title === 'Little dance'));
  assert.equal(saved.lines[1].measures[1].v[1], 'A3:2_ A3:8 s:8');
  await page.click('.mid button');
  await bar('I know how it goes');
  assert.equal(await page.innerText('.steps [aria-current]'), 'Find');
  assert.equal(await page.locator('#main button:text-is("Photo")').count(), 0);
  assert.deepEqual(errors, []);
});

test('export downloads the piece, and copying falls back to text', async () => {
  await page.click('#back');
  await page.waitForSelector('button:has-text("Download MusicXML")');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Download MusicXML")')]);
  assert.equal(dl.suggestedFilename(), 'Little dance.musicxml');
  const text = await readFile(await dl.path(), 'utf8');
  const want = fromMusicXML(await readFile(fixture('dance-two-parts.musicxml'), 'utf8'));
  assert.deepEqual(fromMusicXML(text).lines.map((l) => l.measures.map((m) => m.v)), want.lines.map((l) => l.measures.map((m) => m.v)));
  assert.equal(await page.evaluate((t) => !new DOMParser().parseFromString(t, 'application/xml').querySelector('parsererror'), text), true);

  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('not allowed')) } }); });
  await page.click('button:has-text("Copy MusicXML")');
  assert.equal(await page.inputValue('#xmlout'), text);
  assert.deepEqual(errors, []);
});

test('without a host, a compressed .mxl imports and stays in the browser', async () => {
  await open('/');
  await page.waitForSelector('#noread:not([hidden])');
  await page.setInputFiles('#xmlin', fixture('study-tab.mxl'));
  await page.waitForSelector('h1:has-text("Little study in G")');
  assert.match(await page.evaluate(() => localStorage.getItem('stand.docs')), /Little study in G/);
  await page.click('button:has-text("Check or correct notes")');
  await page.waitForSelector('h1:has-text("Check the notes")');
  await page.waitForSelector('.sheet svg');
  assert.equal(await page.locator('.strip').count(), 0);
  await page.reload(); // the piece is still there after a reload
  await page.waitForSelector('h1:has-text("Check the notes")');
  await page.waitForSelector('.sheet svg');
  assert.deepEqual(errors, []);
});

test('a file that is not MusicXML says so', async () => {
  await open('/');
  await page.setInputFiles('#xmlin', fixture('score.jpg'));
  await page.waitForSelector('#xmlmsg:not([hidden])');
  assert.match(await page.innerText('#xmlmsg'), /not a MusicXML score/);
  assert.deepEqual(errors, []);
});

test('a damaged .mxl or a file over the size limit says what is wrong', async () => {
  await open('/');
  await page.setInputFiles('#xmlin', { name: 'study.mxl', mimeType: 'application/vnd.recordare.musicxml', buffer: Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(200, 7)]) });
  await page.waitForSelector('#xmlmsg:not([hidden])');
  assert.equal(await page.innerText('#xmlmsg'), 'The .mxl file is damaged.');
  await page.setInputFiles('#xmlin', { name: 'big.musicxml', mimeType: 'application/xml', buffer: Buffer.alloc(8.5e6, 0x20) });
  await page.waitForFunction(() => /too large/.test(document.querySelector('#xmlmsg').textContent));
  assert.match(await page.innerText('#xmlmsg'), /^That file is too large to import/);
  assert.deepEqual(errors, []);
});
