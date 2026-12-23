// The check view (correcting a reading), reading failures, and the coach, in the browser against the fake host.
import test from 'node:test';
import assert from 'node:assert/strict';
import { useBrowser, readPhoto, noOverflow, PHOTO } from './browser.mjs';

const env = useBrowser();
// page-side shortcut to the stored (non-example) piece
const P = () => { window.P = () => [...(window.docs?.values() || [])].find((d) => d.kind === 'piece' && d.id !== 'example'); };
const openMock = (path = '/?mock') => env.open(path, { clock: Date.now(), init: P });

let page;
const cell = (li) => page.locator('.ln').nth(li);
const title = () => page.locator('#edit b.grow').innerText();
const stored = () => page.evaluate(() => JSON.parse(JSON.stringify(window.P())));
const flush = () => page.clock.fastForward(700); // the save is debounced 600 ms
const edit = (label) => page.click(`#edit button:text-is("${label}")`);
const editAria = (label) => page.click(`#edit button[aria-label="${label}"]`);
const flags = (li) => cell(li).locator('p.flag').allInnerTexts();

// tap token k of voice 1, measure 1, of line li (single-note tokens before it: staff hit + tab hit each)
async function tap(li, k, want) {
  await cell(li).locator('.hit').nth(2 * k).dispatchEvent('click');
  await page.waitForSelector('#edit:not([hidden])');
  if (want) await page.waitForFunction((t) => document.querySelector('#edit b.grow')?.textContent.includes(t), want);
}
// wait for the stored voice text, with a readable failure
async function expectV(li, mi, vi, want) {
  await flush();
  const ok = await page.waitForFunction(([li, mi, vi, want]) => window.P()?.lines[li].measures[mi]?.v[vi] === want, [li, mi, vi, want], { timeout: 4000 }).then(() => true, () => false);
  if (!ok) assert.equal(await page.evaluate(([li, mi, vi]) => window.P()?.lines[li].measures[mi]?.v[vi], [li, mi, vi]), want);
}
async function expectStored(fn, arg, msg) {
  await flush();
  const ok = await page.waitForFunction(([src, a]) => (0, eval)(src)(window.P(), a), [String(fn), arg], { timeout: 4000 }).then(() => true, () => false);
  assert.ok(ok, msg || String(fn));
}

const M1 = 'D6:4 G5:8 A5:8 B5:8 C6:8';

test('check view: every kind of note correction is stored', async () => {
  page = await openMock();
  await readPhoto(page);
  assert.equal((await stored()).lines[0].measures[0].v[0], M1);

  // pitch steps, across the B-C octave boundary both ways
  await tap(0, 3, 'B on string');
  await editAria('One step up');
  await expectV(0, 0, 0, 'D6:4 G5:8 A5:8 C6:8 C6:8');
  assert.match(await title(), /, C on string/);
  await editAria('One step down');
  await expectV(0, 0, 0, M1);
  await tap(0, 4, 'C on string');
  await editAria('One step down');
  await expectV(0, 0, 0, 'D6:4 G5:8 A5:8 B5:8 B5:8');
  await editAria('One step up');
  await expectV(0, 0, 0, M1);

  // accidentals toggle on and off
  await editAria('Sharp');
  await expectV(0, 0, 0, 'D6:4 G5:8 A5:8 B5:8 C#6:8');
  assert.equal(await page.getAttribute('#edit button[aria-label="Sharp"]', 'aria-pressed'), 'true');
  await editAria('Sharp');
  await expectV(0, 0, 0, M1);
  await editAria('Flat');
  await expectV(0, 0, 0, 'D6:4 G5:8 A5:8 B5:8 Cb6:8');
  await editAria('Natural');
  await expectV(0, 0, 0, 'D6:4 G5:8 A5:8 B5:8 Cn6:8');
  await editAria('Natural');
  await expectV(0, 0, 0, M1);

  // string choice: G5 (sounding G4) on the 2nd string is fret 8
  await tap(0, 1, 'G on string');
  await page.click('#edit button:has-text("2 (fret 8)")');
  await expectV(0, 0, 0, 'D6:4 G5@2:8 A5:8 B5:8 C6:8');
  assert.match(await title(), /G on string 2$/);
  assert.equal(await page.getAttribute('#edit button:has-text("2 (fret 8)")', 'aria-pressed'), 'true');
  assert.equal(await cell(0).locator('text.fret.on').textContent(), '8');
  // changing the pitch drops the string mark again
  await editAria('One step up');
  await expectV(0, 0, 0, M1.replace('G5', 'A5'));
  await editAria('One step down');
  await expectV(0, 0, 0, M1);

  // every length, then dot, triplet, tie (each toggles back off)
  await tap(0, 0, 'D on string');
  for (const [label, d] of [['whole', 1], ['half', 2], ['8th', 8], ['16th', 16], ['32nd', 32], ['quarter', 4]]) {
    await edit(label);
    await expectV(0, 0, 0, M1.replace('D6:4', `D6:${d}`));
  }
  await edit('half');
  await expectV(0, 0, 0, M1.replace('D6:4', 'D6:2'));
  assert.ok((await flags(0)).some((t) => /Measure 1: voice 1 adds up to 4 beats instead of 3/.test(t)));
  await edit('quarter');
  await expectV(0, 0, 0, M1);
  assert.ok(!(await flags(0)).some((t) => t.startsWith('Measure 1:')));
  for (const [label, tok] of [['dot', 'D6:4.'], ['triplet', 'D6:4t'], ['tie', 'D6:4_']]) {
    await edit(label);
    await expectV(0, 0, 0, M1.replace('D6:4', tok));
    assert.equal(await page.getAttribute(`#edit button:text-is("${label}")`, 'aria-pressed'), 'true');
    await edit(label);
    await expectV(0, 0, 0, M1);
  }

  // add a note above (a third higher, in the key: F sharp), then delete it again
  await edit('Add note above');
  await expectV(0, 0, 0, M1.replace('D6:4', 'D6+F6:4'));
  assert.match(await title(), /F♯ on string/);
  await edit('Delete note');
  await expectV(0, 0, 0, M1);
  await page.waitForSelector('#edit #v0'); // deleting a note goes to the measure

  // add a note after, then delete it: a token without notes becomes a rest
  await tap(0, 2, 'A on string');
  await edit('Add after');
  await expectV(0, 0, 0, 'D6:4 G5:8 A5:8 A5:8 B5:8 C6:8');
  assert.ok((await flags(0)).some((t) => /Measure 1: voice 1 adds up to 3\.5 beats/.test(t)));
  await edit('Delete note');
  await expectV(0, 0, 0, 'D6:4 G5:8 A5:8 r:8 B5:8 C6:8');

  // "Edit measure as text" shows the stored text
  await tap(0, 0);
  await edit('Edit measure as text');
  assert.equal(await page.inputValue('#v0'), 'D6:4 G5:8 A5:8 r:8 B5:8 C6:8');
  assert.equal(await page.inputValue('#v1'), 'G4:2.');
  assert.equal(await page.inputValue('#v2'), '');
  assert.deepEqual(env.errors, []);
});

test('check view: a measure edited as text, measures added and deleted', async () => {
  const setV = async (i, text) => { const e = page.locator('#v' + i); await e.fill(text); await e.blur(); };
  await setV(0, M1);
  await expectV(0, 0, 0, M1);
  await setV(1, 'G4:2');
  await expectV(0, 0, 1, 'G4:2');
  assert.ok((await flags(0)).some((t) => /Measure 1: voice 2 adds up to 2 beats instead of 3/.test(t)));
  await setV(1, 'G4:2.');
  await setV(2, 'B4:2 r:4');
  await expectV(0, 0, 2, 'B4:2 r:4');
  assert.equal(await page.locator('#v3').count(), 1, 'a fourth voice can be added');
  await setV(2, '');
  await expectStored((p) => p.lines[0].measures[0].v.length === 2);
  // garbage is kept as typed, flagged, and does not break drawing
  await setV(0, 'zz:9 D6:2.');
  await expectV(0, 0, 0, 'zz:9 D6:2.');
  assert.ok((await flags(0)).some((t) => t.includes('can\'t read “zz:9”')));
  await setV(0, M1);
  await expectV(0, 0, 0, M1);
  // clearing the only voice of a measure
  await setV(1, '');
  await setV(0, '');
  await expectStored((p) => p.lines[0].measures[0].v.length === 0);
  assert.ok((await flags(0)).some((t) => t.includes('nothing read here')));
  await setV(0, M1);
  await setV(1, 'G4:2.');
  await expectStored((p, m) => JSON.stringify(p.lines[0].measures[0].v) === JSON.stringify(m), [M1, 'G4:2.']);

  // add a measure after the last one of line 1, then delete it
  await page.locator('#edit button:has-text("Done")').click();
  await cell(0).locator('.hit').nth(2 * 5 + 2 * 1 + 2 * 3 + 2).dispatchEvent('click'); // measure 2: D6 G5 G5 | B4, then measure 3
  await page.waitForFunction(() => /Measure 3,/.test(document.querySelector('#edit b.grow')?.textContent));
  await edit('Edit measure as text');
  await edit('Add measure after');
  await expectStored((p) => p.lines[0].measures.length === 5 && p.lines[0].measures[3].v[0] === 'r:2.');
  assert.equal(await page.inputValue('#v0'), 'E6:4 C6:8 D6:8 E6:8 F6:8', 'the selection stays on measure 3');
  await edit('Delete measure'); // deletes the selected measure 3; the selection moves on to the new one
  await expectStored((p) => p.lines[0].measures.length === 4 && p.lines[0].measures[2].v[0] === 'r:2.');
  await edit('Delete measure');
  await expectStored((p) => p.lines[0].measures.length === 3 && p.lines[0].measures[2].v[0] === 'G6:4 G5:4 G5:4');
  assert.deepEqual(env.errors, []);
});

test('a measure added in 3/4 is a full-measure rest, not flagged', async () => {
  await edit('Add measure after');
  await expectStored((p) => p.lines[0].measures.length === 4);
  assert.ok(!(await flags(0)).some((t) => /Measure 4:/.test(t)), (await flags(0)).join(' / '));
});

test('check view: meter and key changes, title and composer', async () => {
  // restore line 1 to four measures by undoing is covered elsewhere; here work on line 2 and later
  await page.locator('#edit button:has-text("Done")').click();
  await cell(1).scrollIntoViewIfNeeded();
  await cell(1).locator('.hit').first().dispatchEvent('click');
  await page.waitForSelector('#edit:not([hidden])');
  await edit('Edit measure as text');
  await page.selectOption('#f-time', '2/4');
  await expectStored((p) => p.lines[1].time === '2/4' && p.lines[1].measures[0].time === '2/4');
  assert.ok((await flags(1)).some((t) => /adds up to 3 beats instead of 2/.test(t)), 'measures no longer fit 2/4');
  await page.selectOption('#f-time', '3/4');
  await expectStored((p) => p.lines[1].time === '3/4');

  // key at the start of line 2: later lines with the same key follow, earlier ones don't
  await page.selectOption('#f-key', '2');
  await expectStored((p) => p.lines.map((l) => l.key).join() === '1,2,2,2,2,2');
  // key in the middle of line 3 (measure 3): that measure and later lines change
  await cell(2).scrollIntoViewIfNeeded();
  await cell(2).locator('.hit').nth(12 + 12).dispatchEvent('click'); // m1 and m2: 5 melody notes + 1 bass note each, 2 hits per note
  await page.waitForFunction(() => /Measure \d+,/.test(document.querySelector('#edit b.grow')?.textContent));
  const no = (await title()).match(/Measure (\d+)/)[1];
  await edit('Edit measure as text');
  await page.selectOption('#f-key', '-1');
  await expectStored((p) => p.lines.map((l) => l.key).join() === '1,2,2,-1,-1,-1' && p.lines[2].measures[2].key === -1 && p.lines[2].measures[0].key === undefined);
  assert.equal(no, '11');

  await page.fill('#f-title', '  Minuet in G  ');
  await page.locator('#f-title').blur();
  await page.fill('#f-comp', 'Petzold');
  await page.locator('#f-comp').blur();
  await expectStored((p) => p.title === 'Minuet in G' && p.composer === 'Petzold');
  assert.equal(await page.innerText('#where'), 'Minuet in G');
  assert.deepEqual(env.errors, []);
});

test('undo walks back several edits, one stored state at a time', async () => {
  const line = async () => JSON.stringify((await stored()).lines[3]);
  await page.locator('#edit button:has-text("Done")').click();
  const states = [await line()];
  await cell(3).scrollIntoViewIfNeeded();
  for (const act of [() => editAria('One step up'), () => edit('half'), () => editAria('Sharp')]) {
    await cell(3).locator('.hit').first().dispatchEvent('click');
    await page.waitForSelector('#edit:not([hidden])');
    await act();
    await flush();
    await page.waitForFunction((was) => JSON.stringify(window.P().lines[3]) !== was, states.at(-1));
    states.push(await line());
  }
  assert.equal(new Set(states).size, 4);
  for (let i = 3; i > 0; i--) {
    await cell(3).locator('.hit').first().dispatchEvent('click');
    await page.click('#edit button:text-is("Undo")');
    await flush();
    await page.waitForFunction((want) => JSON.stringify(window.P().lines[3]) === want, states[i - 1]);
  }
  assert.deepEqual(env.errors, []);
});

test('no sideways scrolling in the check view with the edit panel open', async () => {
  await cell(0).scrollIntoViewIfNeeded();
  await cell(0).locator('.hit').first().dispatchEvent('click');
  await page.waitForSelector('#edit:not([hidden])');
  await noOverflow(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.waitForFunction(() => innerWidth === 320);
  await noOverflow(page);
  await edit('Edit measure as text');
  await noOverflow(page);
  await page.setViewportSize({ width: 390, height: 760 });
  assert.deepEqual(env.errors, []);
});

/* ---------- reading failures ---------- */

const COPY = {
  not_granted: 'Claude wasn’t allowed to read the photo.', sampling_disabled: 'Claude isn’t available for this account here.', images_unavailable: 'This view can’t send photos to Claude.',
  rate_limited: 'Claude’s limit was reached.', session_expired: 'You were signed out.', invalid_json: 'The answer for this line was incomplete.', empty_completion: 'Nothing came back for this line.',
  refused: 'Claude declined to read this line.', image_rejected: 'This strip could not be sent.', upstream_error: 'The connection dropped while reading.', weird_new_code: 'The connection dropped while reading.',
};
const KEEP_GOING = ['invalid_json', 'empty_completion', 'refused', 'image_rejected', 'upstream_error'];
const readCalls = () => page.evaluate(() => window.calls.filter((c) => 'images' in c).length);
const head = () => page.locator('.note').first();

async function startReading(knobs) {
  page = await openMock();
  await page.evaluate((k) => Object.assign(window, k), knobs);
  await page.waitForSelector('#list .piece');
  await page.setInputFiles('#pick', PHOTO);
  await page.waitForSelector('.band');
  await page.click('button.go');
}

test('a line that comes back incomplete is skipped, the rest are read, and it can be read again', async () => {
  await startReading({ fails: { 2: 'invalid_json' } });
  await page.waitForFunction(() => /^5 of 6 lines read\.$/.test(document.querySelector('.note p')?.textContent));
  await expectStored((p) => p?.lines.every((l) => l.state !== 'wait'));
  const p = await stored();
  assert.deepEqual(p.lines.map((l) => l.state).sort(), ['done', 'done', 'done', 'done', 'done', 'fail']);
  const bad = p.lines.findIndex((l) => l.state === 'fail');
  assert.ok((await flags(bad)).some((t) => t.startsWith(COPY.invalid_json)));
  assert.equal(await head().locator('.flag').count(), 0, 'reading did not halt');
  await head().locator('button:has-text("Continue reading")').click();
  await page.waitForSelector('.note:has-text("All 6 lines read")');
  await expectStored((p) => p.lines.every((l) => l.state === 'done'));
  assert.equal(await cell(bad).locator('p.flag', { hasText: COPY.invalid_json }).count(), 0);
  assert.deepEqual(env.errors, []);
});

test('a signed-out session halts reading; continue reads the rest', async () => {
  await startReading({ fails: { 1: 'session_expired' } });
  await page.waitForSelector('.note .flag:has-text("You were signed out")');
  await head().locator('button:has-text("Continue reading")').waitFor();
  await flush();
  await page.waitForFunction(() => window.P()?.lines.filter((l) => l.state === 'wait').length >= 3);
  assert.ok(await readCalls() <= 3, 'no more lines were sent after the halt');
  await head().locator('button:has-text("Continue reading")').click();
  await page.waitForSelector('.note:has-text("All 6 lines read")');
  assert.equal(await head().locator('.flag').count(), 0);
  assert.deepEqual(env.errors, []);
});

test('each failure code shows its message on "Read again", and reading it again works', async () => {
  for (const [code, text] of Object.entries(COPY)) {
    await page.evaluate(([i, code]) => { window.failAt = i; window.failCode = code; }, [await readCalls(), code]);
    await cell(3).locator('button:has-text("Read again")').click();
    await cell(3).locator('p.flag', { hasText: text }).waitFor();
    await cell(3).locator('button:has-text("Read again")').waitFor();
    assert.equal(await head().locator('.flag', { hasText: text }).count(), KEEP_GOING.includes(code) ? 0 : 1, `${code} halts: ${!KEEP_GOING.includes(code)}`);
    await expectStored((p) => p.lines[3].state === 'done' && p.lines[3].measures.length === 4, null, 'a line that was read keeps its notes');
    await page.evaluate(() => { window.failAt = -1; });
    const n = await readCalls();
    await cell(3).locator('button:has-text("Read again")').click();
    await page.waitForFunction((n) => window.calls.filter((c) => 'images' in c).length > n && !document.querySelectorAll('.ln')[3].textContent.includes('Reading this line'), n);
    await page.waitForFunction((t) => !document.querySelectorAll('.ln')[3].textContent.includes(t) && !document.querySelector('.note .flag'), text);
  }
  // reading again passes along what was wrong before
  const prompt = await page.evaluate(() => window.calls.filter((c) => 'images' in c).at(-1).prompt);
  assert.match(prompt, /An earlier reading of this line had problems: measure 3 of the line: voice 2 adds up to 2 beats instead of 3/);
  assert.deepEqual(env.errors, []);
});

test('garbage answers are cleaned up or rejected without breaking the page', async () => {
  const again = async (reply) => {
    const n = await readCalls();
    await page.evaluate(([i, r]) => { window.replies = { [i]: r }; }, [n, reply]);
    await cell(3).locator('button:has-text("Read again")').click();
    await page.waitForFunction((n) => window.calls.filter((c) => 'images' in c).length > n && !document.querySelectorAll('.ln')[3].textContent.includes('Reading this line'), n);
  };
  await expectStored((p) => p.lines.every((l) => l.state === 'done'));
  const before = JSON.stringify((await stored()).lines[3].measures);
  for (const junk of [null, 'not json', 42, { measures: 'x' }, { measures: [] }, { key: 3 }]) {
    await again(junk);
    await cell(3).locator('p.flag', { hasText: COPY.empty_completion }).waitFor();
    assert.equal(await head().locator('.flag').count(), 0, 'an empty answer does not halt reading');
  }
  await flush();
  assert.equal(JSON.stringify((await stored()).lines[3].measures), before, 'the old reading is kept');

  await again({ key: 12, time: '7/5', measures: [null, 5, { v: [1, null, '  C5:2.  ', ''], key: 2.5, time: 'x', bar: 'zz', end: 3, pos: '  CVII and some more text  ', unsure: 'yes' }, { v: ['C5:2.'], bar: ':|', end: 2, key: -2, time: '6/8', unsure: true }] });
  await expectStored((p) => p.lines[3].measures.length === 4);
  const l = (await stored()).lines[3];
  assert.equal(l.key, 0);
  assert.equal(l.time, undefined);
  assert.deepEqual(l.measures[2], { v: ['C5:2.'], pos: 'CVII and some ' });
  assert.deepEqual(l.measures[3], { v: ['C5:2.'], key: -2, time: '6/8', bar: ':|', end: 2, unsure: true });
  assert.ok((await flags(3)).some((t) => t.includes('nothing read here')));

  await again({ key: 1, measures: Array.from({ length: 30 }, () => ({ v: ['C5:2.', 'x'.repeat(2000)] })) });
  await expectStored((p) => p.lines[3].measures.length === 20);
  assert.equal((await stored()).lines[3].measures[0].v[1].length, 900);
  assert.deepEqual(env.errors, []);
});

test('the key chosen for a line\'s first measure wins over a key read into that measure', async () => {
  const n = await readCalls();
  await page.evaluate((i) => { window.replies = { [i]: { key: 1, measures: [{ v: ['C5:2.'], key: 3 }, { v: ['C5:2.'] }] } }; }, n);
  await cell(3).locator('button:has-text("Read again")').click();
  await expectStored((p) => p.lines[3].measures.length === 2 && p.lines[3].measures[0].key === 3);
  await cell(3).locator('.hit').first().dispatchEvent('click');
  await edit('Edit measure as text');
  assert.equal(await page.inputValue('#f-key'), '3');
  await page.selectOption('#f-key', '0');
  await expectStored((p) => p.lines[3].key === 0);
  assert.equal(await page.inputValue('#f-key'), '0', 'the measure is now in C');
});

test('without the sample capability: the notice shows, the example works, and lines wait', async () => {
  page = await openMock('/?mock&nohost=sample');
  await page.waitForSelector('#noread:not([hidden])');
  assert.match(await page.innerText('#noread'), /Reading a photo needs Claude/);
  await page.locator('.piece', { hasText: 'Romance' }).click();
  await page.click('.mid button');
  await page.waitForSelector('#bar');
  assert.equal(await page.locator('h3:has-text("Ask the coach")').count(), 0, 'no coach without Claude');
  await page.click('#back');
  await page.click('#back');
  await page.setInputFiles('#pick', PHOTO);
  await page.waitForSelector('.band');
  await page.click('button.go');
  await page.waitForSelector('.note .flag:has-text("This view can’t send photos to Claude")');
  assert.equal(await page.locator('button:has-text("Continue reading")').count(), 0);
  assert.equal(await page.locator('button:has-text("Read again")').count(), 0);
  await expectStored((p) => p.lines.length === 6 && p.lines.every((l) => l.state === 'wait'));
  assert.equal(await page.evaluate(() => window.calls.length), 0);
  assert.deepEqual(env.errors, []);
});

/* ---------- coach ---------- */

test('the coach answers a quick question and keeps the answer with the piece', async () => {
  page = await openMock();
  await page.locator('.piece', { hasText: 'Romance' }).click();
  await page.click('.mid button');
  await page.waitForSelector('h3:has-text("Ask the coach")');
  await page.click('button:text-is("What is hard here?")');
  await page.waitForSelector('.ans:has-text("Shift on the open B in measure 2.")');
  const { prompt } = await page.evaluate(() => window.calls.at(-1));
  assert.equal(await page.evaluate(() => window.calls.length), 1);
  assert.match(prompt, /voice1 B5!a:8t B4!m:8t G4!i:8t/);
  assert.match(prompt, /voice2 E3!p:2\./);
  assert.match(prompt, /Student's question: What is hard here\?/);
  assert.match(prompt, /Romance, opening/);
  await page.clock.fastForward(700);
  await page.waitForFunction(() => window.docs.get('piece-example')?.notes?.['0.0-0.1']?.[0]?.a === 'Shift on the open B in measure 2.');

  // a typed question; the box is emptied once answered
  await page.fill('#ask', 'Which finger for the high B?');
  await page.click('button:text-is("Ask")');
  await page.waitForFunction(() => document.querySelectorAll('.ans').length === 2 && document.querySelector('#ask').value === '');
  // empty questions do nothing
  await page.fill('#ask', '   ');
  await page.click('button:text-is("Ask")');
  assert.equal(await page.evaluate(() => window.calls.length), 2);

  // answers come back on the next visit
  await page.click('#back');
  await page.click('.mid button');
  await page.waitForSelector('h3:has-text("Ask the coach")');
  assert.deepEqual((await page.locator('.ans b').allInnerTexts()), ['Which finger for the high B?', 'What is hard here?']);
  assert.deepEqual(env.errors, []);
});

test('the coach can be stopped, and failures say why', async () => {
  const count = () => page.locator('.ans').count();
  await page.evaluate(() => { window.coachDelay = 3000; });
  await page.click('button:text-is("How should it sound?")');
  await page.waitForSelector('.ans:has-text("How should it sound?") button:has-text("Stop")');
  assert.equal(await count(), 3);
  await page.click('.ans button:has-text("Stop")');
  await page.waitForFunction(() => document.querySelectorAll('.ans').length === 2);
  await page.evaluate(() => { window.coachDelay = 0; });
  for (const [code, text] of [['rate_limited', 'Claude’s limit was reached. Try again later.'], ['not_granted', 'Claude wasn’t allowed to answer here.'], ['overloaded', 'No answer came back. Try again.']]) {
    await page.evaluate((c) => { window.coachFail = c; }, code);
    await page.click('button:text-is("Help me memorize it")');
    await page.locator('.ans').first().filter({ hasText: text }).waitFor();
  }
  await page.evaluate(() => { window.coachFail = null; });
  await page.clock.fastForward(700);
  await page.waitForTimeout(50);
  assert.equal(await page.evaluate(() => window.docs.get('piece-example').notes['0.0-0.1'].length), 2, 'nothing stored for stopped or failed questions');
  assert.deepEqual(env.errors, []);
});

test('how many images a line is read from: the strip, three enlargements, and the first page for the title, within what a call may carry', async () => {
  // [images allowed, sent for line 1, sent for the others]
  for (const [max, one, rest] of [[5, 5, 4], [4, 4, 4], [3, 3, 3], [2, 2, 1], [1, 1, 1]]) {
    page = await env.open('/?mock', { init: `window.maxImages = ${max}; window.readDelay = 5;` });
    await readPhoto(page);
    const calls = await page.evaluate(() => window.calls.filter((c) => 'images' in c));
    assert.deepEqual([calls[0].images, ...new Set(calls.slice(1).map((c) => c.images))], [one, rest], `${max} allowed`);
    const parts = (n) => ({ 4: /Images 2, 3 and 4 are enlargements of its left, middle and right parts/, 3: /Images 2 and 3 are enlargements of its left and right parts/, 1: /whole line\.\n/ })[n];
    const top = max > 1 && max !== 3;
    assert.match(calls[0].prompt, parts(top ? one - 1 : one));
    assert.equal(calls[0].prompt.includes(`Image ${one} is the whole first page`), top);
    assert.match(calls[1].prompt, parts(rest));
    assert.ok(!calls[1].prompt.includes('whole first page'));
  }
  assert.deepEqual(env.errors, []);
});

test('the check view shows no stray "false" beside a line that has nothing to report', async () => {
  const page = await env.open('/?mock#check-plain', { seed: [['piece-plain', { kind: 'piece', id: 'plain', title: 'Plain', composer: '', tempo: 80, tuning: 'std', size: 0, order: 'start', created: 1, rev: 1, lines: [{ state: 'done', key: 0, time: '3/4', measures: [{ v: ['C5:2.'] }] }] }]] });
  await page.waitForSelector('.sheet svg');
  assert.doesNotMatch(await page.textContent('#main'), /false|undefined|null/);
});
