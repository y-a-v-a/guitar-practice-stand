// Reading accuracy: compare() on hand-made cases, the reading report, npm run accuracy, and the check view against the fake host.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { compare, compareSound, sum, report } from '../site/accuracy.js';
import { PROMPT_VERSION } from '../site/prompts.js';
import { useBrowser, readPhoto, noOverflow } from './browser.mjs';

const line = (ms, key = 1, time = '3/4') => ({ key, time, measures: ms.map((v) => (Array.isArray(v) ? { v } : v)) });
const A = ['D6:4 G5:8 A5:8 B5:8 C6:8', 'G4:2.'], B = ['D6:4 G5:4 G5:4', 'B4:2.'], C = ['E6:4 C6:8 D6:8 E6:8 F6:8', 'C5:2 A4:4'];
const NOTES = 6 + 4 + 7; // A, B, C
const counts = (o = {}, notes = NOTES) => ({ notes, right: notes, pitch: 0, length: 0, missing: 0, extra: 0, added: 0, removed: 0, ...o });
const check = (r0, now, want) => { const c = compare(r0, now), { pct, ...rest } = c; assert.deepEqual(rest, want); return c; };

/* ---------- compare ---------- */

test('identical readings are 100%', () => {
  assert.equal(check(line([A, B, C]), line([A, B, C]), counts()).pct, 100);
  // stored lines carry more than r0 does (state, pos, unsure, string and finger marks): only the notes count
  assert.equal(compare(line([A, B, C]), { state: 'done', ...line([{ v: ['D6@2=4:4 G5:8 A5:8 B5:8 C6!a:8', 'G4:2.'], pos: 'CII', unsure: true }, B, C]) }).pct, 100);
});

test('one wrong pitch is one error', () => {
  const c = check(line([['D6:4 G5:8 A5:8 C6:8 C6:8', 'G4:2.'], B, C]), line([A, B, C]), counts({ right: NOTES - 1, pitch: 1 }));
  assert.equal(c.pct, 94);
  // wrong octave, wrong accidental
  check(line([['D5:4 G5:8 A5:8 B5:8 C6:8', 'G4:2.']]), line([A]), counts({ right: 5, pitch: 1 }, 6));
  check(line([['D6:4 G5:8 A5:8 Bb5:8 C6:8', 'G4:2.']]), line([A]), counts({ right: 5, pitch: 1 }, 6));
});

test('accidentals that change nothing after the key and carry are not errors; one the key would change is', () => {
  // G major: Cn is C, a second F# after F# in the measure is F#, and the same sound spelled another way is the same note
  check(line([['D6:4 G5:8 A5:8 B5:8 Cn6:8', 'G4:2.']]), line([A]), counts({}, 6));
  check(line([['F#5:4 F5:4 F#5:4']]), line([['F#5:4 F#5:4 F5:4']]), counts({}, 3));
  check(line([['Gb5:4 F#5:2']]), line([['F#5:4 F#5:2']]), counts({}, 2));
  // read in C major, but the piece is in G: the F was a sharp
  check(line([['F5:2.']], 0), line([['F5:2.']], 1), counts({ right: 0, pitch: 1 }, 1));
});

test('one wrong length is one error, though every later note in the measure starts at another time', () => {
  const r0 = line([['D6:2 G5:8 A5:8 B5:8 C6:8', 'G4:2.'], B, C]);
  assert.equal(check(r0, line([A, B, C]), counts({ right: NOTES - 1, length: 1 })).pct, 94);
  // a dropped dot, and a triplet read as plain eighths, in the bass
  check(line([['C5:2 A4:4', 'E4:4 E4:4 E4:4']]), line([['C5:2 A4:4', 'E4:4. E4:8 E4:4']]), counts({ right: 3, length: 2 }, 5));
});

test('a missed note, an extra note, a wrong chord note', () => {
  check(line([['D6:4 G5:8 B5:8 C6:8', 'G4:2.']]), line([A]), counts({ right: 5, missing: 1 }, 6));
  check(line([['D6:4 G5:8 A5:8 A5:8 B5:8 C6:8', 'G4:2.']]), line([A]), counts({ right: 6, extra: 1 }, 6));
  check(line([['C5+E5+G5:2.']]), line([['C5+E5+A5:2.']]), counts({ right: 2, pitch: 1 }, 3));
  check(line([['C5+E5:2.']]), line([['C5+E5+G5:2.']]), counts({ right: 2, missing: 1 }, 3));
  check(line([['C5+E5+G5+B5:2.']]), line([['C5+E5+G5:2.']]), counts({ right: 3, extra: 1 }, 3));
  // a whole voice not read: its notes are missing; rests and invisible rests are not notes
  check(line([['D6:4 G5:8 A5:8 B5:8 C6:8']]), line([A]), counts({ right: 5, missing: 1 }, 6));
  check(line([['r:4 D6:4 s:4']]), line([['D6:4 r:2']]), counts({}, 1));
});

test('grace notes count as notes of their own', () => {
  check(line([['A5:2.']]), line([['~B5:16 A5:2.']]), counts({ right: 1, missing: 1 }, 2));
  check(line([['~C6:16 A5:2.']]), line([['~B5:16 A5:2.']]), counts({ right: 1, pitch: 1 }, 2));
});

test('a measure missed in the reading, and one made up, are lined up by their notes', () => {
  check(line([A, C]), line([A, B, C]), counts({ right: NOTES - 4, missing: 4, added: 1 }));
  check(line([A, B, ['G5:2.'], C]), line([A, B, C]), counts({ extra: 1, removed: 1 }));
  // with corrections in the measures around it
  check(line([['D6:4 G5:8 A5:8 C6:8 C6:8', 'G4:2.'], C]), line([A, B, C]), counts({ right: NOTES - 5, pitch: 1, missing: 4, added: 1 }));
  // an empty measure added (rests only) is a measure, not notes
  check(line([A]), line([A, ['r:2.']]), counts({ added: 1 }, 6));
});

test('an emptied line: every note read is extra, and there is no percentage', () => {
  const c = check(line([A, B, C]), line([]), { notes: 0, right: 0, pitch: 0, length: 0, missing: 0, extra: NOTES, added: 0, removed: 3 });
  assert.equal(c.pct, null);
});

test('odd shapes and unreadable tokens never throw', () => {
  for (const [a, b] of [[null, null], [undefined, line([A])], [{}, { measures: 'x' }], [{ measures: [null, 5, 'x', { v: 7 }, { v: ['zz:9 ??'] }] }, line([A])], [line([['C5:4 junk D5:4']]), line([['C5:4 D5:4']])]]) {
    const c = compare(a, b);
    assert.ok(Number.isInteger(c.notes) && Number.isInteger(c.right) && c.right <= c.notes);
  }
  // a token that can't be read is a note missed
  check(line([['C5:4 junk D5:2']]), line([['C5:4 E5:4 D5:2']]), counts({ right: 2, missing: 1 }, 3));
});

test('sum adds counts and works the percentage out again', () => {
  const s = sum([compare(line([A]), line([A])), compare(line([['D6:4 G5:8 A5:8 C6:8 C6:8', 'G4:2.']]), line([A])), null]);
  assert.deepEqual(s, { notes: 12, right: 11, pitch: 1, length: 0, missing: 0, extra: 0, added: 0, removed: 0, pct: 92 });
  assert.equal(sum([]).pct, null);
});

test('the report has what was read, what it is now and the counts, for lines read by Claude only', () => {
  const piece = { title: 'T', tuning: 'std', lines: [
    { state: 'done', key: 1, time: '3/4', measures: [{ v: A, pos: 'II', unsure: true }, { v: B }], r0: { ...line([A, ['D6:4 G5:4 A5:4', 'B4:2.']]), pv: PROMPT_VERSION } },
    { state: 'done', key: 1, measures: [{ v: C }] }, // imported or typed: no r0
    { state: 'wait', page: 0 },
  ] };
  const r = report(piece, new Date('2026-12-18T10:00:00Z'));
  assert.deepEqual(Object.keys(r), ['app', 'kind', 'version', 'made', 'title', 'tuning', 'lines', 'total']);
  assert.equal(r.kind, 'reading-report');
  assert.equal(r.lines.length, 1);
  const l = r.lines[0];
  assert.deepEqual([l.line, l.prompt, l.key, l.time], [1, PROMPT_VERSION, 1, '3/4']);
  assert.deepEqual(l.now, { key: 1, time: '3/4', measures: [{ v: A }, { v: B }] });
  assert.deepEqual(l.r0.measures[1].v, ['D6:4 G5:4 A5:4', 'B4:2.']);
  assert.deepEqual(r.total, { notes: 10, right: 9, pitch: 1, length: 0, missing: 0, extra: 0, added: 0, removed: 0, pct: 90 });
  assert.match(PROMPT_VERSION, /^\d{4}-\d{2}-\d{2}$/);
});

/* ---------- npm run accuracy ---------- */

const root = fileURLToPath(new URL('..', import.meta.url));
const run = (...args) => promisify(execFile)(process.execPath, ['tools/accuracy.mjs', ...args], { cwd: root }).then((r) => r.stdout);

test('npm run accuracy reads the reports in test/fixtures/readings and totals them by prompt version', async () => {
  const out = await run();
  assert.match(out, /synthetic-minuet\.json · Synthetic minuet · SYNTHETIC/);
  const row = (name) => out.split('\n').find((l) => l.startsWith(name))?.trim().split(/\s{2,}/);
  assert.deepEqual(row('line 1'), ['line 1', '21', '19', '1', '1', '0', '0', '0', '0', '90']);
  assert.deepEqual(row('line 2'), ['line 2', '24', '17', '0', '0', '7', '1', '1', '0', '71']);
  assert.deepEqual(row('total'), ['total', '45', '36', '1', '1', '7', '1', '1', '0', '80']);
  assert.deepEqual(row('2026-12-18 (synthetic)'), ['2026-12-18 (synthetic)', '45', '36', '1', '1', '7', '1', '1', '0', '80']);
  // the counts stored in the fixture agree with what the tool works out again
  const fx = JSON.parse(await readFile(new URL('./fixtures/readings/synthetic-minuet.json', import.meta.url), 'utf8'));
  assert.equal(fx.synthetic, true);
  assert.deepEqual(fx.lines.map((l) => compare(l.r0, l.now)), fx.lines.map((l) => l.counts));
});

test('npm run accuracy without reports says how to collect one', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'readings-'));
  assert.match(await run(dir), /No reading reports in[\s\S]*Copy reading report[\s\S]*test\/fixtures\/readings/);
});

/* ---------- in the check view ---------- */

const env = useBrowser();
const P = () => { window.P = () => [...(window.docs?.values() || [])].find((d) => d.kind === 'piece' && d.id !== 'example'); };
const stored = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.P())));
const CANNED = 21 + 5 * 24; // the fake host's first line, then five of its second (24 notes, one of them a grace note)

test('correcting one note shows in the accuracy line and the reading report, and nothing else does', async () => {
  const page = await env.open('/?mock', { init: P });
  await readPhoto(page);
  const piece = await stored(page);
  assert.deepEqual(piece.lines[0].r0, { key: 1, time: '3/4', measures: [{ v: A }, { v: B }, { v: ['E6:4 C6:8 D6:8 E6:8 F6:8', 'C5:2 A4:4'] }, { v: ['G6:4 G5:4 G5:4', 'B4:2 r:4'] }], pv: PROMPT_VERSION });
  assert.deepEqual(piece.lines[1].r0.measures[3], { v: ['~B5:16 A5:2.', 'D4:4 D5:4 C#5:4'], bar: '||' });
  assert.equal(piece.lines[1].r0.time, undefined);
  // nothing corrected yet: no claim about accuracy, only the disclosure
  await page.waitForSelector('#acc button:text-is("Reading accuracy")');
  assert.equal(await page.locator('#acc p:has-text("Your corrections")').count(), 0);

  // B5 -> C6 in the first measure
  await page.locator('.ln').nth(0).locator('.hit').nth(6).dispatchEvent('click');
  await page.waitForFunction(() => /B on string/.test(document.querySelector('#edit b.grow')?.textContent));
  await page.click('#edit button[aria-label="One step up"]');
  await page.waitForFunction(() => window.P().lines[0].measures[0].v[0] === 'D6:4 G5:8 A5:8 C6:8 C6:8');
  const line = page.locator('#acc p:has-text("Your corrections")');
  await line.waitFor();
  assert.equal(await line.innerText(), `Your corrections so far: ${CANNED - 1} of ${CANNED} notes were read right (99%), 1 wrong pitch.`);
  assert.deepEqual((await stored(page)).lines[0].r0, piece.lines[0].r0, 'the first reading stays as read');

  await page.click('#acc button:text-is("Reading accuracy")');
  assert.equal(await page.innerText('#acc p:has-text("Line 1:")'), 'Line 1: 20 of 21 notes were read right (95%), 1 wrong pitch.');
  assert.equal(await page.locator('#acc p:has-text("Line 2:")').count(), 0, 'lines without corrections are not listed one by one');
  assert.equal(await page.innerText('#acc p:has-text("other lines")'), 'The other lines are as Claude read them.');
  await page.evaluate(() => { window.copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.copied.push(t); } } }); });
  await page.click('#acc button:text-is("Copy reading report")');
  const rep = JSON.parse(await page.evaluate(() => window.copied[0]));
  assert.equal(rep.kind, 'reading-report');
  assert.equal(rep.title, 'Test minuet');
  assert.equal(rep.lines.length, 6);
  assert.deepEqual(rep.total, { notes: CANNED, right: CANNED - 1, pitch: 1, length: 0, missing: 0, extra: 0, added: 0, removed: 0, pct: 99 });
  assert.deepEqual(rep.lines.map((l) => l.counts.pitch), [1, 0, 0, 0, 0, 0]);
  assert.ok(rep.lines.every((l) => l.prompt === PROMPT_VERSION && l.key === 1));
  assert.equal(rep.lines[0].r0.measures[0].v[0], A[0]);
  assert.equal(rep.lines[0].now.measures[0].v[0], 'D6:4 G5:8 A5:8 C6:8 C6:8');
  await page.setViewportSize({ width: 320, height: 640 });
  await noOverflow(page);

  // undone: nothing is corrected any more
  await page.click('#edit button:text-is("Undo")');
  await page.waitForFunction(() => window.P().lines[0].measures[0].v[0] === 'D6:4 G5:8 A5:8 B5:8 C6:8');
  await page.waitForFunction(() => !/Your corrections/.test(document.getElementById('acc').textContent));
  assert.deepEqual(env.errors, []);
});

test('reading a line again replaces what was read with the new reading', async () => {
  const again = { key: 1, time: '3/4', measures: [{ v: ['D6:2.', 'G4:2.'] }] };
  const page = await env.open('/?mock', { init: P });
  await readPhoto(page);
  await page.evaluate((r) => { window.replies = { [window.calls.length]: r }; }, again);
  await page.locator('.ln').nth(0).locator('button:text-is("Read again")').click();
  await page.waitForFunction(() => window.P().lines[0].measures.length === 1);
  const l = (await stored(page)).lines[0];
  assert.deepEqual(l.r0, { ...again, pv: PROMPT_VERSION });
  assert.deepEqual(l.measures, again.measures);
  assert.deepEqual(env.errors, []);
});

test('a corrected tie shows in the accuracy line, also when no line is left as Claude read it', async () => {
  const r0 = { key: 0, time: '4/4', measures: [{ v: ['C5:2 E5:2'] }, { v: ['E5:1'] }], pv: PROMPT_VERSION };
  const lines = [{ state: 'done', key: 0, time: '4/4', measures: [{ v: ['C5:2 E5:2_'] }, { v: ['E5:1'] }], r0 }];
  const page = await env.open('/?mock#check-tied', { seed: [['piece-tied', { kind: 'piece', id: 'tied', title: 'Tied', composer: '', tempo: 80, tuning: 'std', size: 1, order: 'start', created: 9, lines }]] });
  await page.click('#acc button:text-is("Reading accuracy")');
  assert.equal(await page.innerText('#acc p:has-text("Your corrections")'), 'Your corrections so far: 2 of 3 notes were read right (67%), 1 wrong length or tie.');
  assert.doesNotMatch(await page.innerText('#acc'), /false|undefined|other lines/);
  assert.deepEqual(env.errors, []);
});

test('pieces not read by Claude have no accuracy section', async () => {
  const page = await env.open('/?mock');
  await page.waitForSelector('.piece:has-text("Romance")');
  await page.locator('.piece', { hasText: 'Romance' }).click();
  await page.click('button:has-text("Check or correct notes")');
  await page.waitForSelector('.ln .sheet svg');
  assert.equal(await page.locator('#acc').count(), 0);
  assert.deepEqual(env.errors, []);
});

/* ---------- compare: ties ---------- */

test('a tie dropped or added is one wrong length, on the note it starts from', () => {
  const four = (ms) => line(ms, 0, '4/4'), of = (a, b, n, o) => { check(four(a), four(b), counts(o, n)); };
  of([['E4:2 E4:2']], [['E4:2_ E4:2']], 2, { right: 1, length: 1 });
  of([['E4:2_ E4:2']], [['E4:2 E4:2']], 2, { right: 1, length: 1 });
  of([['E4:2_ E4:2']], [['E4:2_ E4:2']], 2, {});
  of([['C5:2 E4:2'], ['E4:1']], [['C5:2 E4:2_'], ['E4:1']], 3, { right: 2, length: 1 }); // over a barline
  of([['C5:2 E4:2']], [['C5:2 E4:2_']], 2, { right: 1, length: 1 }); // into the next line
  of([['E4:4 E4:4 E4:4 E4:4']], [['E4:4 E4:4_ E4:4 E4:4']], 4, { right: 3, length: 1 });
  of([['C4+E4:2 C4+G4:2']], [['C4+E4:2_ C4+G4:2']], 4, { right: 3, length: 1 }); // only the C goes on
  of([['E4:4. E4:8 E4:2']], [['E4:4_ E4:4 E4:2']], 3, { right: 1, length: 2 }); // wrong length and tie: still one error a note
});

test('a tie that holds nothing is no error, and one wrong pitch beside a tie stays one error', () => {
  const four = (ms) => line(ms, 0, '4/4'), of = (a, b, n, o) => { check(four(a), four(b), counts(o, n)); };
  of([['E4:2_ F4:2']], [['E4:2 F4:2']], 2, {}); // such as a slur read as a tie
  of([['E4:2_ r:2']], [['E4:2 r:2']], 1, {});
  of([['E4:4_', 'C4:1']], [['E4:4', 'C4:1']], 2, {}); // stops before the end of the line
  of([['E4:2_ F4:2']], [['E4:2_ E4:2']], 2, { right: 1, pitch: 1 });
  of([['F4:2_ E4:2']], [['E4:2_ E4:2']], 2, { right: 1, pitch: 1 });
  of([['E4:2_ E4:2']], [['E4:2_ F4:2']], 2, { right: 1, pitch: 1 });
});

test('ties are found in a line that doesn\'t say its meter, as every line after the first', () => {
  const read = [['C5:2.'], ['C5:2 E5:4'], ['E5:2 G5:4']], over = [['C5:2.'], ['C5:2 E5:4_'], ['E5:2 G5:4']], on = [['C5:2.'], ['C5:2 E5:4'], ['E5:2 G5:4_']];
  for (const time of ['3/4', undefined]) {
    const l = (ms) => ({ key: 0, time, measures: ms.map((v) => ({ v })) });
    check(l(read), l(over), counts({ right: 4, length: 1 }, 5));
    check(l(read), l(on), counts({ right: 4, length: 1 }, 5));
    const { wrong, ...c } = compareSound(l(read), l(over));
    assert.deepEqual(c, { notes: 4, right: 3, length: 1, missing: 0, extra: 1, pct: 75 }, String(time));
    assert.match(compareSound(l(read), l(on)).wrong.join(), /not into the next line$/);
  }
});

/* ---------- compareSound ---------- */

test('compareSound: the voices may be split another way, and a note two voices share counts once', () => {
  const asPrinted = line([['s:4 D5+F5:4 B4+G5:4', 'D5+F5+C6:8 B4+D5+G5:8 A4:4 E4:4']], 2), other = line([['D5+F5+C6:8 B4+D5+G5:8 D5+F5:4 B4+G5:4', 's:4 A4:4 E4:4']], 2);
  assert.ok(compare(other, asPrinted).pct < 100);
  const { wrong, ...c } = compareSound(other, asPrinted);
  assert.deepEqual(c, { notes: 12, right: 12, length: 0, missing: 0, extra: 0, pct: 100 });
  assert.deepEqual(wrong, []);
  const shared = line([['E5:2 E5:4', 's:4 F4:2', 'E5:8 C5:8 F4:8 C5:8 E5:8 C5:8']], 2), once = line([['E5:2 E5:4', 's:8 C5:8 F4:2', 's:4 s:8 C5:8 s:8 C5:8']], 2);
  assert.equal(compareSound(once, shared).pct, 100);
});

test('compareSound: wrong pitch, length, time, grace and measure are found and named', () => {
  const t = line([['~F5:8 F5:2 G5:4'], ['A5:2.']], -1), of = (ms) => { const { wrong, pct, ...c } = compareSound(line(ms, -1), t); return [Object.values(c), wrong.length]; };
  assert.deepEqual(of([['~F5:8 F5:2 A5:4'], ['A5:2.']]), [[4, 3, 0, 1, 1], 2]);
  assert.deepEqual(of([['~F5:8 F5:2 G5:4'], ['A5:2']]), [[4, 3, 1, 0, 0], 1]);
  assert.deepEqual(of([['F5:4 G5:2'], ['A5:2.']]), [[4, 1, 1, 2, 1], 4]);
  assert.deepEqual(of([['~F5:8 F5:2 G5:4']]), [[4, 3, 0, 1, 0], 1]);
  assert.equal(compareSound(null, t).right, 0);
});

test('compareSound: a tie is one stroke that rings on, so a tie dropped or added is found', () => {
  const of = (a, b, time = '4/4') => { const { wrong, pct, ...c } = compareSound(line(a, 0, time), line(b, 0, time)); assert.equal(wrong.length, c.length + c.missing + c.extra); return Object.values(c); };
  // {notes, right, length, missing, extra}
  assert.deepEqual(of([['E4:2 E4:2']], [['E4:2_ E4:2']]), [1, 0, 1, 0, 1]);
  assert.deepEqual(of([['E4:2_ E4:2']], [['E4:2 E4:2']]), [2, 0, 1, 1, 0]);
  assert.deepEqual(of([['E4:1']], [['E4:2_ E4:4_ E4:4']]), [1, 1, 0, 0, 0]); // written another way, the same sound
  assert.deepEqual(of([['C5:2 E4:2'], ['E4:1']], [['C5:2 E4:2_'], ['E4:1']]), [2, 1, 1, 0, 1]); // over a barline
  assert.deepEqual(of([['C4+E4:2_ C4+G4:2']], [['C4+E4:2_ C4+G4:2']]), [3, 3, 0, 0, 0]); // only the C goes on
  assert.deepEqual(of([['E4:2_ F4:2']], [['E4:2 F4:2']]), [2, 2, 0, 0, 0]); // a tie to another pitch holds nothing
  // held in one voice and struck in the other: it is struck
  assert.deepEqual(of([['E4:2_ E4:2', 's:2 E4:2']], [['E4:2_ E4:2', 's:2 E4:2']]), [2, 2, 0, 0, 0]);
});

test('compareSound: a tie into the next line counts too, though a line is compared on its own', () => {
  const of = (a, b) => { const { wrong, pct, ...c } = compareSound(line(a, 0, '4/4'), line(b, 0, '4/4')); return [Object.values(c), wrong]; };
  assert.deepEqual(of([['C5:2 E4:2_']], [['C5:2 E4:2_']]), [[2, 2, 0, 0, 0], []]);
  assert.deepEqual(of([['C5:2 E4:4_ E4:4_']], [['C5:2 E4:2_']]), [[2, 2, 0, 0, 0], []]);
  const [c, wrong] = of([['C5:2 E4:2']], [['C5:2 E4:2_']]);
  assert.deepEqual(c, [2, 1, 1, 0, 0]);
  assert.match(wrong[0], /not into the next line$/);
  assert.deepEqual(of([['C5:2 E4:4_', 'C4:1']], [['C5:2 E4:4', 'C4:1']])[0], [3, 3, 0, 0, 0]); // it doesn't reach the end of the line
});

test('compareSound: grace notes are heard one after another, so how many and in what order counts', () => {
  const of = (a, b) => { const { wrong, pct, ...c } = compareSound(line([[a]], 0, '4/4'), line([[b]], 0, '4/4')); return Object.values(c); };
  assert.deepEqual(of('~D4:8 E4:1', '~D4:8 ~D4:8 E4:1'), [3, 2, 0, 1, 0]);
  assert.deepEqual(of('~D4:8 ~D4:8 E4:1', '~D4:8 E4:1'), [2, 2, 0, 0, 1]);
  assert.deepEqual(of('~F4:8 ~D4:8 E4:1', '~D4:8 ~F4:8 E4:1'), [3, 1, 0, 2, 2]);
  assert.deepEqual(of('~D4:8 ~F4:8 E4:1', '~D4:8 ~F4:8 E4:1'), [3, 3, 0, 0, 0]);
  assert.deepEqual(of('~D4:8 ~F4:8 E4:1', '~D4:16 ~F4:16 E4:1'), [3, 3, 0, 0, 0]); // how a grace is written makes no sound
});
