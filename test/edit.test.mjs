// Correcting in the check view: progress follows measures that move, undo puts back everything an edit touched,
// empty lines and voices, and what a reading may bring in (meter sanity, a capo).
import test from 'node:test';
import assert from 'node:assert/strict';
import { useBrowser, docsOf, waitDocs, readPhoto } from './browser.mjs';

const env = useBrowser();
const m3 = (a) => ({ v: [a, 'G3:2.'] });
const ED = {
  kind: 'piece', id: 'ed', title: 'Edits', composer: '', tempo: 90, tuning: 'std', size: 2, order: 'start', created: 3,
  lines: [
    { state: 'done', key: 1, time: '3/4', measures: [m3('B4:2.'), m3('C5:2.'), m3('D5:2.'), m3('E5:2.')] },
    { state: 'done', key: 1, measures: [m3('F#5:2.'), m3('G5:2.')] },
  ],
  notes: { '0.2-0.3': [{ q: 'q', a: 'a' }] },
};
const done = (s, at) => ({ s, p: 100, at });
const PROG = { kind: 'prog', id: 'ed', m: { '0.0': done(5, 1), '0.1': done(4, 2), '0.2': done(3, 3), '0.3': done(2, 4), '1.0': done(1, 5) }, j: { '0.2': 1 }, jp: { '0.2': 90 }, last: 5 };
const seed = [['piece-ed', ED], ['prog-ed', PROG]];

let page;
const measure = (li, mi) => page.locator('.ln').nth(li).locator('.mhit').nth(mi).dispatchEvent('click');
const edit = (label) => page.click(`#edit button:text-is("${label}")`);
const keys = (o) => Object.keys(o || {}).sort();
const got = async () => { const d = await docsOf(page); return { p: d['piece-ed'], g: d['prog-ed'] }; };

test('adding or deleting a measure keeps progress, joins and coach notes on the same music; undo puts them back', async () => {
  page = await env.open('/?mock#check-ed', { seed });
  await page.waitForSelector('.ln .sheet svg');
  await measure(0, 1);
  await page.waitForSelector('#edit #v0');
  await edit('Add measure after');
  await waitDocs(page, (d) => d['piece-ed'].lines[0].measures.length === 5 && '0.4' in d['prog-ed'].m);
  let { p, g } = await got();
  assert.deepEqual(p.lines[0].measures[2].v, ['r:2.'], 'a rest that fills 3/4');
  assert.deepEqual(keys(g.m), ['0.0', '0.1', '0.3', '0.4', '1.0']);
  assert.deepEqual([g.m['0.3'].s, g.m['0.4'].s], [3, 2]);
  assert.deepEqual(g.j, { '0.3': 1 });
  assert.deepEqual(g.jp, { '0.3': 90 });
  assert.deepEqual(keys(p.notes), ['0.3-0.4']);

  await edit('Undo');
  await waitDocs(page, (d) => d['piece-ed'].lines[0].measures.length === 4 && !('0.4' in d['prog-ed'].m));
  ({ p, g } = await got());
  assert.deepEqual(g.m, PROG.m);
  assert.deepEqual(g.j, PROG.j);
  assert.deepEqual(g.jp, PROG.jp);
  assert.deepEqual(p.notes, ED.notes);
  assert.equal(await page.isVisible('#edit'), true, 'the panel stays open after undo');

  await edit('Delete measure'); // measure 2 is still selected
  await waitDocs(page, (d) => d['piece-ed'].lines[0].measures.length === 3 && !('0.3' in d['prog-ed'].m));
  ({ p, g } = await got());
  assert.deepEqual(p.lines[0].measures.map((m) => m.v[0]), ['B4:2.', 'D5:2.', 'E5:2.']);
  assert.deepEqual(keys(g.m), ['0.0', '0.1', '0.2', '1.0']);
  assert.deepEqual([g.m['0.1'].s, g.m['0.2'].s], [3, 2], 'D and E kept their own progress');
  assert.deepEqual(g.j, { '0.1': 1 });
  assert.deepEqual(keys(p.notes), ['0.1-0.2']);
  await edit('Undo');
  await waitDocs(page, (d) => d['piece-ed'].lines[0].measures.length === 4 && d['prog-ed'].m['0.3']?.s === 2);
  assert.deepEqual((await got()).g.m, PROG.m);
  assert.deepEqual(env.errors, []);
});

test('undo after a key change puts back every line it changed, and undo can be tapped again and again', async () => {
  await measure(0, 0);
  await page.waitForSelector('#edit #f-key');
  await page.selectOption('#f-key', '3');
  await waitDocs(page, (d) => d['piece-ed'].lines.map((l) => l.key).join() === '3,3');
  await page.selectOption('#f-time', '2/4');
  await waitDocs(page, (d) => d['piece-ed'].lines[0].time === '2/4');
  await edit('Undo');
  await waitDocs(page, (d) => d['piece-ed'].lines[0].time === '3/4' && d['piece-ed'].lines[0].key === 3);
  await edit('Undo'); // no new tap needed
  await waitDocs(page, (d) => d['piece-ed'].lines.map((l) => l.key).join() === '1,1');
  assert.deepEqual(env.errors, []);
});

test('a line whose measures were all deleted keeps a way to add one', async () => {
  await measure(1, 0);
  await page.waitForSelector('#edit #v0');
  await edit('Delete measure');
  await edit('Delete measure');
  await waitDocs(page, (d) => d['piece-ed'].lines[1].measures.length === 0);
  assert.equal(await page.isVisible('#edit button:text-is("Undo")'), true, 'undo is still at hand');
  await page.locator('.ln').nth(1).locator('button:text-is("Add measure")').click();
  await waitDocs(page, (d) => d['piece-ed'].lines[1].measures.length === 1);
  assert.deepEqual((await got()).p.lines[1].measures[0].v, ['r:2.'], 'the meter in force, from line 1');
  await page.waitForSelector('#edit #v0');
  await edit('Undo');
  await waitDocs(page, (d) => d['piece-ed'].lines[1].measures.length === 0);
  await edit('Undo');
  await edit('Undo');
  await waitDocs(page, (d) => d['piece-ed'].lines[1].measures.length === 2);
  assert.deepEqual(env.errors, []);
});

test('clearing voice 1 of a measure keeps the bass in voice 2', async () => {
  await measure(0, 0);
  await page.waitForSelector('#edit #v0');
  await page.fill('#v0', '');
  await page.locator('#v0').blur();
  await waitDocs(page, (d) => d['piece-ed'].lines[0].measures[0].v[0] === '');
  assert.deepEqual((await got()).p.lines[0].measures[0].v, ['', 'G3:2.']);
  assert.equal(await page.inputValue('#v1'), 'G3:2.');
  await page.fill('#v1', '');
  await page.locator('#v1').blur();
  await waitDocs(page, (d) => d['piece-ed'].lines[0].measures[0].v.length === 0);
  assert.deepEqual(env.errors, []);
});

/* ---------- readings ---------- */

const LINE0 = { key: 1, time: '3/4', title: 'Test minuet', composer: 'Someone', tempo: 100, measures: [{ v: ['D6:4 G5:8 A5:8 B5:8 C6:8', 'G4:2.'] }, { v: ['D6:4 G5:4 G5:4', 'B4:2.'] }, { v: ['E6:4 C6:8 D6:8 E6:8 F6:8', 'C5:2 A4:4'] }, { v: ['G6:4 G5:4 G5:4', 'B4:2 r:4'] }] };
const LINE1 = [{ v: ['C6:4 D6:8 C6:8 B5:8 A5:8', 'A4:2.'] }, { v: ['B5:4 C6:8 B5:8 A5:8 G5:8', 'G4:2.'] }, { v: ['F5:4 G5:8 A5:8 B5:8 G5:8', 'D5:4 B4:4'] }, { v: ['~B5:16 A5:2.', 'D4:4 D5:4 C#5:4'], bar: '||' }];

test('a reading brings in the capo, and meters that make no sense are dropped', async () => {
  page = await env.open('/?mock', { init: () => { window.P = () => [...window.docs.values()].find((d) => d.kind === 'piece' && d.id !== 'example'); } });
  const first = { ...LINE0, capo: 2, time: '0/4', measures: [{ ...LINE0.measures[0], time: '33/4' }, { ...LINE0.measures[1], time: '32/4' }, ...LINE0.measures.slice(2)] };
  await page.evaluate((r) => { window.replies = { 0: r }; }, first);
  await readPhoto(page);
  const prompt = await page.evaluate(() => window.calls[0].prompt);
  assert.ok(prompt.includes('":|:" one repeat ends and the next starts here'));
  assert.ok(prompt.includes('"capo"'));
  const p = await page.evaluate(() => window.P());
  assert.equal(p.capo, 2);
  assert.equal(p.lines[0].time, undefined);
  assert.equal(p.lines[0].measures[0].time, undefined);
  assert.equal(p.lines[0].measures[1].time, '32/4');
  assert.deepEqual(env.errors, []);
});

test('reading a line again with a different number of measures: lined up when it can be, said when it can\'t', async () => {
  const id = await page.evaluate(() => window.P().id);
  const prog = { kind: 'prog', id, m: { '3.0': done(1, 1), '3.1': done(2, 1), '3.2': done(3, 1), '3.3': done(4, 1) }, j: {}, last: 1 };
  await page.evaluate(([id, d]) => window.remote.set('prog-' + id, d), [id, prog]);
  const readAgain = async (reply) => {
    const n = await page.evaluate(() => window.calls.length);
    await page.evaluate(([i, r]) => { window.replies = { [i]: r }; }, [n, reply]);
    await page.locator('.ln').nth(3).locator('button:has-text("Read again")').click();
    await page.waitForFunction((n) => window.calls.length > n && !document.querySelectorAll('.ln')[3].textContent.includes('Reading this line'), n);
  };
  // one measure more, in the middle: the rest is matched by its notes
  await readAgain({ key: 1, measures: [LINE1[0], LINE1[1], { v: ['C5:2.'] }, LINE1[2], LINE1[3]] });
  await waitDocs(page, (d, id) => d['prog-' + id].m['3.4']?.s === 4, id);
  assert.deepEqual(keys((await docsOf(page))['prog-' + id].m), ['3.0', '3.1', '3.3', '3.4']);
  assert.equal(await page.locator('.ln').nth(3).locator('.flag', { hasText: 'This reading has' }).count(), 0);
  // three different measures: no mapping, so progress stays and the line says so
  await readAgain({ key: 1, measures: [{ v: ['C5:2.'] }, { v: ['D5:2.'] }, { v: ['E5:2.'] }] });
  await page.locator('.ln').nth(3).locator('.flag', { hasText: 'This reading has 3 measures where the last one had 5' }).waitFor();
  assert.deepEqual(keys((await docsOf(page))['prog-' + id].m), ['3.0', '3.1', '3.3', '3.4']);
  // undo takes the reading back, and the note goes
  await page.locator('.ln').nth(3).locator('.mhit').first().dispatchEvent('click');
  await edit('Undo');
  await waitDocs(page, (d, id) => d['piece-' + id].lines[3].measures.length === 5, id);
  assert.equal(await page.locator('.ln').nth(3).locator('.flag', { hasText: 'This reading has' }).count(), 0);
  await edit('Undo'); // and the first re-reading, with its progress mapping
  await waitDocs(page, (d, id) => d['piece-' + id].lines[3].measures.length === 4 && d['prog-' + id].m['3.2']?.s === 3, id);
  assert.deepEqual(keys((await docsOf(page))['prog-' + id].m), ['3.0', '3.1', '3.2', '3.3']);
  assert.deepEqual(env.errors, []);
});

test('a capo that comes with a MusicXML import is kept on the new piece when it is 1 to 9, and left out otherwise', async () => {
  for (const [capo, want] of [[3, 3], [12, undefined], ['2', undefined], [undefined, undefined]]) {
    page = await env.open('/?mock');
    await page.waitForSelector('#list .piece');
    // fromMusicXML as it will be once it reads a capo: the real one, plus that field
    await page.route((u) => u.pathname === '/musicxml.js' && !u.search, (r) => r.fulfill({ contentType: 'text/javascript', body: `import * as R from './musicxml.js?real'; export * from './musicxml.js?real'; export const fromMusicXML = (s) => ({ ...R.fromMusicXML(s), ...(${JSON.stringify(capo ?? null)} != null && { capo: ${JSON.stringify(capo ?? null)} }) });` }));
    await page.reload();
    await page.waitForSelector('#list .piece');
    await page.setInputFiles('#xmlin', new URL('./fixtures/dance-two-parts.musicxml', import.meta.url).pathname);
    await waitDocs(page, () => [...window.docs.values()].some((d) => d.title === 'Little dance'));
    const p = Object.values(await docsOf(page)).find((d) => d.title === 'Little dance');
    assert.equal(p.capo, want, String(capo));
    assert.deepEqual(env.errors, []);
  }
});

test('the editor stops where a backup would cut: 64 measures a line, voice text, title and coach question lengths', async () => {
  const full = { ...ED, lines: [{ ...ED.lines[0], measures: [...Array(63)].map(() => m3('B4:2.')) }, ED.lines[1]] };
  page = await env.open('/?mock#check-ed', { seed: [['piece-ed', full]] });
  await page.waitForSelector('.ln .sheet svg');
  await measure(0, 0);
  assert.equal(await page.isDisabled('#edit button:text-is("Add measure after")'), false);
  await edit('Add measure after');
  await waitDocs(page, (d) => d['piece-ed'].lines[0].measures.length === 64);
  assert.equal(await page.isDisabled('#edit button:text-is("Add measure after")'), true, 'at 64 measures');
  await edit('Delete measure');
  assert.equal(await page.isDisabled('#edit button:text-is("Add measure after")'), false);
  assert.equal(await page.getAttribute('#v0', 'maxlength'), '4000');
  assert.equal(await page.getAttribute('#f-title', 'maxlength'), '80');
  assert.equal(await page.getAttribute('#f-comp', 'maxlength'), '80');
  await page.goto(page.url().replace(/#.*/, '#piece-ed'));
  await page.click('.mid button');
  assert.equal(await page.getAttribute('#ask', 'maxlength'), '500');
  assert.deepEqual(env.errors, []);
});
