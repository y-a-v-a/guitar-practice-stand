// Data safety: deleted pieces stay deleted, nothing is lost when the page goes away, two devices, failed uploads, full browser storage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { useBrowser, docsOf, waitDocs, openExample, bar, PHOTO } from './browser.mjs';
import { canon } from '../site/progress.js';

const env = useBrowser();
const P = () => { window.P = () => [...(window.docs?.values() || [])].find((d) => d.kind === 'piece' && d.id !== 'example'); };
const TWO = {
  kind: 'piece', id: 'two', title: 'Two devices', composer: '', tempo: 80, tuning: 'std', size: 1, order: 'start', created: 9,
  lines: [{ state: 'done', key: 0, time: '4/4', measures: [{ v: ['C5:4 D5:4 E5:4 F5:4'] }, { v: ['G5:4 A5:4 B5:4 C6:4'] }, { v: ['C6:4 B5:4 A5:4 G5:4'] }, { v: ['F5:4 E5:4 D5:4 C5:4'], bar: '|]' }] }],
};
const progSeed = (id, m, extra = {}) => ['prog-' + id, { kind: 'prog', id, m, j: {}, last: 1, ...extra }];
const setField = async (page, sel, value) => { await page.fill(sel, value); await page.dispatchEvent(sel, 'change'); };
// let every timer that is due run: reading, the save debounce, retries
const settle = async (page, ms = 6000) => { for (let i = 0; i < 6; i++) { await page.clock.fastForward(ms / 6); await page.waitForTimeout(20); } };

/* ---------- deleted pieces ---------- */

test('a piece deleted while its lines are still being read stays deleted, and no more lines are sent', async () => {
  const page = await env.open('/?mock', { clock: Date.now(), init: P });
  await page.evaluate(() => { window.readDelay = 400; });
  await page.waitForSelector('#list .piece');
  await page.setInputFiles('#pick', PHOTO);
  await page.waitForSelector('.band');
  await page.click('button.go');
  await page.waitForSelector('button:has-text("Start practicing")');
  const id = await page.evaluate(() => location.hash.slice('#check-'.length));
  await page.click('button:has-text("Start practicing")');
  const del = page.locator('#main button', { hasText: /^Delete/ });
  await del.click();
  await del.click();
  await page.waitForSelector('#home:not([hidden])');
  const sent = await page.evaluate(() => window.calls.length);
  await settle(page);
  assert.equal(await page.evaluate(() => window.calls.length), sent, 'reading stopped');
  const docs = await docsOf(page);
  assert.ok(!('piece-' + id in docs) && !('prog-' + id in docs), 'the piece did not come back in storage');
  assert.equal(await page.locator('.piece:has-text("Test minuet"), .piece:has-text("Untitled")').count(), 0);
  assert.deepEqual(env.errors, []);
});

test('leaving the practice view stops a coach question, so a deleted piece is not brought back by its answer', async () => {
  const page = await env.open('/?mock#piece-two', { clock: Date.now(), seed: [['piece-two', TWO]] });
  await page.waitForSelector('.mid button');
  await page.click('.mid button');
  await page.evaluate(() => { window.coachDelay = 2000; });
  await page.click('button:text-is("What is hard here?")');
  await page.waitForSelector('.ans button:has-text("Stop")');
  await page.click('#back');
  await page.waitForSelector('.rosbox');
  const del = page.locator('#main button', { hasText: /^Delete/ });
  await del.click();
  await del.click();
  await page.waitForSelector('#home:not([hidden])');
  await settle(page);
  assert.ok(!('piece-two' in await docsOf(page)));
  // and on a piece that stays, an answer that arrives after leaving is not stored either
  await page.locator('.piece', { hasText: 'Romance' }).click();
  await page.click('.mid button');
  await page.click('button:text-is("What is hard here?")');
  await page.click('#back');
  await settle(page);
  assert.equal((await docsOf(page))['piece-example']?.notes, undefined);
  assert.deepEqual(env.errors, []);
});

/* ---------- the page goes away ---------- */

test('a write still on its way when the page closes is kept in the browser and sent again on the next start', async () => {
  const page = await env.open('/?mock&persist');
  await openExample(page);
  await page.evaluate(() => { window.saveDelay = 60000; }); // the write never lands before the reload
  await setField(page, '#s-tempo', '71');
  await page.reload();
  await page.waitForFunction(() => window.docs.get('piece-example')?.tempo === 71);
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem('stand.journal')), null, { timeout: 5000 }); // cleared once stored
  await page.evaluate(() => { location.hash = 'piece-example'; });
  await page.waitForFunction(() => document.querySelector('#s-tempo')?.value === '71');
  assert.deepEqual(env.errors, []);
});

test('the journal: an older piece loses to the stored one, progress is merged, another viewer\'s is left alone', async () => {
  const stored = { ...TWO, title: 'Stored', rev: 200 };
  const journal = { uid: 'u1', docs: { 'piece-two': { ...TWO, title: 'Journaled', rev: 100 }, 'prog-two': { kind: 'prog', id: 'two', m: { '0.1': { s: 2, at: 50 } }, j: {}, last: 50, rev: 50 } } };
  const other = { uid: 'someone else', docs: { 'piece-zz': { ...TWO, id: 'zz', title: 'Not mine' } } };
  const page = await env.open('/?mock', { seed: [['piece-two', stored], progSeed('two', { '0.0': { s: 5, at: 40 } })], init: `localStorage.setItem('stand.journal', ${JSON.stringify(JSON.stringify(journal))})` });
  await waitDocs(page, (d) => d['prog-two'].m['0.1']?.s === 2);
  const d = await docsOf(page);
  assert.equal(d['piece-two'].title, 'Stored');
  assert.deepEqual(Object.keys(d['prog-two'].m).sort(), ['0.0', '0.1']);
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem('stand.journal')));

  const page2 = await env.open('/?mock', { init: `localStorage.setItem('stand.journal', ${JSON.stringify(JSON.stringify(other))})` });
  await page2.waitForSelector('#list .piece');
  assert.equal(await page2.locator('.piece:has-text("Not mine")').count(), 0);
  assert.equal(JSON.parse(await page2.evaluate(() => localStorage.getItem('stand.journal'))).uid, 'someone else');
  assert.deepEqual(env.errors, []);
});

test('hiding the page writes at once instead of after the debounce', async () => {
  const page = await env.open('/?mock', { clock: Date.now() });
  await page.waitForFunction(() => document.querySelector('#list .piece') && !document.getElementById('list').textContent.includes('Loading'));
  await openExample(page);
  await page.clock.pauseAt(Date.now() + 1000);
  await setField(page, '#s-tempo', '73');
  assert.equal((await docsOf(page))['piece-example'], undefined, 'still waiting for the debounce');
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); });
  assert.equal(await page.evaluate(() => window.docs.get('piece-example')?.tempo), 73); // the clock is paused: no timer has run
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('stand.journal'))), null, 'the journal is cleared once the write is acknowledged');
});

/* ---------- two devices ---------- */

test('own writes coming back with their keys in another order are not taken for a change', async () => {
  const page = await env.open('/?mock', { init: () => { window.shuffle = true; } });
  await openExample(page);
  await page.click('.mid button');
  await page.click('.steps button:has-text("Tempo")');
  await bar(page, 'Clean');
  await waitDocs(page, (d) => d['prog-example']?.m['0.0']?.p === 70);
  await page.click('#back');
  await setField(page, '#s-tempo', '90');
  await waitDocs(page, (d) => d['piece-example']?.tempo === 90);
  const revs = async () => Object.values(await docsOf(page)).filter((d) => d.kind !== 'other').map((d) => d.rev).join();
  const was = await revs();
  await page.evaluate(() => { window.node = document.querySelector('.rosbox'); window.remote.set('other', { kind: 'other' }); }); // a later snapshot hands both docs back again
  await page.waitForTimeout(800);
  assert.equal(await revs(), was, 'not written again');
  assert.ok(await page.evaluate(() => document.querySelector('.rosbox') === window.node), 'the piece view was not redrawn');
  assert.deepEqual(env.errors, []);
});

test('the check view shows a change from another device, and its next edit keeps it', async () => {
  const page = await env.open('/?mock#check-two', { seed: [['piece-two', TWO]] });
  await page.waitForSelector('.ln .sheet svg');
  const remote = structuredClone(TWO);
  remote.title = 'Renamed on the Mac';
  remote.lines[0].measures[3].v = ['F5:2 C5:2'];
  await page.evaluate((d) => window.remote.set('piece-two', d), remote);
  await page.waitForFunction(() => document.getElementById('f-title').value === 'Renamed on the Mac');
  await page.locator('.ln .hit').first().dispatchEvent('click');
  await page.click('#edit button[aria-label="One step up"]');
  await waitDocs(page, (d) => d['piece-two'].lines[0].measures[0].v[0].startsWith('D5:4'));
  const p = (await docsOf(page))['piece-two'];
  assert.equal(p.title, 'Renamed on the Mac');
  assert.deepEqual(p.lines[0].measures[3].v, ['F5:2 C5:2']);

  // while a field is being typed in, the view waits; the typing is kept and saved with the remote change
  await page.click('#edit button:has-text("Done")');
  await page.fill('#f-comp', 'Sor');
  const again = { ...structuredClone(p), tempo: 66 };
  await page.evaluate((d) => window.remote.set('piece-two', d), again);
  await page.waitForTimeout(100);
  assert.equal(await page.inputValue('#f-comp'), 'Sor');
  await page.locator('#f-comp').blur();
  await waitDocs(page, (d) => d['piece-two'].composer === 'Sor' && d['piece-two'].tempo === 66);
  assert.deepEqual(env.errors, []);
});

test('practice on two devices: progress is merged measure by measure, and the open view keeps working on the merged copy', async () => {
  const now = Date.now(), at4 = { s: 4, p: 60, at: 1 };
  const page = await env.open('/?mock#piece-two', { seed: [['piece-two', TWO], progSeed('two', { '0.0': at4, '0.1': at4 })] });
  await page.waitForSelector('.mid button');
  await page.click('.task:has-text("Join measures 1–2")');
  await page.waitForSelector('#bar');
  // the Mac learned measure 4 and has an older copy of measure 1
  await page.evaluate(([m, now]) => window.remote.set('prog-two', { kind: 'prog', id: 'two', m, j: {}, last: now }), [{ '0.0': { s: 3, at: 0 }, '0.1': at4, '0.3': { s: 5, p: 100, i: 1, d: '2099-01-01', at: now } }, now]);
  await page.waitForFunction(() => document.querySelector('#main h2')?.textContent.startsWith('Join'));
  await bar(page, 'Clean'); // the join's tempo is saved with the whole progress doc
  await waitDocs(page, (d) => d['prog-two'].jp?.['0.1'] === 80);
  const m = (await docsOf(page))['prog-two'].m;
  assert.equal(m['0.3']?.s, 5, 'the other device\'s progress was not overwritten');
  assert.equal(m['0.0'].s, 4, 'the newer copy of measure 1 is kept');
  await page.click('#back');
  await page.waitForSelector('.rosbox');
  assert.ok((await page.locator('.task').allInnerTexts()).some((t) => /Measure 4[\s\S]*Learned/.test(t)));
  assert.deepEqual(env.errors, []);
});

test('a piece deleted on another device sends this one home with a message, from any view', async () => {
  for (const view of ['piece', 'check', 'practice']) {
    const page = await env.open(`/?mock#${view === 'practice' ? 'piece' : view}-two`, { seed: [['piece-two', TWO]] });
    await page.waitForSelector(view === 'check' ? '.ln' : '.mid button');
    if (view === 'practice') { await page.click('.mid button'); await page.waitForSelector('#bar'); }
    await page.evaluate(() => { window.remote.delete('piece-two'); });
    await page.waitForSelector('#home:not([hidden])');
    assert.match(await page.innerText('#saved'), /deleted on another device/);
    assert.equal(await page.locator('.piece:has-text("Two devices")').count(), 0);
    assert.deepEqual(env.errors, [], view);
  }
});

test('after a line failed to read, changes from another device still come in', async () => {
  const page = await env.open('/?mock', { init: P });
  await page.evaluate(() => { window.fails = { 2: 'invalid_json' }; });
  await page.waitForSelector('#list .piece');
  await page.setInputFiles('#pick', PHOTO);
  await page.waitForSelector('.band');
  await page.click('button.go');
  await page.waitForFunction(() => /^5 of 6 lines read\.$/.test(document.querySelector('.note p')?.textContent));
  await page.waitForFunction(() => window.P()?.lines.every((l) => l.state !== 'wait'));
  await page.evaluate(() => { const p = structuredClone(window.P()); p.composer = 'From the phone'; window.remote.set('piece-' + p.id, p); });
  await page.waitForFunction(() => document.getElementById('f-comp').value === 'From the phone');
  assert.deepEqual(env.errors, []);
});

/* ---------- photos that were not stored ---------- */

test('a strip that could not be uploaded is named on the check view and uploaded again in the background', async () => {
  const page = await env.open('/?mock&assets', { clock: Date.now(), init: P });
  await page.evaluate(() => { window.uploadFail = 2; }); // the first strip fails, and its retry
  await page.waitForSelector('#list .piece');
  await page.setInputFiles('#pick', PHOTO);
  await page.waitForSelector('.band');
  await page.click('button.go');
  await page.waitForSelector('#nophoto');
  assert.match(await page.innerText('#nophoto'), /The photo of line 1 could not be stored/);
  await page.waitForSelector('.note:has-text("All 6 lines read")');
  assert.match(await page.innerText('#nophoto'), /After a reload it can’t be compared/);
  await page.waitForFunction(() => window.P()?.lines.slice(1).every((l) => l.asset) && !window.P().lines[0].asset);
  await settle(page, 18000);
  await page.waitForSelector('#nophoto', { state: 'detached' });
  await page.waitForFunction(() => window.P().lines[0].asset);
  assert.equal(await page.evaluate(() => window.assets.size), 6);
  assert.deepEqual(env.errors, []);
});

test('after a reload, a line whose strip never uploaded is skipped by "Continue reading", the others are read', async () => {
  const line = TWO.lines[0], strip = { page: 0, w: 1200, h: 200 };
  const piece = { ...TWO, id: 'rd', title: 'Half read', lines: [line, { state: 'fail', ...strip }, { state: 'wait', ...strip, asset: 's1' }] };
  const page = await env.open('/?mock#check-rd', { seed: [['piece-rd', piece]] });
  await page.route('**/_blob/**', (r) => r.fulfill({ path: PHOTO, contentType: 'image/jpeg' })); // the stored strip of line 3
  await page.click('button:text-is("Continue reading")');
  await waitDocs(page, (d) => d['piece-rd'].lines[2].state === 'done');
  await page.waitForSelector('.note:has-text("2 of 3 lines read")');
  assert.equal(await page.evaluate(() => window.calls.length), 1, 'no call spent on line 2');
  const cell = page.locator('.ln').nth(1);
  assert.match(await cell.innerText(), /The photo of this line wasn’t stored, so it can’t be read/);
  assert.doesNotMatch(await page.innerText('#main'), /could not be sent/);
  assert.equal(await page.locator('button:text-is("Continue reading")').count(), 0, 'nothing left that can be read');
  assert.equal((await docsOf(page))['piece-rd'].lines[1].state, 'fail');
  assert.deepEqual(env.errors, []);
});

test('a line that can\'t be cut out of the photo is reported, and the Read button works again', async () => {
  const page = await env.open('/?mock');
  await page.waitForSelector('#list .piece');
  await page.setInputFiles('#pick', PHOTO);
  await page.waitForSelector('.band');
  await page.evaluate(() => { window.realToBlob = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function () { throw new Error('out of memory'); }; });
  await page.click('button.go');
  await page.waitForSelector('.flag:has-text("could not be cut out")');
  assert.equal(await page.isDisabled('button.go'), false);
  assert.equal(await page.evaluate(() => window.calls.length), 0);
  await page.evaluate(() => { HTMLCanvasElement.prototype.toBlob = window.realToBlob; });
  await page.click('button.go');
  await page.waitForSelector('.note:has-text("All 6 lines read")', { timeout: 20000 });
  assert.deepEqual(env.errors, []);
});

/* ---------- browser storage without a host ---------- */

test('without a host, a full browser storage is said, and the message goes once saving works again', async () => {
  const page = await env.open('/');
  await page.waitForSelector('#noread:not([hidden])');
  await page.evaluate(() => { window.realSet = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'stand.docs') throw new DOMException('full', 'QuotaExceededError'); return window.realSet.call(this, k, v); }; });
  await openExample(page);
  await setField(page, '#s-tempo', '70');
  await page.click('#back');
  await page.waitForSelector('#home:not([hidden])');
  assert.match(await page.innerText('#saved'), /storage is full or blocked/);
  await page.evaluate(() => { Storage.prototype.setItem = window.realSet; });
  await openExample(page);
  await setField(page, '#s-tempo', '72');
  await page.click('#back');
  assert.equal(await page.innerText('#saved'), 'Progress is kept in this browser only.');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('stand.docs'))['piece-example'].tempo), 72);
  assert.deepEqual(env.errors, []);
});

/* ---------- measures that move, and the progress merge ---------- */

const at = (s, t) => ({ s, at: t });
const OLD = { kind: 'prog', id: 'two', m: { '0.0': at(5, 10), '0.1': at(3, 20), '0.2': at(1, 30) }, j: {}, last: 30 };
const measure = (page, li, mi) => page.locator('.ln').nth(li).locator('.mhit').nth(mi).dispatchEvent('click');

test('a measure added or deleted is not undone by an old copy of the progress that arrives later', async () => {
  const page = await env.open('/?mock#check-two', { seed: [['piece-two', TWO], ['prog-two', OLD]] });
  await page.waitForSelector('.ln .sheet svg');
  await measure(page, 0, 0);
  await page.waitForSelector('#edit #v0');
  await page.click('#edit button:text-is("Add measure after")');
  await page.evaluate((d) => window.remote.set('prog-two', d), OLD); // a snapshot from before the move, or the other device saving it back
  await waitDocs(page, (d) => '0.3' in d['prog-two'].m);
  await page.evaluate((d) => window.remote.set('prog-two', { ...d, m: { ...d.m, '0.0': { s: 5, at: 40 } }, last: 40 }), OLD); // and again, after it landed
  await page.waitForTimeout(900);
  let m = (await docsOf(page))['prog-two'].m;
  assert.deepEqual(Object.keys(m).sort(), ['0.0', '0.2', '0.3']);
  assert.deepEqual([m['0.0'].s, m['0.2'].s, m['0.3'].s], [5, 3, 1], 'the new measure has no progress, the moved ones keep theirs');

  await measure(page, 0, 2);
  await page.click('#edit button:text-is("Delete measure")');
  await page.evaluate((d) => window.remote.set('prog-two', d), OLD);
  await waitDocs(page, (d) => !('0.3' in d['prog-two'].m));
  await page.waitForTimeout(900);
  m = (await docsOf(page))['prog-two'].m;
  assert.deepEqual(Object.keys(m).sort(), ['0.0', '0.2'], 'the deleted measure does not come back');
  assert.equal(m['0.2'].s, 1);
  assert.deepEqual(env.errors, []);
});

test('a mark made after a reset from a device whose clock is ahead is kept', async () => {
  const later = Date.now() + 60000; // the other device reset the progress a minute "from now"
  const page = await env.open('/?mock#piece-two', { seed: [['piece-two', TWO], progSeed('two', {}, { reset: later, last: later })] });
  await page.click('.mid button');
  await bar(page, 'I know how it goes');
  await waitDocs(page, (d) => d['prog-two'].m['0.0']?.s === 1);
  await page.evaluate(() => window.remote.set('other', { kind: 'other' })); // its own write comes back in a snapshot and is merged
  await page.waitForTimeout(900);
  const g = (await docsOf(page))['prog-two'];
  assert.equal(g.m['0.0']?.s, 1);
  assert.ok(g.m['0.0'].at > later && g.last > later);
  assert.deepEqual(env.errors, []);
});

test('on a device whose clock is behind, a new mark, join or reset still wins over the copy it replaced', async () => {
  const later = Date.now() + 60000, wait = (page, ms = 900) => page.waitForTimeout(ms);
  // a tempo mark: the other device's p:90 is a minute "newer" than this clock
  const old = progSeed('two', { '0.0': { s: 4, p: 90, at: later } }, { last: later });
  let page = await env.open('/?mock#piece-two', { seed: [['piece-two', TWO], old] });
  await page.click('.mid button');
  await bar(page, 'Clean');
  await waitDocs(page, (d) => d['prog-two'].m['0.0']?.p === 100);
  await page.evaluate((d) => window.remote.set('prog-two', d), old[1]); // the old copy comes back, as from the other device
  await wait(page);
  let g = (await docsOf(page))['prog-two'];
  assert.equal(g.m['0.0'].p, 100);
  assert.ok(g.m['0.0'].at > later);
  // a join: its time on the other device is ahead too
  const oj = progSeed('two', { '0.0': at(4, 1), '0.1': at(4, 1) }, { jp: { '0.1': 90 }, ja: { '0.1': later } });
  page = await env.open('/?mock#piece-two', { seed: [['piece-two', TWO], oj] });
  await page.click('.task:has-text("Join")');
  await bar(page, 'Clean');
  await waitDocs(page, (d) => d['prog-two'].jp['0.1'] === 100);
  await page.evaluate((d) => window.remote.set('prog-two', d), oj[1]);
  await wait(page);
  assert.equal((await docsOf(page))['prog-two'].jp['0.1'], 100);
  // a reset drops a measure marked "later", even when the doc's last is old
  const om = progSeed('two', { '0.0': at(5, later) }, { last: 1 });
  page = await env.open('/?mock#piece-two', { seed: [['piece-two', TWO], om] });
  const reset = page.locator('#main button', { hasText: /^Reset/ });
  await reset.click();
  await reset.click();
  await waitDocs(page, (d) => d['prog-two'].reset);
  await page.evaluate((d) => window.remote.set('prog-two', d), om[1]);
  await wait(page);
  g = (await docsOf(page))['prog-two'];
  assert.deepEqual(g.m, {});
  assert.ok(g.reset > later);
  assert.deepEqual(env.errors, []);
});

/* ---------- tombstones ---------- */

const GONE = (ids) => ['gone', { kind: 'gone', id: 'gone', ids }];

test('a journaled edit of a piece deleted on another device does not bring it back; a piece never written does come back', async () => {
  const journal = { uid: 'u1', docs: { 'piece-two': { ...TWO, title: 'Edited on the phone', rev: 100 }, 'prog-two': { kind: 'prog', id: 'two', m: { '0.0': at(1, 50) }, j: {}, last: 50 }, 'piece-nw': { ...TWO, id: 'nw', title: 'Never written', rev: 100 } }, fresh: ['nw'] };
  for (const seed of [[GONE({ two: Date.now() })], []]) { // with the tombstone, and deleted by a device that wrote none
    const page = await env.open('/?mock', { seed, init: `localStorage.setItem('stand.journal', ${JSON.stringify(JSON.stringify(journal))})` });
    await page.waitForSelector('.piece:has-text("Never written")');
    await page.waitForFunction(() => !JSON.parse(localStorage.getItem('stand.journal')));
    const d = await docsOf(page);
    assert.ok(!d['piece-two'] && !d['prog-two'], JSON.stringify(seed));
    assert.equal(d['piece-nw'].title, 'Never written');
    assert.equal(await page.locator('.piece:has-text("Edited on the phone")').count(), 0);
    assert.deepEqual(env.errors, []);
  }
});

test('a journaled piece never written that a cached snapshot shows is not taken for deleted by the server\'s snapshot', async () => {
  const nw = { ...TWO, id: 'nw', title: 'Never written', rev: 100 }, nwp = { kind: 'prog', id: 'nw', m: { '0.0': at(1, 50) }, j: {}, last: 50 };
  const journal = { uid: 'u1', docs: { 'piece-nw': nw, 'prog-nw': nwp }, fresh: ['nw'] };
  const page = await env.open('/?mock', { init: `window.mockCache = ${JSON.stringify([['piece-nw', nw], ['prog-nw', nwp]])}; localStorage.setItem('stand.journal', ${JSON.stringify(JSON.stringify(journal))})` });
  await waitDocs(page, (d) => d['piece-nw'] && d['prog-nw']); // written to the server after all
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem('stand.journal')));
  await page.waitForSelector('.piece:has-text("Never written")');
  const d = await docsOf(page);
  assert.equal(d['piece-nw'].title, 'Never written');
  assert.equal(d['prog-nw'].m['0.0'].s, 1);
  assert.ok(!d.gone?.ids?.nw);
  assert.deepEqual(env.errors, []);
});

test('a piece deleted on another device goes, even with a change waiting to be saved or a line being read', async () => {
  const page = await env.open('/?mock#piece-two', { seed: [['piece-two', TWO]] });
  await page.waitForSelector('#s-tempo');
  await setField(page, '#s-tempo', '77'); // waits for the debounce
  await page.evaluate((g) => { window.remote.delete('piece-two'); window.remote.set('gone', g); }, GONE({ two: Date.now() })[1]);
  await page.waitForSelector('#home:not([hidden])');
  assert.match(await page.innerText('#saved'), /deleted on another device/);
  await page.waitForTimeout(1200);
  assert.ok(!('piece-two' in await docsOf(page)), 'the waiting change did not bring it back');

  // a piece whose lines are being read
  const p2 = await env.open('/?mock', { init: P });
  await p2.evaluate(() => { window.readDelay = 1500; });
  await p2.waitForSelector('#list .piece');
  await p2.setInputFiles('#pick', PHOTO);
  await p2.waitForSelector('.band');
  await p2.click('button.go');
  await p2.waitForSelector('.ln:has-text("Reading this line")');
  await p2.waitForFunction(() => window.P());
  const id = await p2.evaluate(() => window.P().id), sent = await p2.evaluate(() => window.calls.length);
  await p2.evaluate(([id, g]) => { window.remote.set('gone', { ...g, ids: { [id]: Date.now() } }); window.remote.delete('piece-' + id); }, [id, GONE({})[1]]);
  await p2.waitForSelector('#home:not([hidden])');
  assert.match(await p2.innerText('#saved'), /deleted on another device/);
  await p2.waitForTimeout(2500);
  assert.equal(await p2.evaluate(() => window.calls.length), sent, 'no more lines were sent');
  assert.ok(!(('piece-' + id) in await docsOf(p2)));
  assert.deepEqual(env.errors, []);
});

test('deleting writes a tombstone: a late write of the piece from another device is ignored and removed, also after a reload', async () => {
  const page = await env.open('/?mock&persist#piece-two', { seed: [['piece-two', TWO], progSeed('two', { '0.0': at(2, 5) })] });
  const del = page.locator('#main button', { hasText: /^Delete/ });
  await del.click();
  await del.click();
  await page.waitForSelector('#home:not([hidden])');
  await waitDocs(page, (d) => d.gone?.ids.two && !d['piece-two'] && !d['prog-two']);
  await page.evaluate((d) => window.remote.set('piece-two', d), TWO); // the other device's save, written before it heard
  await waitDocs(page, (d) => !d['piece-two']);
  assert.equal(await page.locator('.piece:has-text("Two devices")').count(), 0);
  await page.reload();
  await page.waitForSelector('.piece:has-text("Romance")');
  await page.evaluate((d) => window.remote.set('piece-two', d), TWO);
  await waitDocs(page, (d) => !d['piece-two']);
  assert.equal(await page.locator('.piece:has-text("Two devices")').count(), 0);
  assert.deepEqual(env.errors, []);
});

test('a deleted piece restored from a backup comes back under a new id, and stays after a reload', async () => {
  const page = await env.open('/?mock&persist', { seed: [GONE({ two: Date.now() })] });
  await page.waitForSelector('.piece:has-text("Romance")');
  await page.click('button:text-is("Restore from a backup")');
  const file = JSON.stringify({ app: 'guitar-practice-stand', version: 1, made: '2026-12-18T10:00:00.000Z', pieces: [TWO], progs: [{ kind: 'prog', id: 'two', m: { '0.0': at(2, 5) }, j: {} }] });
  await page.setInputFiles('#bakin', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(file) });
  await page.click('#keepbox button:text-is("Add it")');
  await waitDocs(page, (d) => Object.values(d).some((x) => x.kind === 'prog' && x.m['0.0']));
  const d = await docsOf(page), p = Object.values(d).find((x) => x.title === 'Two devices');
  assert.ok(p.id !== 'two' && !d['piece-two']);
  assert.equal(d['prog-' + p.id].m['0.0'].s, 2);
  await page.reload();
  await page.waitForSelector('.piece:has-text("Two devices")');
  assert.deepEqual(env.errors, []);
});

/* ---------- the journal can't be written ---------- */

test('when the journal can\'t be kept in this browser, that is said', async () => {
  const page = await env.open('/?mock', { clock: Date.now() });
  await openExample(page);
  await page.evaluate(() => { window.saveDelay = 60000; const real = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'stand.journal') throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v); }; });
  await page.click('#back');
  await setField(page, '#s-tempo', '75');
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); });
  assert.match(await page.innerText('#saved'), /storage is full or blocked, so a change made just now may be lost/);
  assert.deepEqual(env.errors, []);
});

/* ---------- two devices at once: writes settle ---------- */

test('two devices editing at once end with the same documents, and stop writing after a couple of rounds', async () => {
  const LONG = { ...TWO, lines: [TWO.lines[0], { state: 'done', key: 0, measures: [{ v: ['C5:1'] }, { v: ['D5:1'], bar: '|]' }] }] };
  const THREE = { ...TWO, id: 'three', title: 'Three' };
  const seed = [['piece-two', LONG], ['piece-three', THREE], progSeed('two', { '0.0': at(5, 10), '0.1': at(3, 20), '0.2': at(1, 30), '0.3': at(1, 30) }, { last: 30 })];
  const open = async (path) => {
    const ctx = await env.browser.newContext({ viewport: { width: 390, height: 760 } }), page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => env.errors.push(String(e)));
    await page.addInitScript((s) => { window.mockSeed = s; }, seed);
    await page.goto(env.base + path);
    return page;
  };
  env.errors = [];
  const [a, b] = [await open('/?mock#check-two'), await open('/?mock#piece-two')];
  try {
    // the Mac adds a measure in line 1, the phone practices line 2 and deletes another piece
    await a.waitForSelector('.ln .sheet svg');
    await measure(a, 0, 0);
    await a.waitForSelector('#edit #v0');
    await a.click('#edit button:text-is("Add measure after")');
    await b.click('.task:has-text("Start measure 5")');
    await b.click('#bar button:has-text("I know how it goes")');
    await b.evaluate(() => { location.hash = 'piece-three'; });
    const del = b.locator('#main button', { hasText: /^Delete/ });
    await del.click();
    await del.click();
    await b.waitForSelector('#home:not([hidden])');
    await a.waitForTimeout(800); // both debounces are done
    // pass each page's writes to the other one, round by round, until neither writes any more
    const rounds = [];
    for (let quiet = 0; quiet < 3 && rounds.length < 20;) {
      let n = 0;
      for (const [from, to] of [[a, b], [b, a]]) {
        const w = await from.evaluate(() => window.writes.splice(0));
        for (const x of w) await to.evaluate(([id, d]) => (d ? window.remote.set(id, d) : window.remote.delete(id)), x);
        n += w.length;
      }
      rounds.push(n);
      quiet = n ? 0 : quiet + 1;
      await a.waitForTimeout(800);
    }
    if (process.env.ROUNDS) console.log('rounds', rounds);
    assert.ok(rounds.length < 20, 'writes settle: ' + rounds);
    assert.ok(rounds.slice(1).reduce((x, y) => x + y, 0) <= 3, 'at most a few writes back after the edits: ' + rounds);
    const [da, db] = [await docsOf(a), await docsOf(b)];
    for (const k of ['piece-two', 'prog-two', 'gone']) assert.equal(canon({ ...da[k], rev: 0 }), canon({ ...db[k], rev: 0 }), k);
    assert.ok(!da['piece-three'] && !db['piece-three'] && da.gone.ids.three);
    const m = da['prog-two'].m;
    assert.deepEqual(Object.keys(m).sort(), ['0.0', '0.2', '0.3', '0.4', '1.0']);
    assert.deepEqual(['0.0', '0.2', '0.3', '0.4', '1.0'].map((k) => m[k].s), [5, 3, 1, 1, 1]);
    assert.equal(da['piece-two'].lines[0].measures.length, 5);
  } finally { await a.context().close(); await b.context().close(); }
  assert.deepEqual(env.errors, []);
});
