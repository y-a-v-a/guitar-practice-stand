// The owner's own pages, end to end but for Claude: scan, music model, drawing, MusicXML, and saved readings against a transcription
// made apart from the app. Photos and transcriptions are not in git (see .gitignore), so all of this is skipped where they are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { compareSound } from '../site/accuracy.js';
import { tidy } from '../site/backup.js';
import { assignTab, resolve, unroll } from '../site/music.js';
import { fromMusicXML, toMusicXML } from '../site/musicxml.js';
import { meterBefore, pieces, readings, scanPhoto, withMeter } from '../tools/real.mjs';
import { useBrowser } from './browser.mjs';

const all = await pieces(), env = useBrowser(), none = !all.length && 'no real scores here';
// printed at the start of each line, read off the photos: a check on the transcriptions that doesn't depend on them
const STARTS = { 'falla-romance': [1, 6, 12, 17, 23, 28], 'sor-op35-22': [1, 6, 11, 16, 21, 27, 32, 38, 43], 'llobet-testament': [1, 5, 10, 15, 20, 25, 29] };

test('real photos: one band for every staff on the page and none on the table around it', { skip: none || (!all.every((p) => existsSync(p.file)) && 'photos missing') }, async () => {
  const page = await env.open('/?mock');
  for (const p of all) {
    const r = await scanPhoto(page, `/test/fixtures/${p.photo}`, false);
    assert.equal(r.bands.length, p.lines.length, p.name);
    const mids = r.bands.map((b) => (b.y0 + b.y1) / 2), steps = mids.slice(1).map((m, i) => m - mids[i]);
    assert.ok(Math.max(...steps) < 1.3 * Math.min(...steps), `${p.name}: lines unevenly spaced, ${steps.map((s) => s.toFixed(3))}`);
    assert.ok(r.x0 < 0.1 && r.x1 > 0.9, `${p.name}: from ${r.x0} to ${r.x1}`);
  }
});

test('real scores: every measure adds up, can be played, and has the printed number', { skip: none }, () => {
  for (const p of all) {
    const ms = assignTab(resolve(p.lines, p.tuning), p.tuning);
    assert.deepEqual(ms.flatMap((m) => m.issues.map((x) => `${m.no}: ${x}`)), [], p.name);
    if (STARTS[p.name]) assert.deepEqual(p.lines.map((_, i) => ms.find((m) => m.li === i).no), STARTS[p.name], p.name);
  }
  const of = (n) => { const p = all.find((x) => x.name === n); return p && unroll(resolve(p.lines, p.tuning)).map((m) => m.no); };
  const sor = of('sor-op35-22'), llobet = of('llobet-testament');
  if (sor) assert.deepEqual([sor.length, sor[47], sor[48], sor.at(-1)], [80, 48, 17, 48]); // |: at 17, :| at 48
  if (llobet) assert.deepEqual([llobet.length, llobet[23], llobet[24], llobet.at(-1)], [56, 24, 1, 32]); // :| at 24, from the top
});

test('real scores: all measures are drawn, with nothing left out', { skip: none }, async () => {
  const seed = all.map((p, i) => ['piece-r' + i, { kind: 'piece', id: 'r' + i, title: p.title, composer: p.composer, tempo: 80, tuning: p.tuning, size: 0, order: 'start', created: 1, rev: 1, lines: p.lines.map((l) => ({ state: 'done', ...l })) }]);
  for (const [i, p] of all.entries()) {
    const page = await env.open('/?mock#check-r' + i, { seed, height: 20000, width: 1000 });
    await page.waitForFunction((n) => document.querySelectorAll('.sheet svg[role=img]').length === n, p.lines.length);
    const text = await page.textContent('#main');
    assert.doesNotMatch(text, /can’t draw|false|undefined/, p.name);
    assert.match(text, /every measure adds up/, p.name);
    assert.equal(await page.locator('.vf-measure').count(), p.lines.reduce((a, l) => a + l.measures.length, 0), p.name);
    assert.deepEqual(env.errors, []);
  }
});

test('real scores: the same music comes back from MusicXML', { skip: none }, () => {
  for (const p of all) {
    const back = fromMusicXML(toMusicXML({ title: p.title, composer: p.composer, tempo: 80, tuning: p.tuning, lines: p.lines }));
    const flat = (lines) => ({ key: lines[0].key, time: '3/4', measures: lines.flatMap((l) => l.measures) }), c = compareSound(flat(back.lines), flat(p.lines));
    assert.deepEqual([c.wrong, back.tuning], [[], p.tuning], p.name);
  }
});

test('real scores: saved blind readings hold every measure and at least 97% of the notes', { skip: none }, async () => {
  for (const p of all) for (const r of await readings(p.name)) {
    const want = withMeter(p.lines), got = withMeter(r.lines.map((l) => tidy(l)));
    assert.deepEqual(got.map((l) => [l.key, l.measures.length, l.measures.map((m) => m.bar)]), want.map((l) => [l.key, l.measures.length, l.measures.map((m) => m.bar)]), r.file);
    const c = want.map((l, i) => compareSound(got[i], l)), n = (k) => c.reduce((a, x) => a + x[k], 0);
    assert.ok(n('right') >= 0.97 * n('notes') && n('extra') <= 0.03 * n('notes'), `${r.file}: ${n('right')} of ${n('notes')}, ${n('extra')} extra\n${c.flatMap((x) => x.wrong).join('\n')}`);
  }
});

test('the meter is carried from line to line as in the app: also one that changes within a line', () => {
  const lines = [{ measures: [{ v: ['C5:1'] }, { v: ['C5:2.'], time: '3/4' }] }, { measures: [{ v: ['E5:2.'] }] }, { time: '2/4', measures: [{ v: ['E5:2'] }] }, null, { time: '0/4', measures: [{ v: ['E5:2'] }] }];
  assert.deepEqual(withMeter(lines).map((l) => l.time), ['4/4', '3/4', '2/4', '2/4', '2/4']);
  assert.deepEqual(lines.map((_, i) => meterBefore(lines, i)), [null, '3/4', '3/4', '2/4', '2/4']); // what the prompt says: not what is printed on the line itself
  assert.equal(lines[1].time, undefined, 'the lines given are left as they are');
});
