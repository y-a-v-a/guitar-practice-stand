// Tuning notes: the open strings per tuning, and the Tune buttons in the piece and practice views with a real AudioContext.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openStrings, TUNINGS } from '../site/music.js';
import { useBrowser, openExample, noOverflow } from './browser.mjs';

test('open strings, 6 to 1, by name and sounding pitch, for every tuning', () => {
  const names = (t) => openStrings(t).map((s) => `${s.str} · ${s.name}`).join(' ');
  assert.equal(names('std'), '6 · E 5 · A 4 · D 3 · G 2 · B 1 · E');
  assert.equal(names('dropD'), '6 · D 5 · A 4 · D 3 · G 2 · B 1 · E');
  assert.equal(names('gd'), '6 · D 5 · G 4 · D 3 · G 2 · B 1 · E');
  assert.equal(names('lute'), '6 · E 5 · A 4 · D 3 · F♯ 2 · B 1 · E');
  assert.deepEqual(openStrings('std').map((s) => s.midi), [40, 45, 50, 55, 59, 64], 'E2 A2 D3 G3 B3 E4, as they sound');
  assert.deepEqual(openStrings('dropD')[0], { str: 6, midi: 38, name: 'D' });
  assert.equal(names('nonsense'), names('std'));
  for (const t of Object.keys(TUNINGS)) assert.equal(openStrings(t).length, 6);
});

const env = useBrowser();
// every buffer source the page starts, with the time it is stopped at; buffer length tells low (4 s), middle (3.2 s) and high (2.4 s) strings apart
const spy = () => {
  window.srcs = [];
  const P = AudioBufferSourceNode.prototype, start = P.start, stop = P.stop;
  P.start = function (...a) { window.srcs.push({ src: this, len: Math.round(this.buffer.duration * 10) / 10, stopAt: Infinity }); return start.apply(this, a); };
  P.stop = function (t = 0, ...a) { const r = window.srcs.find((x) => x.src === this); if (r) r.stopAt = Math.min(r.stopAt, t); return stop.call(this, t, ...a); };
  window.live = () => window.srcs.filter((x) => x.stopAt > x.src.context.currentTime + 0.2).map((x) => x.len);
};
const pressed = (page) => page.$$eval('.tune button', (bs) => bs.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent));
const labels = (page) => page.$$eval('.tune button', (bs) => bs.map((b) => b.textContent));
const count = (page) => page.evaluate(() => window.srcs.length);
const live = (page) => page.evaluate(() => window.live());

test('the piece view plays one open string at a time, again every 3 s, and stops it', async () => {
  const page = await env.open('/?mock', { clock: Date.now(), init: spy });
  await openExample(page);
  assert.deepEqual(await labels(page), ['6 · E', '5 · A', '4 · D', '3 · G', '2 · B', '1 · E']);
  assert.equal(await page.getAttribute('.tune button:text-is("6 · E")', 'aria-label'), 'String 6, E');
  assert.doesNotMatch(await page.innerText('.tune'), /capo/);

  await page.click('.tune button:text-is("6 · E")');
  assert.deepEqual(await pressed(page), ['6 · E']);
  assert.deepEqual(await live(page), [4]);
  await page.clock.fastForward(3000);
  assert.equal(await count(page), 2, 'plucked again after 3 s');
  assert.deepEqual(await live(page), [4], 'the one before is stopped');

  await page.click('.tune button:text-is("1 · E")');
  assert.deepEqual(await pressed(page), ['1 · E'], 'only one at a time');
  assert.deepEqual(await live(page), [2.4]);
  await page.click('.tune button:text-is("1 · E")');
  assert.deepEqual(await pressed(page), []);
  assert.deepEqual(await live(page), []);
  const n = await count(page);
  await page.clock.fastForward(7000);
  assert.equal(await count(page), n, 'nothing more once it is off');

  // another tuning: the note stops, the names follow; with a capo the line says to tune without it
  await page.click('.tune button:text-is("5 · A")');
  await page.selectOption('#s-tune', 'dropD');
  assert.deepEqual(await pressed(page), []);
  assert.deepEqual(await live(page), []);
  assert.deepEqual(await labels(page), ['6 · D', '5 · A', '4 · D', '3 · G', '2 · B', '1 · E']);
  await page.selectOption('#s-capo', '2');
  assert.match(await page.innerText('.tune'), /without the capo: tune first, then put the capo on at fret 2/);

  // leaving the view stops it
  await page.click('.tune button:text-is("6 · D")');
  assert.deepEqual(await live(page), [4]);
  await page.click('#back');
  await page.waitForSelector('#home:not([hidden])');
  assert.deepEqual(await live(page), []);
  const m = await count(page);
  await page.clock.fastForward(7000);
  assert.equal(await count(page), m);
  assert.deepEqual(env.errors, []);
});

test('in practice, Tune opens the strings; playing stops the note and a string stops playing', async () => {
  const page = await env.open('/?mock', { clock: Date.now(), init: spy });
  await openExample(page);
  await page.click('.mid button');
  await page.waitForSelector('#bar');
  assert.equal(await page.locator('.tune').count(), 0);
  await page.click('#main button:text-is("Tune")');
  assert.equal(await page.getAttribute('#main button:text-is("Tune")', 'aria-pressed'), 'true');
  await page.click('.tune button:text-is("3 · G")');
  assert.deepEqual(await live(page), [3.2]);
  await page.click('#bar .play');
  assert.equal(await page.getAttribute('#bar .play', 'aria-label'), 'Stop');
  assert.deepEqual(await pressed(page), [], 'playing stops the tuning note');
  await page.click('.tune button:text-is("3 · G")');
  assert.equal(await page.getAttribute('#bar .play', 'aria-label'), 'Play', 'a tuning note stops the playing');
  assert.deepEqual(await pressed(page), ['3 · G']);
  await page.click('#main button:text-is("Tune")');
  assert.equal(await page.locator('.tune').count(), 0);
  assert.deepEqual(await live(page), [], 'closing the panel stops the note');
  await page.click('#main button:text-is("Tune")');
  await page.click('.tune button:text-is("2 · B")');
  await page.click('#back');
  await page.waitForSelector('.rosbox');
  assert.deepEqual(await live(page), []);
  assert.deepEqual(await pressed(page), []);
  assert.deepEqual(env.errors, []);
});

test('the tuning buttons fit at 320 px', async () => {
  const page = await env.open('/?mock', { width: 320 });
  await openExample(page);
  await page.locator('.tune').scrollIntoViewIfNeeded();
  await noOverflow(page);
  await page.click('.mid button');
  await page.waitForSelector('#bar');
  await page.click('#main button:text-is("Tune")');
  await page.waitForSelector('.tune');
  await noOverflow(page);
  assert.deepEqual(env.errors, []);
});

test('a change from another device redraws the view but leaves the tuning note sounding and its button pressed', async () => {
  const TWO = { kind: 'piece', id: 'two', title: 'Two devices', composer: '', tempo: 80, tuning: 'std', size: 1, order: 'start', created: 9, lines: [{ state: 'done', key: 0, time: '4/4', measures: [{ v: ['C5:4 D5:4 E5:4 F5:4'] }, { v: ['G5:4 A5:4 B5:4 C6:4'] }] }] };
  const page = await env.open('/?mock#piece-two', { clock: Date.now(), init: spy, seed: [['piece-two', TWO]] });
  await page.waitForSelector('.tune');
  await page.click('.tune button:text-is("6 · E")');
  await page.evaluate((d) => window.remote.set('piece-two', d), { ...TWO, title: 'Changed elsewhere', rev: Date.now() + 1e6 });
  await page.waitForSelector('h1:text-is("Changed elsewhere")');
  assert.deepEqual(await pressed(page), ['6 · E']);
  assert.deepEqual(await live(page), [4]);
  await page.click('.tune button:text-is("6 · E")'); // and it still stops
  assert.deepEqual(await live(page), []);

  await page.click('.mid button');
  await page.waitForSelector('#bar');
  await page.click('#main button:text-is("Tune")');
  await page.click('.tune button:text-is("3 · G")');
  await page.evaluate((d) => window.remote.set('piece-two', d), { ...TWO, title: 'Changed again', rev: Date.now() + 2e6 });
  await page.waitForFunction(() => document.querySelector('#where').textContent === 'Changed again');
  await page.waitForTimeout(100);
  assert.equal(await page.getAttribute('#main button:text-is("Tune")', 'aria-pressed'), 'true');
  assert.deepEqual(await pressed(page), ['3 · G']);
  assert.deepEqual(await live(page), [3.2]);
  // another section is another view: the note stops and the panel closes
  await page.click('button[aria-label="Next section"]');
  assert.deepEqual(await live(page), []);
  assert.equal(await page.locator('.tune').count(), 0);
  assert.deepEqual(env.errors, []);
});
