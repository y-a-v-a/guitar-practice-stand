// npm run build: one self-contained dist/index.html that still works, with and without the mock host.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { useBrowser, readPhoto, openExample } from './browser.mjs';
import { SAMPLES } from '../site/samples.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const env = useBrowser({ dir: 'dist' });
let html, log;
before(async () => {
  ({ stdout: log } = await promisify(execFile)(process.execPath, ['tools/build.mjs'], { cwd: root }));
  html = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8');
});

test('the build is one file with everything inlined', () => {
  assert.match(log, /dist\/index\.html \d+ KB/);
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(!html.includes('src="app.js"') && !html.includes('src="vexflow.js"'), 'no script is loaded from a file');
  assert.ok(!/<script[^>]+src=/.test(html), 'no external script at all');
  assert.ok(html.includes('<head>'), 'the dev server injects the mock host after a literal <head>');
  assert.ok(html.includes('VexFlow 5.12.0') && html.includes('data:font/woff2'), 'vexflow is inside, with its fonts');
  assert.ok(html.includes(SAMPLES[0][1]) && !/import\(\s*["']\.\/samples/.test(html), 'the recorded guitar is inside');
  // inlined code must not end its own script element early
  const scripts = html.split(/<script[^>]*>/).length - 1, ends = html.split('</script>').length - 1;
  assert.equal(scripts, ends);
  assert.ok(html.length > 500_000);
});

test('the built page runs the example without a host', async () => {
  const page = await env.open('/');
  await page.waitForSelector('#noread:not([hidden])');
  await openExample(page);
  await page.click('.mid button');
  await page.waitForSelector('#bar');
  await page.click('#bar button:has-text("I know how it goes")');
  assert.equal(await page.innerText('.steps [aria-current]'), 'Find');
  assert.ok((await page.locator('.sheet .vf-stavenote').count()) > 0, 'notation is drawn');
  assert.match(await page.evaluate(() => localStorage.getItem('stand.docs')), /"s":1/);
  assert.deepEqual(env.errors, []);
});

test('the built page plays the recorded guitar', async () => {
  const page = await env.open('/', { init: () => { window.rates = []; const P = AudioBufferSourceNode.prototype, start = P.start; P.start = function (...a) { window.rates.push(this.playbackRate.value); return start.apply(this, a); }; } });
  await openExample(page);
  await page.click('.mid button');
  await page.click('#views button:text-is("Sound")');
  await page.click('.sounds button:text-is("Bright")');
  await page.waitForFunction(() => window.rates.length === 6);
  assert.ok((await page.evaluate(() => window.rates)).every((r) => r !== 1), 'recorded notes are played at a rate of their own');
  assert.doesNotMatch(await page.innerText('.sounds'), /could not be loaded/);
  assert.deepEqual(env.errors, []);
});

test('the built page reads a photo with the mock host', async () => {
  const page = await env.open('/?mock');
  await readPhoto(page);
  assert.equal(await page.inputValue('#f-title'), 'Test minuet');
  assert.ok(await page.evaluate(() => window.calls.length >= 6));
  assert.deepEqual(env.errors, []);
});
