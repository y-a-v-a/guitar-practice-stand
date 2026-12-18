// Backup and restore: the cleaners in backup.js, then the home view's backup file round trip, copies, replace and hostile files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tidyPiece, tidyProg, readBackup, makeBackup, tidy, blobSrc } from '../site/backup.js';
import { useBrowser, docsOf, waitDocs } from './browser.mjs';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/saved-v1.json', import.meta.url)));
const FX = FIXTURE['piece-fx1'], FXP = FIXTURE['prog-fx1'];
const file = (pieces, progs = [], extra = {}) => JSON.stringify({ app: 'guitar-practice-stand', version: 1, made: '2026-12-18T10:00:00.000Z', pieces, progs, ...extra });
const noRev = (d) => { const { rev, ...rest } = d; return rest; };

/* ---------- pure ---------- */

test('saved data passes the cleaners unchanged: fixture saved-v1.json', () => {
  assert.deepEqual(tidyPiece(FX), FX);
  assert.deepEqual(tidyProg(FXP, 'fx1'), FXP);
  const b = readBackup(file([FX], [FXP]));
  assert.deepEqual(b.pieces, [FX]);
  assert.deepEqual(b.progs.get('fx1'), FXP);
  assert.equal(b.skipped, 0);
});

test('a backup holds every piece but the example, and only their progress', () => {
  const ex = { kind: 'piece', id: 'example', example: true, lines: [] }, other = { kind: 'prog', id: 'gone1', m: {}, j: {} };
  const b = makeBackup([ex, FX], [{ kind: 'prog', id: 'example', m: {}, j: {} }, FXP, other], new Date('2026-12-18T10:00:00Z'));
  assert.deepEqual(b, { app: 'guitar-practice-stand', version: 1, made: '2026-12-18T10:00:00.000Z', pieces: [FX], progs: [FXP] });
  assert.deepEqual(readBackup(JSON.stringify(b)).pieces, [FX]);
});

test('stored lines keep an emptied voice in its place, a read line drops it', () => {
  const p = tidyPiece({ ...FX, lines: [{ state: 'done', key: 0, measures: [{ v: ['', 'C4:1'] }, { v: ['C5:1', ''] }, { v: 'D5:1' }] }] });
  assert.deepEqual(p.lines[0].measures, [{ v: ['', 'C4:1'] }, { v: ['C5:1'] }, { v: ['D5:1'] }]);
  assert.deepEqual(tidy({ key: 0, measures: [{ v: ['', 'C4:1'] }] }).measures, [{ v: ['C4:1'] }]);
});

test('unknown fields are dropped, strings clipped, sizes capped, bad values replaced', () => {
  const long = 'C5:4 '.repeat(1000), cut = [];
  const p = tidyPiece({
    kind: 'piece', id: 'abc1', title: '<b>' + 'x'.repeat(200), composer: 42, tempo: 9999, tuning: 'toString', size: 3, order: 'random', created: 'yesterday', capo: 12, evil: { a: 1 },
    lines: [...Array(300)].map(() => ({ state: 'weird', key: 99, time: '7/3', asset: '../../etc', page: -1, w: 'x', extra: 1, measures: [...Array(250)].map(() => ({ v: [...Array(9)].map(() => long), bar: '<script>', end: 3, pos: 'CV'.repeat(20), unsure: 'yes', z: 1 })), r0: { key: 'a', measures: [{ v: ['C5:4'], pos: 'II', unsure: true }], pv: 7 } })),
    notes: { '0.0-0.1': [{ q: 'Why?', a: 'Because.', x: 1 }, 'junk', { q: '', a: 'no question' }], 'constructor': [{ q: 'a', a: 'b' }], '__proto__': [{ q: 'a', a: 'b' }] },
  }, cut);
  assert.equal(p.title.length, 80);
  assert.equal(p.title.slice(0, 3), '<b>', 'markup is kept as text, it is only ever shown as text');
  assert.equal(p.composer, '');
  assert.deepEqual([p.tempo, p.tuning, p.size, p.order, p.created, p.capo, p.evil], [72, 'std', 0, 'start', 0, undefined, undefined]);
  assert.equal(p.lines.length, 200);
  const l = p.lines[0];
  assert.deepEqual(Object.keys(l).sort(), ['key', 'measures', 'r0', 'state']);
  assert.deepEqual([l.state, l.key, l.time, l.asset], ['done', 0, undefined, undefined]);
  assert.equal(l.measures.length, 200, 'a stored line may be longer than a reading after "Add measure after"');
  assert.equal(tidy({ measures: [...Array(80)].map(() => ({ v: ['C5:1'] })) }).measures.length, 20, 'a reading is not');
  assert.equal(l.measures[0].v.length, 4);
  assert.equal(l.measures[0].v[0].length, 4000, 'clipped to 4000');
  assert.equal(tidy({ measures: [{ v: [long] }] }).measures[0].v[0].length, 900, 'a reading to 900');
  assert.deepEqual(cut.slice(0, 5), ['the lines after the 200th', 'line 1: its page number', 'line 1: the measures after the 200th', 'line 1: measure 1: voices after the 4th', 'line 1: measure 1: voice text over 4000 characters'], 'what is cut is said');
  assert.ok(cut.includes('the end of a title or composer over 80 characters'));
  assert.deepEqual(Object.keys(l.measures[0]).sort(), ['pos', 'v']);
  assert.equal(l.measures[0].pos.length, 14);
  assert.deepEqual(l.r0, { key: 0, measures: [{ v: ['C5:4'] }] });
  assert.deepEqual(p.notes, { '0.0-0.1': [{ q: 'Why?', a: 'Because.' }] });
  assert.equal(Object.getPrototypeOf(p.notes), Object.prototype);
});

test('a stored line of up to 64 measures comes through whole', () => {
  const long = { ...FX, lines: [{ ...FX.lines[0], measures: [...Array(30)].map((_, i) => ({ v: [`C5:2 D5:${i % 2 ? 2 : 4}`] })) }] };
  assert.deepEqual(tidyPiece(long).lines[0].measures, long.lines[0].measures);
});

test('asset ids: any opaque id is kept, path tricks and control characters are not', () => {
  const asset = (a) => tidyPiece({ ...FX, lines: [{ ...FX.lines[0], asset: a }] }).lines[0].asset;
  for (const a of ['a0', 'f_3b9c-11.jpg', 'u1/strips/7', 'k:2~x', 'x'.repeat(300), 'é', '..a', 'a..b']) assert.equal(asset(a), a, a);
  for (const a of ['', 'x'.repeat(301), '../x', 'a/../b', './x', '/etc/passwd', '\\x', 'a b', 'a\nb', 'a\u0000', 7, null]) assert.equal(asset(a), undefined, String(a));
  assert.equal(blobSrc('a0'), '/_blob/a0');
  assert.equal(blobSrc('u1/strips/7'), '/_blob/u1/strips/7');
  assert.equal(blobSrc('a?b#c'), '/_blob/a%3Fb%23c', 'a query or fragment can\'t cut the id short');
  assert.equal(blobSrc('../x'), '');
});

test('asset ids: escaped dots and separators count as what they decode to', () => {
  const asset = (a) => tidyPiece({ ...FX, lines: [{ ...FX.lines[0], asset: a }] }).lines[0].asset;
  for (const a of ['%2e%2e/x', '%2E%2E/x', '.%2e/x', 'a/%2e%2e/b', '%2e/x', 'a%2f..%2fb', '..%2fx', '..%5cx', '%2fetc', '%5cx', '%2E%2e', 'a%00b', 'a%20b']) {
    assert.equal(asset(a), undefined, a);
    assert.equal(blobSrc(a), '', a);
  }
  for (const a of ['a%2eb', '%2e%2ex', 'x%2fy', '100%', '%zz', '%2']) assert.equal(asset(a), a, a);
  // what a URL parser makes of the old way through
  assert.equal(new URL('/_blob/%2e%2e/x', 'https://h').pathname, '/x');
});

test('crafted values that throw when turned into text are refused as not a backup, never thrown', () => {
  const evil = [
    '{"app":"guitar-practice-stand","version":1,"pieces":[{"kind":"piece","id":"a1","lines":[{"state":"done","key":0,"time":{"toString":null},"measures":[{"v":["C5:1"],"bar":{"toString":null},"time":{"toString":null}}]}],"tuning":{"toString":null}}]}',
  ];
  for (const t of evil) {
    const b = readBackup(t);
    assert.ok(!b.error, JSON.stringify(b));
    assert.deepEqual(b.pieces[0].lines[0], { state: 'done', key: 0, measures: [{ v: ['C5:1'] }] });
    assert.equal(b.pieces[0].tuning, 'std');
  }
  // whatever slips past the checks still ends as the plain refusal
  const trap = { app: 'guitar-practice-stand', get pieces() { throw new Error('boom'); } };
  assert.match(readBackup(trap).error, /not a backup/);
});

test('a backup over the caps says which piece and what would be cut; one within them says nothing', () => {
  const big = { ...FX, id: 'big1', title: 'Long study', lines: [{ ...FX.lines[0], measures: [...Array(210)].map(() => ({ v: ['C5:1'] })) }, { ...FX.lines[1], page: 12 }], notes: { all: [{ q: 'q'.repeat(600), a: 'a'.repeat(3000) }] } };
  const b = readBackup(file([FX, big], [FXP]));
  assert.equal(b.pieces.length, 2);
  assert.deepEqual(b.cuts, [{ id: 'big1', title: 'Long study', what: ['line 1: the measures after the 200th', 'line 2: its page number', 'the end of a coach question over 500 characters', 'the end of a coach answer over 2500 characters'] }]);
  assert.deepEqual(readBackup(file([FX], [FXP])).cuts, []);
  // the most the app makes passes whole: 64 measures a line, 4 voices of long text, a 500-character question
  const most = { ...FX, lines: [{ ...FX.lines[0], measures: [...Array(64)].map(() => ({ v: [...Array(4)].map(() => 'C5:32 '.repeat(600).trim()) })) }], notes: { all: [...Array(6)].map(() => ({ q: 'q'.repeat(500), a: 'a'.repeat(2500) })) } };
  const back = readBackup(file([most]));
  assert.deepEqual(back.cuts, []);
  assert.deepEqual(back.pieces[0], most);
});

test('layout epochs and join times survive a backup; anything else in them is dropped', () => {
  const g = tidyProg({ kind: 'prog', m: {}, j: { '0.1': 1 }, ja: { '0.1': 5, '0.x': 3, '0.2': 'x' }, lay: { 0: 9, a: 1, 2: 'x', '1': 4 } }, 'p');
  assert.deepEqual([g.ja, g.lay], [{ '0.1': 5 }, { 0: 9, 1: 4 }]);
  assert.deepEqual(Object.keys(tidyProg({ m: {}, j: {}, ja: {}, lay: {} }, 'p')).sort(), ['id', 'j', 'kind', 'm']);
});

test('pieces that cannot be used are left out: wrong kind, bad id, the example, no lines', () => {
  for (const bad of [null, 'x', [], { ...FX, kind: 'prog' }, { ...FX, id: 'Bad Id' }, { ...FX, id: 'a/b' }, { ...FX, id: 'example' }, { ...FX, id: 7 }, { ...FX, lines: [] }, { ...FX, lines: 'x' }, { ...FX, id: 'x'.repeat(30) }])
    assert.equal(tidyPiece(bad), null, JSON.stringify(bad)?.slice(0, 60));
  const b = readBackup(file([FX, { ...FX, title: 'twice' }, { kind: 'piece' }, 5]));
  assert.deepEqual(b.pieces.map((p) => p.title), ['Fixture waltz'], 'a repeated id is taken once');
  assert.equal(b.skipped, 3);
});

test('progress keeps measure keys and numbers only; __proto__ and friends go nowhere', () => {
  const g = tidyProg(JSON.parse('{"kind":"prog","id":"zz","m":{"__proto__":{"s":5},"constructor":{"s":5},"0.0":{"s":9,"p":"70","i":2,"d":"soon","at":5,"evil":"<x>"},"1.2":{"s":5,"p":100,"d":"2027-01-01","at":1},"0.1":"x"},"j":{"__proto__":1,"0.1":true,"1.x":1},"jp":{"0.1":80,"0.2":"80"},"last":"now","reset":3,"extra":{}}'), 'p1');
  assert.deepEqual(g, { kind: 'prog', id: 'p1', m: { '0.0': { i: 2, at: 5 }, '1.2': { s: 5, p: 100, d: '2027-01-01', at: 1 } }, j: { '0.1': 1 }, jp: { '0.1': 80 }, reset: 3 });
  assert.equal(({}).s, undefined);
  assert.equal(Object.getPrototypeOf(g.m), Object.prototype);
  assert.deepEqual(tidyProg('junk', 'p1'), { kind: 'prog', id: 'p1', m: {}, j: {} });
});

test('files that are not backups are refused with a reason, never thrown on', () => {
  const no = (x) => readBackup(x).error;
  for (const x of ['', 'not json', '[]', 'null', '42', '{"app":"other","pieces":[]}', '{"app":"guitar-practice-stand"}', '{"app":"guitar-practice-stand","pieces":{}}', { app: 'guitar-practice-stand', pieces: 'x' }, null, undefined])
    assert.match(no(x), /not a backup/, String(x));
  assert.match(no(file([], [], { version: 2 })), /newer version/);
  assert.match(no(file(Array(1001).fill(FX))), /more pieces/);
  assert.match(no('x'.repeat(3e7 + 1)), /too big/);
  const b = readBackup(file([FX], 'junk'));
  assert.equal(b.progs.size, 0);
});

/* ---------- in the browser ---------- */

const env = useBrowser();
const FILE = { name: 'guitar-stand-backup-2026-12-18.json', mimeType: 'application/json' };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const restoreFile = async (page, text) => {
  await page.click('button:text-is("Restore from a backup")');
  await page.setInputFiles('#bakin', { ...FILE, buffer: Buffer.from(text) });
};
const summary = (page) => page.locator('#keepbox p[role=status]').innerText();
const pieceDocs = async (page) => Object.values(await docsOf(page)).filter((d) => d.kind === 'piece');

test('round trip with a host: back up, wipe, restore, and everything is back', async () => {
  const seeded = { ...FX, lines: FX.lines.map((l, i) => (i ? l : { ...l, asset: 'a0', r0: { key: 1, time: '3/4', measures: l.measures.map(({ v }) => ({ v })), pv: '2026-12-18' } })) };
  let page = await env.open('/?mock', { seed: [['piece-fx1', seeded], ['prog-fx1', FXP]] });
  await page.waitForSelector('.piece:has-text("Fixture waltz")');
  await page.click('button:text-is("Back up everything")');
  assert.match(await page.innerText('#keepbox'), /1 piece with its progress[\s\S]*photos are not in it/);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('button:text-is("Download backup")')]);
  assert.equal(dl.suggestedFilename(), `guitar-stand-backup-${today()}.json`);
  const text = readFileSync(await dl.path(), 'utf8'), b = JSON.parse(text);
  assert.equal(b.app, 'guitar-practice-stand');
  assert.equal(b.version, 1);
  assert.ok(!Number.isNaN(Date.parse(b.made)));
  assert.deepEqual(b.pieces.map(noRev), [seeded], 'the example is not in it, the asset id and first reading are');
  assert.deepEqual(b.progs.map(noRev), [FXP]);

  page = await env.open('/?mock'); // fresh storage
  await page.waitForSelector('.piece:has-text("Romance")');
  await restoreFile(page, text);
  assert.equal(await summary(page), '1 piece: 1 new, 0 already here.');
  assert.equal(await pieceDocs(page).then((d) => d.length), 0, 'nothing is written before a choice');
  await page.click('#keepbox button:text-is("Add it")');
  await waitDocs(page, (d) => d['piece-fx1'] && d['prog-fx1']);
  const docs = await docsOf(page);
  assert.deepEqual(noRev(docs['piece-fx1']), seeded);
  assert.deepEqual(noRev(docs['prog-fx1']), FXP);
  assert.match(await page.innerText('#keepbox'), /1 piece added/);
  assert.match(await page.locator('.piece', { hasText: 'Fixture waltz' }).innerText(), /1 of \d+ sections learned/);
  // its photo strip isn't in this storage: the strip takes itself away instead of showing a broken image
  await page.click('.piece:has-text("Fixture waltz")');
  await page.click('button:has-text("Check or correct notes")');
  await page.waitForSelector('.ln .sheet svg');
  await page.waitForFunction(() => !document.querySelector('.strip'));
  assert.deepEqual(env.errors, []);
});

test('round trip without a host: copy the backup, wipe, paste it back, all in browser storage', async () => {
  const init = `localStorage.getItem('stand.docs') || localStorage.setItem('stand.docs', ${JSON.stringify(JSON.stringify(FIXTURE))})`;
  let page = await env.open('/', { init });
  await page.waitForSelector('.piece:has-text("Fixture waltz")');
  await page.evaluate(() => { window.copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.copied.push(t); } } }); });
  await page.click('button:text-is("Back up everything")');
  await page.click('button:text-is("Copy backup")');
  assert.match(await page.innerText('#keepbox'), /Copied\. Paste it into a file named guitar-stand-backup-/);
  const text = await page.evaluate(() => window.copied[0]);
  // copying refused: the text is shown to copy by hand
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) } }));
  await page.click('button:text-is("Copy backup")');
  const shown = JSON.parse(await page.inputValue('#bakout'));
  assert.deepEqual({ ...shown, made: 0 }, { ...JSON.parse(text), made: 0 });

  page = await env.open('/');
  await page.waitForSelector('.piece:has-text("Romance")');
  await page.click('button:text-is("Restore from a backup")');
  await page.fill('#bakpaste', text);
  await page.click('button:text-is("Read pasted text")');
  assert.equal(await summary(page), '1 piece: 1 new, 0 already here.');
  await page.click('#keepbox button:text-is("Add it")');
  const local = await page.evaluate(() => JSON.parse(localStorage.getItem('stand.docs')));
  assert.deepEqual(noRev(local['piece-fx1']), FX);
  assert.deepEqual(noRev(local['prog-fx1']), FXP);
  await page.reload();
  await page.waitForSelector('.piece:has-text("Fixture waltz")');
  assert.deepEqual(env.errors, []);
});

test('a piece already here: added as a copy, or replaced with the progress of both kept', async () => {
  const mine = { ...FX, title: 'My waltz', tempo: 60, rev: 5 }, myProg = { ...FXP, m: { ...FXP.m, '1.2': { s: 2, at: 1766000000000 } }, last: 1766000000000 };
  const page = await env.open('/?mock', { seed: [['piece-fx1', mine], ['prog-fx1', myProg]] });
  await page.waitForSelector('.piece:has-text("My waltz")');
  const text = file([FX, { ...FX, id: 'other1', title: 'Second' }], [FXP]);

  await restoreFile(page, text);
  assert.equal(await summary(page), '2 pieces: 1 new, 1 already here.');
  await page.click('#keepbox button:text-is("Add as copies")');
  await waitDocs(page, (d) => Object.values(d).filter((x) => x.kind === 'piece').length === 3);
  let docs = await docsOf(page);
  assert.deepEqual(noRev(docs['piece-fx1']), noRev(mine), 'the piece here is left alone');
  assert.deepEqual(noRev(docs['prog-fx1']), myProg);
  const copy = Object.values(docs).find((d) => d.title === 'Fixture waltz (copy)');
  assert.ok(copy && copy.id !== 'fx1');
  assert.deepEqual(noRev({ ...copy, id: 'fx1', title: FX.title }), FX);
  assert.deepEqual(noRev(docs['prog-' + copy.id]), { ...FXP, id: copy.id });
  assert.equal(docs['piece-other1'].title, 'Second', 'a new id keeps its id');
  await page.waitForSelector('.piece:has-text("Fixture waltz (copy)")');

  await restoreFile(page, file([FX], [FXP]));
  assert.equal(await summary(page), '1 piece: 0 new, 1 already here.');
  await page.click('#keepbox button:text-is("Replace the ones already here")');
  await waitDocs(page, (d) => d['piece-fx1'].title === 'Fixture waltz' && d['prog-fx1'].m['1.2']);
  docs = await docsOf(page);
  assert.deepEqual(noRev(docs['piece-fx1']), FX);
  assert.ok(docs['piece-fx1'].rev > 5);
  assert.deepEqual(docs['prog-fx1'].m, { ...FXP.m, '1.2': { s: 2, at: 1766000000000 } }, 'progress is merged, not replaced');
  assert.match(await page.innerText('#keepbox'), /1 piece replaced/);
  await page.waitForSelector('.piece:has-text("Fixture waltz")');
  assert.equal(await page.locator('.piece:has-text("My waltz")').count(), 0);
  assert.deepEqual(env.errors, []);
});

test('hostile and broken files are refused or cleaned, and nothing runs', async () => {
  const page = await env.open('/?mock');
  await page.waitForSelector('.piece:has-text("Romance")');
  for (const [text, want] of [['not json at all', /not a backup/], ['{"app":"something else","pieces":[]}', /not a backup/], [file([], [], { version: 9 }), /newer version/], [file(Array(5000).fill(FX)), /more pieces/], [file([{ kind: 'piece', id: 'x' }]), /None of the pieces in that backup could be used/], [file([]), /no pieces/]]) {
    await restoreFile(page, text);
    await page.waitForSelector('#bakmsg:not([hidden])');
    assert.match(await page.innerText('#bakmsg'), want);
  }
  assert.equal((await pieceDocs(page)).length, 0);

  const evil = { ...FX, id: 'evil1', title: '<img src=x onerror="window.pwned=1">', composer: '<script>window.pwned=2</script>', lines: [...FX.lines, ...Array(400).fill(FX.lines[0])] };
  const prog = JSON.parse(`{"kind":"prog","id":"evil1","m":{"__proto__":{"s":5,"polluted":1},"0.0":{"s":1,"at":1}},"j":{"__proto__":1}}`);
  await restoreFile(page, file([evil], [prog]));
  await page.click('#keepbox button:text-is("Add it")');
  await waitDocs(page, (d) => d['piece-evil1'] && d['prog-evil1']);
  const docs = await docsOf(page);
  assert.equal(docs['piece-evil1'].lines.length, 200);
  assert.deepEqual(docs['prog-evil1'].m, { '0.0': { s: 1, at: 1 } });
  const card = page.locator('.piece', { hasText: '<img src=x' });
  await card.waitFor();
  assert.match(await card.innerText(), /<script>window\.pwned=2<\/script>/, 'shown as text');
  assert.equal(await page.locator('#list img').count(), 0);
  assert.deepEqual(await page.evaluate(() => [window.pwned, ({}).polluted, ({}).s]), [undefined, undefined, undefined]);
  await card.click();
  await page.waitForSelector('.rosbox');
  assert.equal(await page.innerText('#main h1'), evil.title);
  assert.deepEqual(env.errors, []);
});

test('the backup and restore panels fit at 320 px', async () => {
  const page = await env.open('/?mock', { width: 320, seed: [['piece-fx1', FX], ['prog-fx1', FXP]] });
  await page.waitForSelector('.piece:has-text("Fixture waltz")');
  const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await page.click('button:text-is("Back up everything")');
  await fits();
  await restoreFile(page, file([FX], [FXP]));
  await page.waitForSelector('#keepbox button:text-is("Replace the ones already here")');
  await fits();
  assert.deepEqual(env.errors, []);
});

test('copies are numbered: a second "Add as copies" gives "(copy 2)"', async () => {
  const page = await env.open('/?mock', { seed: [['piece-fx1', FX], ['prog-fx1', FXP]] });
  await page.waitForSelector('.piece:has-text("Fixture waltz")');
  for (const n of [2, 3]) {
    await restoreFile(page, file([FX], [FXP]));
    await page.click('#keepbox button:text-is("Add as copies")');
    await waitDocs(page, (d, n) => Object.values(d).filter((x) => x.kind === 'piece').length === n, n);
  }
  const titles = (await pieceDocs(page)).map((p) => p.title).sort();
  assert.deepEqual(titles, ['Fixture waltz', 'Fixture waltz (copy 2)', 'Fixture waltz (copy)']);
  assert.deepEqual(env.errors, []);
});

test('Replace after a reset here: the backup\'s progress counts; a line whose measures changed takes the backup\'s', async () => {
  const reset = 1766500000000; // after every mark in the backup
  const mine = { ...FX, lines: [{ ...FX.lines[0], measures: [...FX.lines[0].measures, { v: ['D5:2.'] }] }, FX.lines[1]] };
  const myProg = { kind: 'prog', id: 'fx1', m: { '0.5': { s: 2, at: reset + 10 }, '1.0': { s: 1, at: reset + 20 } }, j: {}, reset, last: reset + 20 };
  const page = await env.open('/?mock', { seed: [['piece-fx1', mine], ['prog-fx1', myProg]] });
  await page.waitForSelector('.piece:has-text("Fixture waltz")');
  await restoreFile(page, file([FX], [{ ...FXP, m: { ...FXP.m, '1.1': { s: 3, at: 5 } } }]));
  await page.waitForSelector('#keepbox p:has-text("also from before a reset here")');
  await page.click('#keepbox button:text-is("Replace the ones already here")');
  await waitDocs(page, (d) => d['piece-fx1'].lines[0].measures.length === 5 && d['prog-fx1'].m['0.0']);
  const g = (await docsOf(page))['prog-fx1'];
  assert.deepEqual(Object.keys(g.m).sort(), ['0.0', '0.1', '0.2', '0.3', '0.4', '1.0', '1.1'], 'line 1 is the backup\'s, line 2 has both');
  assert.deepEqual([g.m['0.0'].s, g.m['0.3'].s, g.m['1.0'].s, g.m['1.1'].s], [5, 4, 1, 3]);
  assert.ok(Object.values(g.m).every((v) => v.at > reset));
  assert.equal(g.reset, reset);
  assert.deepEqual(g.jp, { '0.3': 80 });
  // the merge with the stored copy keeps them
  await page.evaluate(() => window.remote.set('other', { kind: 'other' }));
  await page.waitForTimeout(700);
  assert.equal(Object.keys((await docsOf(page))['prog-fx1'].m).length, 7);
  assert.deepEqual(env.errors, []);
});

test('a backup over the caps is said before anything is written; one that is not over them says nothing', async () => {
  const page = await env.open('/?mock', { seed: [['piece-fx1', FX], ['prog-fx1', FXP]] });
  await page.waitForSelector('.piece:has-text("Fixture waltz")');
  const big = { ...FX, title: 'Long waltz', lines: [{ ...FX.lines[0], measures: [...Array(205)].map(() => ({ v: ['C5:1'] })) }, FX.lines[1]] };
  await restoreFile(page, file([big], [FXP]));
  await page.waitForSelector('#bakcut');
  assert.match(await page.innerText('#bakcut'), /cut short[\s\S]*Long waltz: line 1: the measures after the 200th\./);
  assert.equal((await docsOf(page))['piece-fx1'].title, 'Fixture waltz', 'nothing written yet');
  await page.click('#keepbox button:text-is("Cancel")');
  await restoreFile(page, file([FX], [FXP]));
  await page.waitForSelector('#keepbox button:text-is("Replace the ones already here")');
  assert.equal(await page.locator('#bakcut').count(), 0);
  // a crafted value that would throw is refused like any other non-backup, or cleaned
  await restoreFile(page, '{"app":"guitar-practice-stand","version":1,"pieces":[{"kind":"piece","id":"c1","title":"Crafted","lines":[{"state":"done","key":0,"measures":[{"v":["C5:1"],"bar":{"toString":null},"time":{"toString":null}}]}]}]}');
  assert.equal(await summary(page), '1 piece: 1 new, 0 already here.');
  assert.deepEqual(env.errors, []);
});
