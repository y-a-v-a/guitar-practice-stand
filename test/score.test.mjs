// score.js in Chromium: drawing that survives a bad measure, and tab frets for ties that come from outside the drawing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { useBrowser } from './browser.mjs';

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
