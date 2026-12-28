// Practice view: steps, tempo arithmetic, refresh scheduling, joins, keys, display prefs, layout.
import test from 'node:test';
import assert from 'node:assert/strict';
import { useBrowser, bar, docsOf, waitDocs, openExample, PHOTO } from './browser.mjs';

const env = useBrowser();
const TODAY = new Date('2026-12-18T10:00:00');
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plus = (n, from = TODAY) => { const d = new Date(from); d.setDate(d.getDate() + n); return d; };

const step = (page) => page.innerText('.steps [aria-current]');
const pct = async (page) => +/(\d+)%/.exec(await page.innerText('#tempo'))[1];
const say = (page) => page.innerText('.say');
const prog = async (page, id = 'example') => (await docsOf(page))['prog-' + id];
const heading = (page) => page.innerText('#main h2');
const blur = (page) => page.evaluate(() => document.activeElement?.blur());

// the example's measure ids: two lines of four measures, sections of two measures
const EX = ['0.0', '0.1', '0.2', '0.3', '1.0', '1.1', '1.2', '1.3'];
const progSeed = (id, m, extra = {}) => ['prog-' + id, { kind: 'prog', id, m, j: {}, last: 1, ...extra }];
const learned = (d, i = 1) => ({ s: 5, p: 100, i, d, at: 1 });

async function practiceExample(page) {
  await openExample(page);
  await toPractice(page, '.mid button');
}
const toPractice = async (page, sel) => { await page.click(sel); await page.waitForSelector('#bar'); };
const toPiece = async (page, sel = '#back') => { await page.click(sel); await page.waitForSelector('.rosbox'); };
// like noOverflow, but names the elements that stick out; with `except`, elements inside that selector are let off
async function fitsBut(page, where, except = '') {
  const who = await page.evaluate((except) => {
    const scrolls = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return true; return false; };
    return [...document.querySelectorAll('body *')].filter((e) => !e.closest('svg') && !(except && e.closest(except)) && e.getClientRects().length && e.getBoundingClientRect().right > innerWidth + 1 && !scrolls(e))
    .slice(0, 6).map((e) => `${e.tagName.toLowerCase()}#${e.id}.${e.className} right=${Math.round(e.getBoundingClientRect().right)}`);
  }, except);
  const wide = except ? 0 : await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (wide || who.length) assert.fail(`${where}: page scrolls sideways by ${wide}px: ${who.join(', ')}`);
}

test('Listen, then Find: walking notes with buttons and keys, the counter, all notes found', async () => {
  const page = await env.open();
  await page.clock.setFixedTime(TODAY);
  await practiceExample(page);
  assert.equal(await heading(page), 'Measures 1–2');
  assert.equal(await step(page), 'Listen');
  assert.deepEqual(await page.locator('.steps button').allInnerTexts(), ['Listen', 'Find', 'Voices', 'Slow', 'Tempo']);
  await bar(page, 'I know how it goes');
  assert.equal(await step(page), 'Find');
  assert.equal(await page.isDisabled('#bar button:has-text("Back")'), true);
  await bar(page, 'First note');
  const n = +/of (\d+)/.exec(await page.innerText('#bar button:has-text("Next note")'))[1];
  assert.equal(n, 18); // two measures of six triplet eighths... three per beat, three beats, two measures
  assert.match(await page.innerText('#bar button.go'), /\(1 of 18\)/);
  await blur(page);
  await page.keyboard.press('ArrowRight');
  assert.match(await page.innerText('#bar button.go'), /\(2 of 18\)/);
  await page.keyboard.press('ArrowLeft');
  assert.match(await page.innerText('#bar button.go'), /\(1 of 18\)/);
  assert.equal(await page.isDisabled('#bar button:has-text("Back")'), true); // at the first note
  for (let i = 0; i < 17; i++) await page.keyboard.press("PageDown");
  assert.equal(await page.innerText('#bar button.go'), 'All notes found');
  await page.keyboard.press('PageUp');
  assert.match(await page.innerText('#bar button.go'), /\(17 of 18\)/);
  await page.keyboard.press('ArrowRight');
  await bar(page, 'All notes found');
  assert.equal(await step(page), 'Voices');
  await waitDocs(page, (d) => d['prog-example']?.m['0.0']?.s === 2 && d['prog-example'].m['0.1']?.s === 2);
  // the fretboard shows where the current note is
  assert.ok(await page.locator('#board svg').count());
  assert.deepEqual(env.errors, []);
});

test('Voices: melody, bass and both; the quiet voice is greyed out', async () => {
  const { page } = env;
  const quiet = () => page.locator('.sheet g[opacity=".28"]').count();
  assert.equal(await quiet(), 0);
  await page.click('#bar .seg[aria-label="Voices"] button:has-text("Melody")');
  assert.equal(await page.getAttribute('#bar .seg button:has-text("Melody")', 'aria-pressed'), 'true');
  assert.ok((await quiet()) > 0, 'the bass is greyed out while the melody is practiced');
  await page.click('#bar .seg button:has-text("Bass")');
  assert.ok((await quiet()) > 0);
  await page.click('#bar .seg button:has-text("Both")');
  assert.equal(await quiet(), 0);
  await bar(page, 'Both are secure');
  assert.equal(await step(page), 'Slow');
  assert.equal(await pct(page), 50);
});

test('Slow: three clean passes in a row; a slip starts the count again', async () => {
  const { page } = env;
  const dots = () => page.getAttribute('#bar .dots', 'aria-label');
  await bar(page, 'Clean');
  await bar(page, 'Clean');
  assert.equal(await dots(), '2 of 3 clean passes');
  await bar(page, 'Slip');
  assert.equal(await dots(), '0 of 3 clean passes');
  assert.match(await say(page), /Slow it down/);
  await bar(page, 'Clean');
  await bar(page, 'Clean');
  assert.equal(await step(page), 'Slow');
  await bar(page, 'Clean');
  assert.equal(await step(page), 'Tempo');
  assert.equal(await pct(page), 60);
  await waitDocs(page, (d) => d['prog-example'].m['0.0'].s === 4);
});

test('Tempo: +10 per clean pass, −10 per slip, never below 40%', async () => {
  const { page } = env;
  await bar(page, 'Clean');
  assert.equal(await pct(page), 70);
  for (const want of [60, 50, 40, 40]) { await bar(page, 'Slip'); assert.equal(await pct(page), want); }
  assert.match(await say(page), /slow step/i);
  await waitDocs(page, (d) => d['prog-example'].m['0.0'].p === 40 && d['prog-example'].m['0.1'].p === 40);
  // the shown tempo is the goal tempo scaled
  assert.match(await page.innerText('#tempo'), new RegExp(`^${Math.round(84 * 0.4)}\\s`));
});

test('Tempo: the − and + buttons move by 5 within 25–130%, and the stored percentage stops at 100', async () => {
  const { page } = env;
  await page.click('#bar button[aria-label="Faster"]');
  assert.equal(await pct(page), 45);
  for (let i = 0; i < 6; i++) await page.click('#bar button[aria-label="Slower"]');
  assert.equal(await pct(page), 25);
  await waitDocs(page, (d) => d['prog-example'].m['0.0'].p === 25);
  for (let i = 0; i < 25; i++) await page.click('#bar button[aria-label="Faster"]');
  assert.equal(await pct(page), 130);
  await waitDocs(page, (d) => d['prog-example'].m['0.0'].p === 100);
  for (let i = 0; i < 6; i++) await page.click('#bar button[aria-label="Slower"]');
  assert.equal(await pct(page), 100);
  assert.equal((await prog(page)).m['0.0'].s, 4);
});

test('Tempo: one clean pass at 100% learns the section, back tomorrow', async () => {
  const { page } = env;
  await bar(page, 'Clean');
  assert.match(await say(page), /^Learned\. It comes back for a refresh tomorrow/);
  const tomorrow = ymd(plus(1));
  await waitDocs(page, (d, t) => ['0.0', '0.1'].every((k) => { const r = d['prog-example'].m[k]; return r.s === 5 && r.p === 100 && r.i === 1 && r.d === t; }), tomorrow);
  // the next task is offered
  assert.match(await page.innerText('#bar button.go'), /Start measures 3–4/);
  assert.equal(await page.getAttribute('.steps button:has-text("Tempo")', 'class'), 'did');
  assert.deepEqual(env.errors, []);
});

test('after "Learned", the page-turn keys do not rate a pass that is no longer offered', async () => {
  const { page } = env;
  await blur(page);
  await page.keyboard.press('PageUp');
  await page.keyboard.press('PageDown');
  await page.waitForTimeout(800); // a demotion would be saved after the 600 ms debounce
  assert.equal((await prog(page)).m['0.0'].s, 5);
  assert.match(await say(page), /^Learned/);
  assert.match(await page.innerText('#bar button.go'), /Start measures 3–4/, 'the next task is still offered');
});

test('a learned section comes back as a refresh; a clean pass at full tempo stretches the interval', async () => {
  const day0 = ymd(TODAY);
  const page = await env.open('/?mock', { seed: [progSeed('example', { '0.0': learned(day0, 1), '0.1': learned(day0, 1) })] });
  await page.clock.setFixedTime(TODAY);
  await openExample(page);
  const tasks = await page.locator('.task b').allInnerTexts();
  assert.equal(tasks[0], 'Refresh measures 1–2');
  await toPractice(page, '.task:has-text("Refresh measures 1–2")');
  assert.equal(await step(page), 'Tempo');
  assert.equal(await pct(page), 100);
  await bar(page, 'Clean');
  assert.match(await say(page), /^Learned/);
  await waitDocs(page, (d, t) => d['prog-example'].m['0.0'].i === 2 && d['prog-example'].m['0.0'].d === t, ymd(plus(2)));
});

test('the refresh interval grows by 2.2 and stops at 60 days', async () => {
  const day0 = ymd(TODAY);
  const page = await env.open('/?mock', { seed: [progSeed('example', { '0.0': learned(day0, 40), '0.1': learned(day0, 40) })] });
  await page.clock.setFixedTime(TODAY);
  await openExample(page);
  await toPractice(page, '.task:has-text("Refresh measures 1–2")');
  await bar(page, 'Clean');
  await waitDocs(page, (d, t) => d['prog-example'].m['0.0'].i === 60 && d['prog-example'].m['0.0'].d === t, ymd(plus(60)));
});

test('a slip during a refresh puts the section back to the tempo step at 90%', async () => {
  const page = await env.open('/?mock', { seed: [progSeed('example', { '0.0': learned('2026-12-01', 5), '0.1': learned('2026-12-01', 5) })] });
  await page.clock.setFixedTime(TODAY);
  await openExample(page);
  await toPractice(page, '.task:has-text("Refresh measures 1–2")');
  await bar(page, 'Slip');
  assert.equal(await pct(page), 90);
  await waitDocs(page, (d) => { const r = d['prog-example'].m['0.0']; return r.s === 4 && r.p === 90 && r.i === 1; });
  await toPiece(page);
  assert.ok((await page.locator('.task').allInnerTexts()).some((t) => /Measures 1–2[\s\S]*At 90% of tempo/.test(t)));
  assert.deepEqual(env.errors, []);
});

test('a section learned for the future is not offered for refresh before its date', async () => {
  const page = await env.open('/?mock', { seed: [progSeed('example', { '0.0': learned(ymd(plus(3))), '0.1': learned(ymd(plus(3))) })] });
  await page.clock.setFixedTime(TODAY);
  await openExample(page);
  assert.ok(!(await page.locator('.task b').allInnerTexts()).some((t) => /^Refresh/.test(t)));
  assert.ok((await page.locator('.task').allInnerTexts()).some((t) => /Learned, refresh/.test(t)));
  await page.clock.setFixedTime(plus(3));
  await page.click('#back');
  await openExample(page);
  assert.equal((await page.locator('.task b').allInnerTexts())[0], 'Refresh measures 1–2');
});

test('two neighbouring sections at the tempo step offer a join, and finishing it marks them joined', async () => {
  const m = Object.fromEntries(EX.slice(0, 4).map((k) => [k, { s: 4, p: 70, at: 1 }]));
  const page = await env.open('/?mock', { seed: [progSeed('example', m)] });
  await openExample(page);
  assert.ok((await page.locator('.task b').allInnerTexts()).includes('Join measures 1–4'));
  await toPractice(page, '.task:has-text("Join measures 1–4")');
  assert.equal(await heading(page), 'Join measures 1–4');
  assert.equal(await page.locator('.steps').count(), 0);
  assert.equal(await pct(page), 70);
  for (const want of [80, 90, 100]) { await bar(page, 'Clean'); assert.equal(await pct(page), want); }
  await waitDocs(page, (d) => d['prog-example'].jp?.['0.2'] === 100);
  await bar(page, 'Clean');
  assert.match(await say(page), /^Joined/);
  await waitDocs(page, (d) => d['prog-example'].j['0.2'] === 1);
  await toPiece(page, '#bar button:has-text("Back to the piece")');
  assert.ok(!(await page.locator('.task b').allInnerTexts()).includes('Join measures 1–4'));
  assert.deepEqual(env.errors, []);
});

test('a join remembers its tempo between visits', async () => {
  const m = Object.fromEntries(EX.slice(0, 4).map((k) => [k, { s: 4, p: 70, at: 1 }]));
  const page = await env.open('/?mock', { seed: [progSeed('example', m, { jp: { '0.2': 90 } })] });
  await openExample(page);
  await toPractice(page, '.task:has-text("Join measures 1–4")');
  assert.equal(await pct(page), 90);
  await bar(page, 'Slip');
  assert.equal(await pct(page), 80);
  await waitDocs(page, (d) => d['prog-example'].jp['0.2'] === 80);
});

test('with everything learned and joined, the piece is played as a whole', async () => {
  const later = ymd(plus(10));
  const m = Object.fromEntries(EX.map((k) => [k, learned(later)]));
  const page = await env.open('/?mock', { seed: [progSeed('example', m, { j: { '0.2': 1, '1.0': 1, '1.2': 1 } })] });
  await page.clock.setFixedTime(TODAY);
  await openExample(page);
  assert.equal(await page.innerText('.mid span'), 'Whole piece');
  assert.deepEqual(await page.locator('.task b').allInnerTexts().then((t) => t.slice(0, 1)), ['Play the whole piece']);
  await toPractice(page, '.mid button');
  assert.equal(await heading(page), 'Whole piece');
  assert.equal(await page.locator('.steps').count(), 0);
  assert.equal(await pct(page), 100);
  assert.equal(await page.locator('#bar button:has-text("Clean")').count(), 0);
  // the rosette is complete on the home page
  await toPiece(page);
  await page.click('#back');
  await page.waitForSelector('#home:not([hidden])');
  assert.match(await page.innerText('.piece:has-text("Romance")'), /4 of 4 sections learned/);
  assert.deepEqual(env.errors, []);
});

const MONO = {
  kind: 'piece', id: 'mono', title: 'One voice', composer: '', tempo: 80, tuning: 'std', size: 2, order: 'start', created: 5,
  lines: [{ state: 'done', key: 0, time: '4/4', measures: [{ v: ['C5:4 D5:4 E5:4 F5:4'] }, { v: ['G5:4 A5:4 B5:4 C6:4'] }, { v: ['C6:4 B5:4 A5:4 G5:4'] }, { v: ['F5:4 E5:4 D5:4 C5:4'], bar: '|]' }] }],
};

test('a single-voice section has no Voices step: Find leads straight to Slow', async () => {
  const page = await env.open('/?mock#piece-mono', { seed: [['piece-mono', MONO]] });
  await page.waitForSelector('.mid button');
  await toPractice(page, '.mid button');
  assert.deepEqual(await page.locator('.steps button').allInnerTexts(), ['Listen', 'Find', 'Slow', 'Tempo']);
  await bar(page, 'I know how it goes');
  await bar(page, 'First note');
  await blur(page);
  for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowRight');
  assert.equal(await step(page), 'Slow');
  await waitDocs(page, (d) => d['prog-mono']?.m['0.0']?.s === 3 && d['prog-mono'].m['0.1'].s === 3);
  await toPiece(page);
  assert.ok((await page.locator('.task').allInnerTexts()).some((t) => /Measures 1–2[\s\S]*Next step: slow/.test(t)));
  assert.deepEqual(env.errors, []);
});

test('the step bar and the ‹ › buttons move between steps and sections', async () => {
  const page = await env.open();
  await practiceExample(page);
  assert.equal(await page.isDisabled('button[aria-label="Previous section"]'), true);
  await page.click('.steps button:has-text("Tempo")');
  assert.equal(await step(page), 'Tempo');
  assert.equal(await pct(page), 60);
  await page.click('.steps button:has-text("Find")');
  assert.equal(await step(page), 'Find');
  for (const name of ['Measures 3–4', 'Measures 5–6', 'Measures 7–8']) {
    await page.click('button[aria-label="Next section"]');
    assert.equal(await heading(page), name);
  }
  assert.equal(await page.isDisabled('button[aria-label="Next section"]'), true);
  await page.click('button[aria-label="Previous section"]');
  assert.equal(await heading(page), 'Measures 5–6');
  assert.equal(await step(page), 'Listen');
  await page.click('.steps button:has-text("Find")');
  assert.match(await say(page), /Look out for: shift from position/); // the hard part is named in the Find step
  assert.deepEqual(env.errors, []);
});

test('space starts and stops playback; keys typed into the question box are left alone', async () => {
  const page = await env.open();
  await practiceExample(page);
  await page.click('.steps button:has-text("Tempo")');
  await blur(page);
  assert.equal(await page.getAttribute('#bar .play', 'aria-label'), 'Play');
  await page.keyboard.press(' ');
  assert.equal(await page.getAttribute('#bar .play', 'aria-label'), 'Stop');
  await page.keyboard.press(' ');
  assert.equal(await page.getAttribute('#bar .play', 'aria-label'), 'Play');
  await page.click('#bar .play');
  assert.equal(await page.getAttribute('#bar .play', 'aria-label'), 'Stop');
  await page.click('#bar .play');
  assert.equal(await page.getAttribute('#bar .play', 'aria-label'), 'Play');

  await page.focus('#ask');
  await page.keyboard.type('Why ');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('PageDown');
  assert.equal(await page.inputValue('#ask'), 'Why ');
  assert.equal(await page.getAttribute('#bar .play', 'aria-label'), 'Play');
  assert.equal(await pct(page), 60);
  await blur(page);
  await page.keyboard.press('ArrowRight'); // pedal forward: a clean pass
  assert.equal(await pct(page), 70);
  await page.keyboard.press('PageUp'); // pedal back: a slip
  assert.equal(await pct(page), 60);
  // meta/ctrl combinations are the browser's
  await page.keyboard.press('Control+ArrowRight');
  assert.equal(await pct(page), 60);
  assert.deepEqual(env.errors, []);
});

test('Staff/Tab/Both and the fretboard switch are remembered', async () => {
  const page = await env.open();
  await practiceExample(page);
  const prefs = () => page.evaluate(() => JSON.parse(localStorage.getItem('stand.prefs')));
  await page.click('.seg[aria-label="Show"] button:has-text("Staff")');
  assert.equal((await prefs()).mode, 'staff');
  assert.equal(await page.locator('.sheet .fret').count(), 0);
  await page.click('.seg[aria-label="Show"] button:has-text("Tab")');
  assert.equal((await prefs()).mode, 'tab');
  assert.ok((await page.locator('.sheet .fret').count()) > 0);
  await page.click('#main button:has-text("Fretboard")');
  assert.equal((await prefs()).board, false);
  assert.equal(await page.isHidden('#board'), true);
  await page.reload();
  await page.waitForSelector('#bar');
  assert.equal(await page.getAttribute('.seg[aria-label="Show"] button:has-text("Tab")', 'aria-pressed'), 'true');
  assert.equal(await page.isHidden('#board'), true);
  assert.equal(await page.getAttribute('#main button:has-text("Fretboard")', 'aria-pressed'), 'false');
  await page.click('.seg[aria-label="Show"] button:has-text("Both")');
  await page.click('#main button:has-text("Fretboard")');
  assert.deepEqual(await prefs().then((p) => [p.mode, p.board]), ['both', true]);
  assert.deepEqual(env.errors, []);
});

for (const width of [390, 320]) {
  test(`nothing scrolls sideways at ${width} px: home, piece, every practice step, check and scan`, async () => {
    const page = await env.open('/?mock', { width });
    const fits = (p, where) => fitsBut(p, where);
    await page.waitForSelector('.piece');
    await fits(page, 'home');
    await openExample(page);
    await fits(page, 'piece');
    await toPractice(page, '.mid button');
    for (const s of ['Listen', 'Find', 'Voices', 'Slow', 'Tempo']) {
      await page.click(`.steps button:has-text("${s}")`);
      if (s === 'Find') await bar(page, 'First note');
      await fits(page, 'practice, ' + s);
    }
    await bar(page, 'Clean');
    await fits(page, 'practice, after a clean pass');
    await toPiece(page);
    await toPractice(page, 'button:has-text("Play the whole piece")');
    await fits(page, 'whole piece');
    await toPiece(page);
    await page.click('button:has-text("Check or correct notes")');
    await page.waitForSelector('.ln .sheet svg');
    await fits(page, 'check');
    await page.locator('.hit').first().click({ force: true });
    await page.waitForSelector('#edit:not([hidden])');
    await fits(page, 'check, editing a note');
    await toPiece(page);
    await page.click('#back');
    await page.waitForSelector('#home:not([hidden])');
    await page.setInputFiles('#pick', PHOTO);
    await page.waitForSelector('.band');
    await fits(page, 'scan');
    assert.deepEqual(env.errors, []);
  });
}

test('at 320 px the practice bar fits, with the tempo readout visible', async () => {
  const page = await env.open('/?mock', { width: 320 });
  await practiceExample(page);
  assert.ok(await page.evaluate(() => document.getElementById('tempo').getBoundingClientRect().width > 20), 'tempo readout has no room');
  await fitsBut(page, 'practice bar');
});

test('the Show, Photo, Fretboard, Tune and Sound row is one line at 390 px and wraps without overflow at 320 px', async () => {
  const PH = { kind: 'piece', id: 'ph', title: 'With a photo', composer: '', tempo: 80, tuning: 'std', size: 1, order: 'start', created: 9, lines: [{ state: 'done', key: 0, time: '4/4', page: 0, asset: 'x1', measures: [{ v: ['C5:4 D5:4 E5:4 F5:4'] }, { v: ['G5:4 A5:4 B5:4 C6:4'] }] }] };
  const tops = (page) => page.$$eval('#views > *', (es) => es.map((e) => Math.round(e.getBoundingClientRect().top)));
  for (const width of [390, 320]) {
    const page = await env.open('/?mock#piece-ph', { width, seed: [['piece-ph', PH]] });
    await toPractice(page, '.mid button');
    assert.equal(await page.locator('#views > *').count(), 5, 'with the Photo button');
    const t = await tops(page), rows = new Set(t.map((y) => Math.round((y - t[0]) / 20))).size; // a seg sits a pixel above a button
    if (width === 390) assert.equal(rows, 1, `one line: ${t}`);
    else assert.ok(rows <= 2, `two lines at most: ${t}`);
    await fitsBut(page, `views at ${width}`);
  }
  assert.deepEqual(env.errors, []);
});

test('playing over several rows: the note under the cursor is in sight in every frame, also back at the start of a loop', async () => {
  const measures = Array.from({ length: 6 }, (_, i) => ({ v: ['C5:8 D5:8 E5:8 F5:8 G5:8 A5:8 B5:8 C6:8', i % 2 ? 'C4:2 G3:2' : 'E3:2 B3:2'] }));
  const piece = { kind: 'piece', id: 'rows', title: 'Rows', composer: '', tempo: 240, tuning: 'std', size: 8, order: 'start', created: 1, lines: [{ state: 'done', key: 0, time: '4/4', measures }] };
  const page = await env.open('/?mock', { seed: [['piece-rows', piece], progSeed('rows', Object.fromEntries(measures.map((_, i) => ['0.' + i, { s: 4, p: 100, at: 1 }])))] });
  await page.locator('.piece', { hasText: 'Rows' }).click();
  await toPractice(page, '.mid button');
  assert.equal(await step(page), 'Tempo');
  await page.click('#bar button:has-text("Count-in")'); // off
  await page.evaluate(() => {
    window.seen = [];
    const f = () => {
      const c = document.querySelector('.cur'), r = c?.getBoundingClientRect();
      if (r && +c.getAttribute('x') > 0) seen.push([r.top + r.height / 2 > 0 && r.top + r.height / 2 < document.querySelector('#bar').getBoundingClientRect().top, +c.getAttribute('y')]);
      requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
  await page.click('#bar .play');
  await page.waitForFunction(() => { const ys = seen.map((s) => s[1]), top = Math.max(...ys); return ys.indexOf(top) >= 0 && top > ys[0] && ys.lastIndexOf(ys[0]) > ys.indexOf(top) + 5; }); // round once
  const { hidden, rows } = await page.evaluate(() => ({ hidden: seen.filter((s) => !s[0]).length, rows: new Set(seen.map((s) => s[1])).size }));
  await page.click('#bar .play');
  assert.ok(rows >= 3, `only ${rows} rows`);
  assert.equal(hidden, 0);
  assert.deepEqual(env.errors, []);
});
