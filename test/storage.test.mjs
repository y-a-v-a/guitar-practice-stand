// Storage: Setup fields, progress across changes, reset and delete, reloads, the saved-data fixture, no-host mode.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../site/music.js';
import { useBrowser, docsOf, waitDocs, openExample, readPhoto } from './browser.mjs';

const env = useBrowser();
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/saved-v1.json', import.meta.url)));
const TODAY = new Date('2026-12-18T10:00:00');

const toPractice = async (page, sel) => { await page.click(sel); await page.waitForSelector('#bar'); };
const toPiece = async (page, sel = '#back') => { await page.click(sel); await page.waitForSelector('.rosbox'); };
const toHome = async (page) => { await page.evaluate(() => { location.hash = 'library'; }); await page.waitForSelector('#home:not([hidden])'); };
const setField = async (page, sel, value) => {
  if (await page.evaluate((s) => document.querySelector(s).tagName, sel) === 'SELECT') await page.selectOption(sel, value);
  else { await page.fill(sel, value); await page.dispatchEvent(sel, 'change'); }
};
// "All sections" rows: [name, status line]
const sectionRows = async (page) => (await page.locator('.task').allInnerTexts()).map((t) => t.split('\n')).filter(([n]) => /^(Measures? |Pickup)/.test(n));
const sectionCount = (page) => page.locator('.rosbox .wd').count();

// the example piece as app.js builds it, to work out what its sections should be
const arp = (mel, b, g, bass) => ({ v: [mel.split(' ').map((n) => `${n}!a:8t ${b}!m:8t ${g}!i:8t`).join(' '), bass + '!p:2.'] });
const EXAMPLE_LINES = [
  { key: 1, time: '3/4', measures: [arp('B5 B5 B5', 'B4', 'G4', 'E3'), arp('B5 A5 G5', 'B4', 'G4', 'E3'), arp('G5 F5 E5', 'B4', 'G4', 'E3'), arp('E5 G5 B5', 'B4', 'G4', 'E3')] },
  { key: 1, measures: [arp('E6 E6 E6', 'B4', 'G4', 'E3'), arp('E6 D6 C6', 'B4', 'G4', 'E3'), { ...arp('C6 B5 A5', 'E5', 'C5', 'A3'), pos: 'CV' }, { ...arp('A5 B5 C6', 'E5', 'C5', 'A3'), bar: '||' }] },
];
const secsOf = (lines, size) => M.sections(M.assignTab(M.resolve(lines)), size);

test('every Setup field is saved, and survives going home, coming back and reloading', async () => {
  const page = await env.open('/?mock&persist');
  await openExample(page);
  assert.equal(await sectionCount(page), 4);
  await setField(page, '#s-tempo', '96');
  await waitDocs(page, (d) => d['piece-example']?.tempo === 96);
  await setField(page, '#s-tempo', '300'); // out of range: refused, the field goes back
  assert.equal(await page.inputValue('#s-tempo'), '96');
  await setField(page, '#s-tempo', '5');
  assert.equal(await page.inputValue('#s-tempo'), '96');
  await setField(page, '#s-tune', 'dropD');
  await waitDocs(page, (d) => d['piece-example'].tuning === 'dropD');
  await setField(page, '#s-size', '1');
  await waitDocs(page, (d) => d['piece-example'].size === 1);
  assert.equal(await sectionCount(page), 8);
  await setField(page, '#s-order', 'hard');
  await waitDocs(page, (d) => d['piece-example'].order === 'hard');
  assert.equal((await docsOf(page))['piece-example'].tempo, 96, 'the refused tempos were not saved');

  const check = async () => {
    assert.equal(await page.inputValue('#s-tempo'), '96');
    assert.equal(await page.inputValue('#s-tune'), 'dropD');
    assert.equal(await page.inputValue('#s-size'), '1');
    assert.equal(await page.inputValue('#s-order'), 'hard');
    assert.equal(await sectionCount(page), 8);
  };
  await page.click('#back');
  await page.waitForSelector('#home:not([hidden])');
  await openExample(page);
  await check();
  await page.reload();
  // the built-in example shows first; the saved copy replaces it once storage has answered
  await page.waitForFunction(() => document.querySelector('#s-tempo')?.value === '96');
  await check();
  // the tuning reaches the tab: in drop D the open-E bass is played at the 2nd fret
  await toPractice(page, '.mid button');
  await page.click('.seg[aria-label="Show"] button:has-text("Tab")');
  assert.ok((await page.locator('.sheet .fret').allTextContents()).includes('2'));
  assert.deepEqual(env.errors, []);
});

test('changing the section length keeps the progress of each measure', async () => {
  const far = '2027-02-01', done = { s: 5, p: 100, i: 1, d: far, at: 1 };
  const prog = { kind: 'prog', id: 'example', m: { '0.0': done, '0.1': done }, j: {}, last: 1 };
  const page = await env.open('/?mock', { seed: [['prog-example', prog]] });
  await page.clock.setFixedTime(TODAY);
  await openExample(page);
  const status = async () => (await sectionRows(page)).map(([n, s]) => `${n}: ${/^(Learned|Not started)/.exec(s)?.[0] || s}`);
  assert.deepEqual((await status()).slice(0, 2), ['Measures 1–2: Learned', 'Measures 3–4: Not started']);
  await setField(page, '#s-size', '1');
  await page.waitForFunction(() => document.querySelectorAll('.rosbox .wd').length === 8);
  assert.deepEqual((await status()).slice(0, 3), ['Measure 1: Learned', 'Measure 2: Learned', 'Measure 3: Not started']);
  await setField(page, '#s-size', '4');
  await page.waitForFunction(() => document.querySelectorAll('.rosbox .wd').length === 2);
  assert.deepEqual(await status(), ['Measures 1–4: Not started', 'Measures 5–8: Not started']);
  await setField(page, '#s-size', '2');
  await page.waitForFunction(() => document.querySelectorAll('.rosbox .wd').length === 4);
  assert.deepEqual((await status())[0], 'Measures 1–2: Learned');
  await waitDocs(page, (d) => d['piece-example']?.size === 2);
  assert.deepEqual((await docsOf(page))['prog-example'].m, prog.m);
  assert.deepEqual(env.errors, []);
});

test('"Hardest first" starts with the hardest section', async () => {
  const secs = secsOf(EXAMPLE_LINES, 2), hardest = [...secs].sort((a, b) => b.hard - a.hard)[0];
  assert.notEqual(hardest.i, 0, 'the example has a harder section than the first');
  const page = await env.open();
  await openExample(page);
  const start = async () => (await page.locator('.task b').allInnerTexts()).find((t) => t.startsWith('Start '));
  assert.equal(await start(), 'Start ' + secs[0].name.toLowerCase());
  await setField(page, '#s-order', 'hard');
  await page.waitForFunction((n) => [...document.querySelectorAll('.task b')].some((b) => b.textContent === n), 'Start ' + hardest.name.toLowerCase());
  assert.equal(await page.innerText('.mid span'), hardest.name);
});

test('Reset progress needs a second click within 4 seconds, then blanks the stored progress', async () => {
  const done = { s: 5, p: 100, i: 1, d: '2099-01-01', at: 1 };
  const page = await env.open('/?mock', { clock: TODAY, seed: [['prog-example', { kind: 'prog', id: 'example', m: { '0.0': done, '0.1': done }, j: {}, last: 1 }]] });
  await openExample(page);
  const reset = page.locator('#main button', { hasText: /^Reset/ });
  assert.equal(await page.locator('#main button:has-text("Delete piece")').count(), 0, 'the example cannot be deleted');
  await reset.click();
  assert.equal(await reset.innerText(), 'Reset all progress?');
  await page.clock.fastForward(4100);
  assert.equal(await reset.innerText(), 'Reset progress');
  await reset.click(); // arms again, does not reset
  assert.equal(await reset.innerText(), 'Reset all progress?');
  await page.clock.fastForward(1000);
  assert.equal((await docsOf(page))['prog-example'].m['0.0'].s, 5);
  assert.match((await sectionRows(page))[0][1], /^Learned/);
  await reset.click();
  await page.clock.fastForward(700); // past the save debounce
  await waitDocs(page, (d) => Object.keys(d['prog-example'].m).length === 0);
  assert.ok((await sectionRows(page)).every(([, s]) => s.startsWith('Not started')));
  assert.deepEqual(env.errors, []);
});

const PIECE = {
  kind: 'piece', id: 'del1', title: 'To be deleted', composer: 'Nobody', tempo: 80, tuning: 'std', size: 0, order: 'start', created: 7,
  lines: [{ state: 'done', key: 0, time: '4/4', measures: [{ v: ['C5:4 D5:4 E5:4 F5:4'] }, { v: ['G5:1'] }] }],
};

test('Delete piece needs a second click, then removes the piece and its progress from storage', async () => {
  const page = await env.open('/?mock#piece-del1', { clock: TODAY, seed: [['piece-del1', PIECE], ['prog-del1', { kind: 'prog', id: 'del1', m: { '0.0': { s: 2, at: 1 } }, j: {} }]] });
  await page.waitForSelector('.rosbox');
  const del = page.locator('#main button', { hasText: /^Delete/ });
  await del.click();
  assert.equal(await del.innerText(), 'Delete for good?');
  await page.clock.fastForward(4100);
  assert.equal(await del.innerText(), 'Delete piece');
  assert.ok('piece-del1' in await docsOf(page));
  await del.click();
  await del.click();
  await page.waitForSelector('#home:not([hidden])');
  await waitDocs(page, (d) => !('piece-del1' in d) && !('prog-del1' in d));
  assert.equal(await page.locator('.piece:has-text("To be deleted")').count(), 0);
  assert.equal(await page.locator('.piece:has-text("Romance")').count(), 1);
  assert.deepEqual(env.errors, []);
});

test('a read piece and progress load again after a reload', async () => {
  const page = await env.open('/?mock&persist');
  await readPhoto(page);
  await toHome(page);
  await openExample(page);
  await toPractice(page, '.mid button');
  await page.click('#bar button:has-text("I know how it goes")');
  await waitDocs(page, (d) => d['prog-example']?.m['0.0']?.s === 1);
  await page.reload();
  await toHome(page);
  await page.waitForSelector('.piece:has-text("Test minuet")');
  await openExample(page);
  assert.match((await sectionRows(page))[0][1], /^Next step: find/);
  await page.click('#back');
  await page.waitForSelector('#home:not([hidden])');
  await page.click('.piece:has-text("Test minuet")');
  await page.waitForSelector('.rosbox');
  assert.equal(await page.innerText('#main h1'), 'Test minuet');
  assert.match(await page.innerText('#main'), /look(s)? misread/); // the short bass and the unsure measure are still flagged
  assert.deepEqual(env.errors, []);
});

/* ---------- the saved-data fixture: data saved by today's version must keep loading ---------- */

const FX = FIXTURE['piece-fx1'], FXP = FIXTURE['prog-fx1'];
const fxSecs = secsOf(FX.lines, FX.size);

async function checkFixture(page, coach = true) {
  await toHome(page);
  const card = page.locator('.piece', { hasText: 'Fixture waltz' });
  await card.waitFor();
  assert.match(await card.innerText(), new RegExp(`1 of ${fxSecs.length} sections learned`));
  await card.click();
  await page.waitForSelector('.rosbox');
  assert.equal(await page.innerText('#main h1'), 'Fixture waltz');
  assert.deepEqual((await sectionRows(page)).map(([n]) => n), fxSecs.map((s) => s.name));
  const st = (await sectionRows(page)).map(([, s]) => s);
  assert.match(st[0], /^Learned, refresh/);
  assert.match(st[1], /^At 70% of tempo/);
  assert.match(st[2], /^Not started/);
  assert.match(await page.innerText('#main'), /1 measure looks misread/); // the unsure one
  const tasks = await page.locator('.task b').allInnerTexts();
  assert.equal(tasks[0], 'Continue ' + fxSecs[1].name.toLowerCase());
  assert.ok(tasks.includes('Start ' + fxSecs[2].name.toLowerCase()));

  // the first section: notation and tab draw, the saved coach answer is shown again
  await toPractice(page, `.task:has-text("${fxSecs[0].name}")`);
  assert.ok((await page.locator('.sheet svg .vf-stavenote').count()) > 0);
  assert.ok((await page.locator('.sheet .fret').count()) > 0);
  if (coach) assert.match(await page.innerText('.ans'), /What is hard here\?[\s\S]*tied D/);
  else assert.equal(await page.locator('#ask').count(), 0, 'no coach without Claude');
  // the second section picks up at its saved tempo
  await page.click('button[aria-label="Next section"]');
  assert.equal(await page.innerText('.steps [aria-current]'), 'Tempo');
  assert.match(await page.innerText('#tempo'), /70%/);
  // and the check view draws both lines
  await page.click('#main button:has-text("Something wrong?")');
  await page.waitForSelector('.ln');
  await page.waitForFunction(() => document.querySelectorAll('.ln .sheet svg').length === 2);
  assert.match(await page.innerText('#main'), /hard to read in the photo/);
}

// every key of the original document is still there with the same value, except the ones named
function keepsAll(orig, now, skip = [], path = '') {
  for (const [k, v] of Object.entries(orig)) {
    const p = path ? path + '.' + k : k;
    if (skip.includes(p)) { assert.ok(k in now, `${p} is gone`); continue; }
    assert.ok(now && k in now, `${p} is gone`);
    if (v && typeof v === 'object') keepsAll(v, now[k], skip, p);
    else assert.deepEqual(now[k], v, `${p} changed`);
  }
}

test('saved data from this version loads and renders: fixture saved-v1.json', async () => {
  const page = await env.open('/?mock', { seed: Object.entries(FIXTURE) });
  await page.clock.setFixedTime(TODAY);
  await checkFixture(page);
  assert.deepEqual(env.errors, []);
});

test('saving after a change keeps every key of the fixture documents', async () => {
  const page = await env.open('/?mock#piece-fx1', { seed: Object.entries(FIXTURE) });
  await page.clock.setFixedTime(TODAY);
  await page.waitForSelector('#s-tempo');
  await setField(page, '#s-tempo', '92');
  await waitDocs(page, (d) => d['piece-fx1'].tempo === 92);
  keepsAll(FX, (await docsOf(page))['piece-fx1'], ['tempo']);
  await toPractice(page, `.task:has-text("Start ${fxSecs[2].name.toLowerCase()}")`);
  await page.click('#bar button:has-text("I know how it goes")');
  const first = fxSecs[2].ms.find((m) => !m.pickup).id;
  await waitDocs(page, (d, id) => d['prog-fx1'].m[id]?.s === 1, first);
  keepsAll(FXP, (await docsOf(page))['prog-fx1'], ['last']);
  assert.deepEqual(env.errors, []);
});

test('the fixture also loads from browser storage when there is no host', async () => {
  const docs = Object.fromEntries(Object.entries(FIXTURE));
  const page = await env.open('/', { init: `localStorage.setItem('stand.docs', ${JSON.stringify(JSON.stringify(docs))})` });
  await page.clock.setFixedTime(TODAY);
  await page.waitForSelector('#noread:not([hidden])');
  await checkFixture(page, false);
  assert.deepEqual(env.errors, []);
});

/* ---------- without a host, and when storage fails ---------- */

test('without a host, progress and settings stay in localStorage and come back after a reload', async () => {
  const page = await env.open('/');
  await page.waitForSelector('#noread:not([hidden])');
  assert.equal(await page.innerText('#saved'), 'Progress is kept in this browser only.');
  await openExample(page);
  await setField(page, '#s-tempo', '70');
  await toPractice(page, '.mid button');
  await page.click('#bar button:has-text("I know how it goes")');
  const local = () => page.evaluate(() => JSON.parse(localStorage.getItem('stand.docs')));
  assert.equal((await local())['prog-example'].m['0.0'].s, 1);
  assert.equal((await local())['piece-example'].tempo, 70);
  assert.equal(await page.evaluate(() => window.docs), undefined);
  await page.reload();
  await toHome(page);
  await openExample(page);
  assert.equal(await page.inputValue('#s-tempo'), '70');
  assert.match((await sectionRows(page))[0][1], /^Next step: find/);
  assert.deepEqual(env.errors, []);
});

test('with a host but no database, the browser keeps the progress', async () => {
  const page = await env.open('/?mock&nohost=db');
  await page.waitForFunction(() => document.getElementById('saved').textContent === 'Progress is kept in this browser only.');
  await openExample(page);
  await toPractice(page, '.mid button');
  await page.click('#bar button:has-text("I know how it goes")');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('stand.docs'))['prog-example'].m['0.0'].s), 1);
  assert.equal(await page.evaluate(() => window.docs.size), 0);
});

test('a full storage is reported', async () => {
  const page = await env.open();
  await openExample(page);
  await page.evaluate(() => { window.saveFail = 'quota_exceeded'; });
  await setField(page, '#s-tempo', '77');
  await page.waitForFunction(() => /Storage is full/.test(document.getElementById('saved').textContent));
  assert.equal((await docsOf(page))['piece-example'], undefined);
  assert.deepEqual(env.errors, []);
});

test('a full-storage message goes away once saving works again', { todo: 'bug: saved() is only ever called with an error, so "Storage is full…" stays on the home page after later saves succeed' }, async () => {
  const page = await env.open();
  await openExample(page);
  await page.evaluate(() => { window.saveFail = 'quota_exceeded'; });
  await setField(page, '#s-tempo', '77');
  await page.waitForFunction(() => /Storage is full/.test(document.getElementById('saved').textContent));
  await page.evaluate(() => { window.saveFail = null; });
  await setField(page, '#s-tempo', '78');
  await waitDocs(page, (d) => d['piece-example']?.tempo === 78);
  assert.equal(await page.evaluate(() => document.getElementById('saved').textContent), '');
});

test('a change made just before the page goes away is not lost', { todo: 'bug: saves wait 600 ms and nothing flushes them on pagehide/visibilitychange, so a reload or app switch right after a tap drops it' }, async () => {
  const page = await env.open('/?mock&persist');
  await openExample(page);
  await page.waitForFunction(() => document.getElementById('home').hidden);
  await setField(page, '#s-tempo', '70');
  await page.reload();
  assert.equal(await page.evaluate(() => window.docs.get('piece-example')?.tempo), 70);
});

test('without a host, deleting a piece removes it from browser storage', async () => {
  const init = `localStorage.getItem('stand.docs') || localStorage.setItem('stand.docs', ${JSON.stringify(JSON.stringify(FIXTURE))})`;
  const page = await env.open('/#piece-fx1', { init });
  await page.waitForSelector('.rosbox');
  const del = page.locator('#main button', { hasText: /^Delete/ });
  await del.click();
  await del.click();
  await page.waitForSelector('#home:not([hidden])');
  assert.deepEqual(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('stand.docs')))), []);
  await page.reload();
  await page.waitForSelector('#home:not([hidden]) .piece');
  assert.equal(await page.locator('.piece:has-text("Fixture waltz")').count(), 0);
  assert.deepEqual(env.errors, []);
});
