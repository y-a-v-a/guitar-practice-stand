// Data safety: deleted pieces stay deleted, nothing is lost when the page goes away, two devices, failed uploads, full browser storage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { useBrowser, docsOf, waitDocs, openExample, bar, PHOTO } from './browser.mjs';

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
