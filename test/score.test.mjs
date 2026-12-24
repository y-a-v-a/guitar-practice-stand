// score.js in Chromium: drawing that survives a bad measure, tab frets for ties that come from outside the drawing, and what the
// player sees and taps: colors, fonts, stems, beams, and real clicks (dispatchEvent also reaches what a finger can't).
import test from 'node:test';
import assert from 'node:assert/strict';
import { useBrowser, openExample } from './browser.mjs';

const env = useBrowser();

// draw lines (token text measures) in a fresh div, after break(ms) spoils some measures; returns what the drawing shows
const draw = (page, measures, spoil, from = 0) => page.evaluate(async ([measures, spoil, from]) => {
  const M = await import('/music.js'), S = await import('/score.js'), A = await import('/audio.js');
  const ms = A.joinTies(M.assignTab(M.resolve([{ key: 0, time: '4/4', measures }]))).slice(from);
  (0, eval)(spoil)(ms);
  const el = document.createElement('div');
  el.style.width = '700px';
  document.body.append(el);
  let error = null;
  try { S.drawScore(el, ms, {}); } catch (e) { error = String(e); }
  const r = { error, text: el.textContent, frets: [...el.querySelectorAll('text.fret')].map((t) => t.textContent), notes: el.querySelectorAll('.vf-stavenote').length };
  el.remove();
  return r;
}, [measures, String(spoil), from]);

test('one measure VexFlow cannot draw shows a placeholder, and the rest of the line still renders', async () => {
  const page = await env.open('/?mock');
  await page.waitForSelector('.piece');
  const line = [{ v: ['C5:1'] }, { v: ['E5:2 G5:2'] }, { v: ['D5:1'] }];
  const good = await draw(page, line, () => {});
  assert.deepEqual([good.error, good.frets.length, good.notes], [null, 4, 4]);
  for (const spoil of [(ms) => { ms[1].time = 'x/y'; ms[1].showTime = true; }, (ms) => { ms[1].voices[0].events[0].base = 3; }, (ms) => { ms[1].voices[0].events[0].notes[0].vex = 'zz/9'; }]) {
    const r = await draw(page, line, spoil);
    assert.equal(r.error, null, String(spoil));
    assert.equal(r.text.split('can’t draw this measure').length - 1, 1, r.text);
    assert.deepEqual(r.frets, [good.frets[0], good.frets[3]], String(spoil)); // measures 1 and 3 keep their tab
    assert.equal(r.notes, 2);
  }
  assert.deepEqual(env.errors, []);
});

test('a tied note shows its fret in brackets when the tie comes from outside the drawing, and none inside it', async () => {
  const page = await env.open('/?mock');
  await page.waitForSelector('.piece');
  const line = [{ v: ['C5:2 F5:2_'] }, { v: ['F5:2 E5:2'] }];
  const whole = await draw(page, line, () => {});
  assert.deepEqual(whole.frets, ['1', '1', '0']);
  const second = await draw(page, line, () => {}, 1);
  assert.deepEqual(second.frets, ['(1)', '0']);
});

test('the cursor stops at a rest that is drawn, and stays where it was for one that is not', async () => {
  const page = await env.open('/?mock');
  await page.waitForSelector('.piece');
  const x = await page.evaluate(async () => {
    const M = await import('/music.js'), S = await import('/score.js'), A = await import('/audio.js');
    const ms = A.joinTies(M.assignTab(M.resolve([{ key: 0, time: '4/4', measures: [{ v: ['C5:4 r:4 E5:4 s:4'] }] }])));
    const el = document.createElement('div');
    el.style.width = '700px';
    document.body.append(el);
    const d = S.drawScore(el, ms, {}), cur = el.querySelector('.cur'), at = () => +cur.getAttribute('x');
    const [c, e] = ms[0].slices, out = {};
    d.cursor(ms[0], c); out.c = at();
    d.rest(ms[0], M.Q); out.rest = at();
    d.cursor(ms[0], e); out.e = at();
    d.rest(ms[0], 3 * M.Q); out.space = at();
    el.remove();
    return out;
  });
  assert.ok(x.c > 0 && x.c < x.rest && x.rest < x.e, JSON.stringify(x));
  assert.equal(x.space, x.e);
  assert.deepEqual(env.errors, []);
});

test('a note two voices share has one fret in the tab, bright while either voice is, and marked when either is picked', async () => {
  const page = await env.open('/?mock');
  await page.waitForSelector('.piece');
  const r = await page.evaluate(async () => {
    const M = await import('/music.js'), S = await import('/score.js'), A = await import('/audio.js');
    const look = (o) => {
      const ms = A.joinTies(M.assignTab(M.resolve([{ key: 2, time: '3/4', measures: [{ v: ['E5:2 E5:4', 's:4 F4:2', 'E5:8 C5:8 F4:8 C5:8 E5:8 C5:8'] }] }]))), el = document.createElement('div');
      el.style.width = '700px';
      document.body.append(el);
      S.drawScore(el, ms, o);
      const f = [...el.querySelectorAll('text.fret')], out = { frets: f.map((t) => t.textContent).sort(), dim: f.filter((t) => t.getAttribute('opacity')).length, on: el.querySelectorAll('text.fret.on').length, box: el.querySelectorAll('rect.tsel').length, hits: el.querySelectorAll('.hit').length };
      el.remove();
      return out;
    };
    const tap = { onNote() {} }, sel = (vi) => ({ sel: { li: 0, mi: 0, vi, ti: 0, ni: 0 } });
    return { plain: look(tap), melody: look({ quiet: (vi) => vi === 2 }), arpeggio: look({ quiet: (vi) => vi !== 2 }), first: look(sel(0)), second: look(sel(2)) };
  });
  assert.deepEqual(r.plain.frets, ['0', '0', '2', '2', '2', '4']);
  assert.equal(r.plain.hits, 18); // both voices can still be tapped, on the staff and in the tab
  assert.equal(r.melody.dim, 3);
  assert.equal(r.arpeggio.dim, 0);
  for (const x of [r.first, r.second]) assert.deepEqual([x.on, x.box], [1, 1]);
  assert.deepEqual(env.errors, []);
});

// Draws one line with the app's own styles and returns look(el, result of drawScore, ms), which runs in the page.
const drawn = (page, line, o, look) => page.evaluate(async ([line, o, look]) => {
  const M = await import('/music.js'), S = await import('/score.js'), A = await import('/audio.js');
  const ms = A.joinTies(M.assignTab(M.resolve([{ key: 0, time: '4/4', ...line }]))), el = document.createElement('div');
  el.className = 'sheet';
  el.style.width = (o.width || 700) + 'px';
  document.body.append(el);
  try { return (0, eval)(look)(el, S.drawScore(el, ms, { onNote() {}, ...o }), ms); } finally { el.remove(); }
}, [line, o, String(look)]);

test('stems and beams: the upper voice up, the lower down, a voice alone by the height of its notes', async () => {
  const page = await env.open('/?mock');
  await page.waitForSelector('.piece');
  const look = (el) => {
    const box = (e) => { const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, top: b.top, bottom: b.bottom }; };
    const heads = [...el.querySelectorAll('.hit')].map(box), stems = [...el.querySelectorAll('.vf-stem')].map(box), ys = heads.map((h) => h.y);
    return {
      stems: heads.map((h) => { const s = stems.filter((s) => Math.abs(s.x - h.x) < 9 && s.top < h.y + 6 && s.bottom > h.y - 6); return s.length === 1 ? (s[0].y < h.y ? 'up' : 'down') : `${s.length} stems`; }).join(' '),
      beams: [...el.querySelectorAll('.vf-beam')].map(box).map((b) => (b.y < Math.min(...ys) ? 'above' : b.y > Math.max(...ys) ? 'below' : 'between')).join(' '),
    };
  };
  const at = (...v) => drawn(page, { measures: [{ v }] }, { mode: 'staff' }, look);
  assert.equal((await at('E5:4 F5:4 G5:4 A5:4', 'C4:2 G3:2')).stems, 'up up up up down down');
  assert.equal((await at('C4:4 E4:4 E5:4 A5:4')).stems, 'up up down down');
  assert.equal((await at('E5:8 F5:8 G5:8 A5:8 E5:2', 's:1')).beams, 'above above');
  assert.equal((await at('s:1', 'C4:8 D4:8 E4:8 F4:8 C4:2')).beams, 'below below');
  assert.deepEqual(env.errors, []);
});

test('a tuplet has its number on the side of the stems, with a bracket only when it has no beam', async () => {
  const page = await env.open('/?mock');
  await page.waitForSelector('.piece');
  const look = (el) => {
    const mid = (e) => { const b = e.getBoundingClientRect(); return b.top + b.height / 2; }, ys = [...el.querySelectorAll('.hit')].map(mid);
    const t = el.querySelectorAll('.vf-tuplet');
    return { n: t.length, side: [...t].map((g) => { const y = mid(g); return y < Math.min(...ys) ? 'above' : y > Math.max(...ys) ? 'below' : 'between'; }).join(' '), lines: [...t].map((g) => g.querySelectorAll('rect:not([opacity="0"])').length > 0).join(' ') };
  };
  const at = (...v) => drawn(page, { measures: [{ v }] }, { mode: 'staff' }, look);
  assert.deepEqual(await at('E5:8t F5:8t G5:8t E5:4t F5:4t G5:4t E5:4', 's:1'), { n: 2, side: 'above above', lines: 'false true' });
  assert.deepEqual(await at('s:1', 'C4:8t D4:8t E4:8t C4:2.'), { n: 1, side: 'below', lines: 'false' });
});

test('the staff lines have the quiet color, the notes the ink, in light and dark', async () => {
  const page = await env.open('/?mock');
  await page.waitForSelector('.piece');
  for (const theme of ['light', 'dark']) {
    const c = await drawn(page, { key: 2, measures: [{ v: ['C6:4 E5:8 F5:8 G5:2'], bar: '|]' }] }, { mode: 'both' }, `(el) => {
      document.documentElement.dataset.theme = '${theme}';
      const paint = (sel, k) => [...new Set([...el.querySelectorAll(sel)].map((e) => getComputedStyle(e)[k]))].join(), probe = document.createElement('i'), want = (v) => { probe.style.color = 'var(' + v + ')'; el.append(probe); return getComputedStyle(probe).color; };
      return { staff: paint('.vf-stave path', 'stroke'), stem: paint('.vf-stem path', 'stroke'), beam: paint('.vf-beam > path', 'fill'), head: paint('.vf-notehead path, .vf-notehead text', 'fill'), tab: paint('line', 'stroke'), thin: paint('line', 'strokeWidth'), quiet: want('--staff'), ink: want('--ink') };
    }`);
    assert.deepEqual([c.staff, c.tab, c.thin], [c.quiet, c.quiet, '0.3px'], theme);
    for (const k of ['stem', 'beam', 'head']) assert.equal(c[k], c.ink, `${k}, ${theme}`);
    assert.notEqual(c.quiet, c.ink);
  }
});

test('a finger on the glass reaches the note under it, on the staff and in the tab, and the measure beside it', async () => {
  const page = await env.open('/?mock', { height: 1200 }); // the edit bar sticks to the bottom: keep clear of it
  await openExample(page);
  await page.click('button:has-text("Check or correct notes")');
  await page.waitForSelector('.ln .hit');
  const tap = async (sel, n, side = 0) => {
    const e = page.locator(sel).nth(n);
    await e.evaluate((x) => x.scrollIntoView({ block: 'center' }));
    const b = await e.boundingBox();
    await page.mouse.click(side ? b.x + b.width - side : b.x + b.width / 2, b.y + b.height / 2);
  };
  const line = page.locator('.ln').first();
  await tap('.ln .hit', 0); // the first note, on the staff
  await page.waitForSelector('#edit:not([hidden])');
  assert.equal(await line.locator('.sel').count(), 1);
  assert.equal(await line.locator('.fret.on').count(), 1);
  const first = await line.locator('.sel').getAttribute('cx');
  await tap('.ln .hit', 5); // the third note, in the tab
  await page.waitForFunction((x) => document.querySelector('.ln .sel')?.getAttribute('cx') !== x, first);
  assert.equal(await line.locator('.fret.on').count(), 1);
  await tap('.ln .mhit', 1, 4); // right of the last note of the second measure
  await page.waitForFunction(() => document.querySelector('.ln .mhit.on') && !document.querySelector('.ln .sel'));
  assert.equal(await line.locator('.mhit').nth(1).getAttribute('class'), 'mhit on');
  assert.deepEqual(env.errors, []);
});

test('notes are drawn in the music font, everything else in the font of the page', async () => {
  const page = await env.open('/?mock');
  await page.waitForSelector('.piece');
  const r = await drawn(page, { key: -3, measures: [{ v: ['B5=1!m:8 F#5:4. ~D5:16 E5:4t D5:4t C5:4t', 'r:4 C4:2.'], end: 1, pos: 'CIII' }] }, { mode: 'both' }, (el) => {
    const music = [], text = [];
    for (const t of el.querySelectorAll('text')) (/^[\ue000-\uf8ff]+$/.test(t.textContent) ? music : text).push([t.textContent, getComputedStyle(t).fontFamily]);
    return { music: [...new Set(music.map((m) => m[1].split(',')[0]))], n: music.length, text: Object.fromEntries(text), ready: document.fonts.check('30px Bravura') };
  });
  assert.ok(r.ready && r.n > 12, JSON.stringify(r));
  assert.deepEqual(r.music, ['Bravura']);
  for (const t of ['1', 'm', 'T', 'CIII', '1.']) assert.match(r.text[t] || '', /^Figtree/, t);
});

test('the first drawing already has its fonts: drawing again moves nothing', async () => {
  // fonts that take their time, as on a phone
  const page = await env.open('/', { init: 'const load = FontFace.prototype.load; FontFace.prototype.load = function () { return new Promise((ok) => setTimeout(ok, 500)).then(() => load.call(this)); };' });
  const xs = await page.evaluate(async () => {
    const S = await import('/score.js'), M = await import('/music.js');
    const ms = M.assignTab(M.resolve([{ key: 3, time: '3/4', measures: [{ v: ['C#6:8 F5:8 G#5+B5:4 A5:4', 'A3:2.'] }, { v: ['D6:4 C#6:8 B5:8 A5:4', 'E3:2.'] }] }]));
    const draw = () => { const el = document.createElement('div'); el.className = 'sheet'; el.style.width = '600px'; document.body.append(el); const d = S.drawScore(el, ms, {}), x = [...d.places.values()].map((p) => Math.round(p.x * 10)); el.remove(); return x.join(); };
    const first = draw();
    await document.fonts.ready;
    await new Promise((ok) => setTimeout(ok, 200));
    return [first, draw()];
  });
  assert.equal(xs[0], xs[1]);
});

test('a score takes the width the page gives it, also after the page gets narrower or wider, and scrolls when it cannot fit', async () => {
  const page = await env.open('/?mock');
  await page.waitForSelector('.piece');
  const r = await page.evaluate(async () => {
    const M = await import('/music.js'), S = await import('/score.js');
    const read = (measures) => M.assignTab(M.resolve([{ key: 2, time: '4/4', measures }]));
    const four = read(Array.from({ length: 4 }, () => ({ v: ['D5:8 E5:8 F5:8 G5:8 A5:2'] }))), dense = read([{ v: [Array(32).fill('D5:32').join(' ')] }]);
    const host = document.createElement('div'), el = document.createElement('div');
    el.className = 'sheet';
    host.append(el);
    document.body.append(host);
    const at = (w, ms) => { host.style.width = w + 'px'; const before = el.clientWidth; S.drawScore(el, ms, {}); return [before, el.clientWidth, Math.round(el.querySelector('svg').getBoundingClientRect().width) <= w, el.scrollWidth > el.clientWidth]; };
    const out = [at(700, four), at(320, four), at(900, four), at(320, dense)];
    host.remove();
    return out;
  });
  assert.deepEqual(r, [[700, 700, true, false], [320, 320, true, false], [900, 900, true, false], [320, 320, false, true]]);
});

for (const [what, load] of [['fail to load', () => Promise.reject(new Error('blocked'))], ['never arrive', () => new Promise(() => {})]])
  test(`the app starts and draws when the music fonts ${what}`, async () => {
    const page = await env.open('/?mock', { init: `FontFace.prototype.load = ${load}` });
    await openExample(page);
    await page.click('button:has-text("Check or correct notes")');
    await page.waitForSelector('.ln .hit');
    assert.ok((await page.locator('.ln .fret').count()) > 0);
    assert.deepEqual(env.errors.filter((e) => !/FontLoadFailed|blocked/.test(e)), []);
  });
