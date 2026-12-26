// The four sounds. What comes out is rendered offline through the app's own audio graph and measured: in tune, equally loud,
// and fading like nylon strings (overtones first), not like a harpsichord. Then the picker in the practice view.
import test from 'node:test';
import assert from 'node:assert/strict';
import { useBrowser, openExample, noOverflow } from './browser.mjs';
import { SAMPLES } from '../site/samples.js';

const env = useBrowser();
const NAMES = ['concert', 'warm', 'bright', 'synth'];

test('the recordings are within three semitones of every note on the neck', () => {
  assert.ok(SAMPLES.every(([midi, b64], i) => (!i || midi > SAMPLES[i - 1][0]) && /^[\w+/]+=*$/.test(b64)));
  for (let m = 38; m <= 83; m++) assert.ok(SAMPLES.some(([midi]) => Math.abs(midi - m) < 3.2), `midi ${m}`);
});

// window.render(sound, [[midi, secs, level], ...]) -> what those notes, struck together, sound like, 44100 Hz
const measure = async () => {
  const sr = 44100;
  window.render = async (sound, notes, { exact, load = true } = {}) => {
    let oc;
    window.AudioContext = function () { oc = new OfflineAudioContext(1, sr * 1.2, sr); oc.resume = async () => {}; return oc; };
    const A = await import('/audio.js?' + Math.random());
    if (load && !(await A.load())) throw Error('no recordings');
    A.setSound(sound);
    for (const [m, secs = 1.2, level = 0.6] of notes) A.pluck(m, 0, secs, level, 0.09, exact);
    return (await oc.startRendering()).getChannelData(0);
  };
  // phase of one frequency in y from t on, over `len` seconds (Hann window)
  const at = (y, f, t, len) => {
    let re = 0, im = 0;
    const n = Math.round(len * sr), o = Math.round(t * sr);
    for (let i = 0; i < n; i++) { const w = (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)) * y[o + i], a = (2 * Math.PI * f * (o + i)) / sr; re += w * Math.cos(a); im -= w * Math.sin(a); }
    return Math.atan2(im, re);
  };
  const hz = (m) => 440 * 2 ** ((m - 69) / 12);
  // cents off, from how the phase of the first partials moves in a tenth of a second. The median of a few, since the
  // partials of a real string are not exactly in line and the wood pulls at the lowest one.
  window.cents = (y, m) => Array.from({ length: m < 59 ? 5 : 3 }, (_, i) => {
    const f = (i + 1) * hz(m), turn = (at(y, f, 0.3, 0.3) - at(y, f, 0.2, 0.3)) / (2 * Math.PI);
    return 1200 * Math.log2(1 + (turn - Math.round(turn)) / (0.1 * f));
  }).sort((p, q) => p - q)[m < 59 ? 2 : 1];
  // dB between lo and hi Hz in the tenth of a second from t on
  window.band = (y, lo, hi, t) => {
    const n = 0.1 * sr, o = Math.round(t * sr), x = Array.from({ length: n }, (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)) * y[o + i]);
    let p = 0;
    for (let f = lo; f < hi; f += 15) { // Goertzel
      const c = 2 * Math.cos((2 * Math.PI * f) / sr);
      let u = 0, v = 0;
      for (let i = 0; i < n; i++) { const w = x[i] + c * u - v; v = u; u = w; }
      p += u * u + v * v - c * u * v;
    }
    return 10 * Math.log10(p / n ** 2 + 1e-14);
  };
  // loudness, half of it through a phone's speaker: rms (dB) of the first 0.4 s above 200 Hz and above 450 Hz
  window.loud = (y) => [200, 450].map((f) => { const c = Math.exp((-2 * Math.PI * f) / sr); let a = 0, b = 0, s = 0; for (let i = 0; i < 0.4 * sr; i++) { a = c * a + (1 - c) * y[i]; const u = y[i] - a; b = c * b + (1 - c) * u; s += (u - b) ** 2; } return 10 * Math.log10(s / (0.4 * sr)); }).reduce((p, q) => (p + q) / 2);
  window.peak = (y) => y.reduce((p, v) => Math.max(p, Math.abs(v)), 0);
  window.starts = (y) => { const p = window.peak(y) * 0.1; return y.findIndex((v) => Math.abs(v) > p) / sr; };
};
let got; // {sound: {midi: {...}}}, measured once
const measured = async () => {
  if (got) return;
  const run = async (name) => {
    const page = await env.browser.newPage(); // one each, side by side
    await page.goto(env.base);
    await page.evaluate(`(${measure})()`);
    const res = await page.evaluate(async (name) => {
      const o = {};
      for (const m of [38, 40, 45, 50, 55, 57, 60, 64, 67, 71, 76, 79, 83]) {
        const y = await window.render(name, [[m]]);
        o[m] = { cents: window.cents(y, m), loud: window.loud(y), start: window.starts(y), peak: window.peak(y), low: [0.05, 0.6].map((t) => window.band(y, 60, 500, t)), high: [0.05, 0.35].map((t) => window.band(y, 2000, 4000, t)), all: window.band(y, 60, 8000, 0.05), upper: window.band(y, 1000, 8000, 0.05) };
      }
      return o;
    }, name);
    await page.close();
    return res;
  };
  got = Object.fromEntries(await Promise.all(NAMES.map(async (n) => [n, await run(n)])));
};
const each = (fn) => { for (const n of NAMES) for (const [m, x] of Object.entries(got[n])) fn(x, `${n}, midi ${m}`, +m, n); };
const mean = (a) => a.reduce((p, q) => p + q, 0) / a.length;

test('every sound is in tune and starts at once', async () => {
  await measured();
  each((x, what) => {
    assert.ok(Math.abs(x.cents) < 4, `${what}: ${x.cents.toFixed(1)} cents off`);
    assert.ok(x.start < 0.02, `${what}: starts after ${(x.start * 1000).toFixed(0)} ms`);
  });
});

test('the sounds are equally loud, and so are their notes', async () => {
  await measured();
  const avg = NAMES.map((n) => mean(Object.values(got[n]).map((x) => x.loud)));
  assert.ok(Math.max(...avg) - Math.min(...avg) < 2.5, `averages ${avg.map((x) => x.toFixed(1))}`);
  each((x, what, m, n) => assert.ok(Math.abs(x.loud - avg[NAMES.indexOf(n)]) < 6, `${what}: ${x.loud.toFixed(1)} dB, average ${avg[NAMES.indexOf(n)].toFixed(1)}`));
});

test('nylon, not a harpsichord: notes fade from the pluck on, high overtones start weak and go first', async () => {
  await measured();
  each((x, what, m) => {
    if (m <= 64) assert.ok(x.low[1] < x.low[0] + 0.5, `${what}: ${(x.low[1] - x.low[0]).toFixed(1)} dB louder after half a second`);
    if (m > 60) return;
    assert.ok((x.high[0] - x.high[1]) / 0.3 > 20, `${what}: overtones lose only ${((x.high[0] - x.high[1]) / 0.3).toFixed(0)} dB/s`);
    assert.ok(x.all - x.upper > (what.startsWith('bright') ? 3 : 8), `${what}: overtones above 1 kHz only ${(x.all - x.upper).toFixed(1)} dB down`);
  });
});

test('the sounds differ: bright has far more overtones than concert, warm fewer', async () => {
  await measured();
  const up = (n) => mean([40, 45, 50, 55, 60].map((m) => got[n][m].upper - got[n][m].all));
  assert.ok(up('bright') > up('concert') + 4, `${up('bright')} ${up('concert')}`);
  assert.ok(up('warm') < up('concert') - 4, `${up('warm')} ${up('concert')}`);
});

test('chords do not clip and single notes are not squeezed: a softer note sounds as much softer as it is played', async () => {
  const page = await env.open('/');
  await page.evaluate(`(${measure})()`);
  const r = await page.evaluate(async (names) => {
    const chord = [40, 47, 52, 56, 59, 64].map((m) => [m, 1.2, 0.62]), o = [];
    for (const n of names) for (const m of [40, 55, 69]) o.push([n, m, window.peak(await window.render(n, chord)), window.loud(await window.render(n, [[m, 1.2, 0.62]])) - window.loud(await window.render(n, [[m, 1.2, 0.155]]))]);
    return o;
  }, NAMES);
  for (const [n, m, peak, db] of r) {
    assert.ok(peak < 1, `${n}: the chord peaks at ${peak}`);
    assert.ok(Math.abs(db - 12) < 1, `${n}, midi ${m}: played 12 dB louder, sounds ${db.toFixed(1)} dB louder`);
  }
});

test('the exact string and the one before loading are the computed one', async () => {
  const page = await env.open('/');
  await page.evaluate(`(${measure})()`);
  const r = await page.evaluate(async () => {
    const one = async (...a) => Array.from((await window.render(...a)).slice(0, 4000));
    return { synth: await one('synth', [[45]]), exact: await one('bright', [[45]], { exact: true }), early: await one('concert', [[45]], { load: false }), odd: await one('constructor', [[45]]), concert: await one('concert', [[45]]) };
  });
  assert.deepEqual(r.exact, r.synth);
  assert.deepEqual(r.early, r.synth);
  assert.deepEqual(r.odd, r.concert, 'an unknown name means concert');
  assert.notDeepEqual(r.concert, r.synth);
});

/* ---------- the picker ---------- */

// every buffer source started: recorded (they have their own playback rate) or computed, and when it stops
const spy = () => {
  window.srcs = [];
  const P = AudioBufferSourceNode.prototype, start = P.start, stop = P.stop;
  P.start = function (...a) { window.srcs.push({ src: this, rec: this.playbackRate.value !== 1, stopAt: Infinity }); return start.apply(this, a); };
  P.stop = function (t = 0) { const r = window.srcs.find((x) => x.src === this); if (r) r.stopAt = Math.min(r.stopAt, t); return stop.call(this, t); };
};
const kinds = (page, from = 0) => page.evaluate((from) => window.srcs.slice(from).map((x) => (x.rec ? 'rec' : 'synth')), from);
const pressed = (page) => page.locator('.sounds button[aria-pressed=true]').innerText();
const practice = async (page) => { await openExample(page); await page.click('.mid button'); await page.waitForSelector('#bar'); };
const openSounds = async (page) => { await page.click('#views button:text-is("Sound")'); await page.waitForSelector('.sounds'); };
const pick = async (page, name) => { const n = await page.evaluate(() => window.srcs.length); await page.click(`.sounds button:text-is("${name}")`); await page.waitForFunction((n) => window.srcs.length >= n + 6, n); return n; };

test('choosing a sound plays a chord in it, and it is kept for the next visit', async () => {
  const page = await env.open('/?mock', { width: 320, init: spy });
  await practice(page);
  await openSounds(page);
  assert.deepEqual(await page.locator('.sounds button').allInnerTexts(), ['Concert', 'Warm', 'Bright', 'Synth']);
  assert.equal(await pressed(page), 'Concert');
  assert.match(await page.innerText('.sounds p'), /recorded/);
  await noOverflow(page);
  let n = await pick(page, 'Warm');
  assert.equal(await pressed(page), 'Warm');
  assert.deepEqual(await kinds(page, n), Array(6).fill('rec'));
  n = await pick(page, 'Synth');
  assert.deepEqual(await kinds(page, n), Array(6).fill('synth'));
  assert.ok(await page.evaluate((n) => window.srcs.slice(0, n).every((x) => x.stopAt < x.src.context.currentTime + 0.2), n), 'the chord before is stopped');
  await page.click('#views button:text-is("Sound")');
  assert.equal(await page.locator('.sounds').count(), 0);
  assert.ok(await page.evaluate(() => window.srcs.every((x) => x.stopAt < x.src.context.currentTime + 0.2)), 'closing it stops the chord');

  await page.reload();
  await page.waitForSelector('#bar');
  await openSounds(page);
  assert.equal(await pressed(page), 'Synth');
  assert.deepEqual(env.errors, []);
});

test('while the music plays, choosing a sound changes the next notes and nothing stops', async () => {
  const page = await env.open('/?mock', { init: spy });
  await practice(page);
  await openSounds(page);
  await page.click('#bar button:text-is("Count-in")');
  await page.click('#bar .play');
  await page.waitForFunction(() => window.srcs.length >= 3);
  assert.deepEqual([...new Set(await kinds(page))], ['rec'], 'the recorded guitar unless another one is chosen');
  await page.click('.sounds button:text-is("Synth")');
  const n = await page.evaluate(() => window.srcs.length);
  await page.waitForFunction((n) => window.srcs.length >= n + 3, n);
  assert.deepEqual([...new Set(await kinds(page, n))], ['synth']);
  assert.equal(await page.getAttribute('#bar .play', 'aria-label'), 'Stop', 'still playing');
  assert.deepEqual(env.errors, []);
});

test('without the recordings the computed string plays and the picker says so', async () => {
  const page = await env.open('/?mock', { init: spy, route: ['**/samples.js', (r) => r.abort()] });
  await practice(page);
  await openSounds(page);
  const n = await pick(page, 'Bright');
  assert.deepEqual(await kinds(page, n), Array(6).fill('synth'));
  assert.match(await page.innerText('.sounds p'), /could not be loaded/);
  await pick(page, 'Synth');
  assert.doesNotMatch(await page.innerText('.sounds p'), /could not be loaded/);
});

test('tuning notes are the computed string, whatever sound is chosen', async () => {
  const page = await env.open('/?mock', { init: spy });
  await practice(page);
  await openSounds(page);
  const n = await pick(page, 'Bright');
  await page.click('#views button:text-is("Tune")');
  await page.click('.tune button:text-is("5 · A")');
  assert.deepEqual((await kinds(page, n)).slice(6), ['synth']);
});
