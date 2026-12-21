// audio.js in node: joinTies on resolved music, and the Player scheduler driven by a fake AudioContext and a stepped clock.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeAudio, learnPitches } from './fake-audio.mjs';
import { assignTab, resolve, unroll, Q } from '../site/music.js';

const clock = installFakeAudio();
const A = await import('../site/audio.js');
A.wake();
learnPitches(A, clock);

const piece = (time, measures, tuning) => A.joinTies(assignTab(resolve([{ key: 0, time, measures: measures.map((v) => ({ v: [].concat(v) })) }], tuning), tuning));
const notes = (ms) => ms.flatMap((m) => m.slices.flatMap((s) => s.notes.map((n) => ({ midi: n.midi, ring: n.ring, dur: n.dur, held: n.heldOver, m: m.no }))));
const near = (a, b, tol = 0.02) => Math.abs(a - b) <= tol;
const roughly = (actual, expected, tol, msg) => assert.ok(actual.length === expected.length && actual.every((a, i) => near(a, expected[i], tol)), `${msg}: ${JSON.stringify(actual.map((x) => +x.toFixed(3)))} vs ${JSON.stringify(expected)}`);

const players = [];
afterEach(() => { for (const p of players.splice(0)) p.stop(); clock.advance(0.1); clock.reset(); });

// run a Player and log every callback with the audio time it happened at
function play(o, secs) {
  clock.reset();
  const log = [], p = new A.Player(), t0 = clock.now;
  players.push(p);
  const at = () => +(clock.now - t0).toFixed(4);
  const ok = p.start({
    loop: false, count: false, click: () => true, ...o,
    onSlice: (m, s, n) => log.push({ k: 'slice', at: at(), m: m.id, t: s.t, n }),
    onRest: (m, t) => log.push({ k: 'rest', at: at(), m: m.id, t }),
    onCount: (n) => log.push({ k: 'count', at: at(), n }),
    onPass: (n) => log.push({ k: 'pass', at: at(), n }),
    onEnd: () => log.push({ k: 'end', at: at() }),
  });
  if (secs) clock.advance(secs);
  return { p, log, ok, t0, of: (k) => log.filter((x) => x.k === k) };
}

/* ---------- joinTies ---------- */

test('joinTies: a tie over the barline holds the second note and lets the first ring through both', () => {
  const ms = piece('4/4', ['C5:2 C5:2_', 'C5:2 D5:2']);
  const n = notes(ms);
  assert.deepEqual(n.map((x) => x.held), [false, false, true, false]);
  assert.equal(n[1].ring, 4 * Q); // half + half
  assert.equal(n[0].ring, 2 * Q);
});

test('joinTies: a chain of three tied notes rings for all three', () => {
  const n = notes(piece('4/4', ['E5:2 E5:2_', 'E5:1_', 'E5:2 r:2']));
  assert.deepEqual(n.map((x) => x.held), [false, false, true, true]);
  assert.equal(n[1].ring, 2 * Q + 4 * Q + 2 * Q);
});

test('joinTies: a tie to a different pitch, or in another voice, holds nothing', () => {
  const n = notes(piece('4/4', [['C5:2_ D5:2', 'C4:2 C5:2']]));
  assert.ok(n.every((x) => !x.held));
  assert.ok(n.every((x) => x.ring === x.dur));
});

test('joinTies: tied chords hold only the notes that continue', () => {
  const ms = piece('4/4', ['C5+E5:2_ C5+G5:2']);
  const [first, second] = ms[0].slices;
  assert.deepEqual(second.notes.map((x) => [x.midi, x.heldOver]), [[60, true], [67, false]]);
  assert.equal(first.notes.find((x) => x.midi === 60).ring, 4 * Q);
  assert.equal(first.notes.find((x) => x.midi === 64).ring, 2 * Q);
});

test('joinTies can run twice on the same measures with the same result', () => {
  const ms = piece('4/4', ['C5:2 C5:2_', 'C5:2 D5:2']);
  const once = JSON.stringify(notes(ms));
  A.joinTies(ms);
  assert.equal(JSON.stringify(notes(ms)), once);
});

/* ---------- Player ---------- */

test('one pass: slices sound on the beat, callbacks follow the audio clock, then onEnd', () => {
  const ms = piece('3/4', ['C5:4 D5:4 E5:4']);
  const r = play({ ms, bpm: 60 }, 4);
  assert.equal(r.ok, true);
  // tick 0 sounds 0.12 s after start; at 60 bpm each quarter is one second
  roughly(r.of('slice').map((x) => x.at), [0.12, 1.12, 2.12], 1 / 60 + 1e-6, 'onSlice times');
  roughly(r.of('end').map((x) => x.at), [3.12], 1 / 60 + 1e-6, 'onEnd time');
  assert.deepEqual(r.log.map((x) => x.k), ['slice', 'slice', 'slice', 'pass', 'end']);
  assert.equal(r.p.playing, false);
  roughly(clock.plucks.map((s) => s.at - r.t0), [0.12, 1.12, 2.12], 1e-6, 'pluck times');
  assert.deepEqual(clock.plucks.map((s) => s.midi), [60, 62, 64]);
});

test('notes are scheduled ahead on the audio clock, not when the frame runs', () => {
  const ms = piece('4/4', ['C5:8 D5:8 E5:8 F5:8 G5:8 A5:8 B5:8 C6:8']);
  const r = play({ ms, bpm: 120 });
  clock.advance(0.05);
  // the scheduler looks 0.25 s ahead, so the first note is already queued, the last not yet
  assert.equal(clock.plucks.length, 1);
  clock.advance(2);
  roughly(clock.plucks.map((s) => s.at - r.t0), [0, 1, 2, 3, 4, 5, 6, 7].map((i) => 0.12 + i * 0.25), 1e-6, 'eighths at 120');
  // every note is queued before it sounds, never late
  for (const s of clock.plucks) assert.ok(s.at >= s.made, `scheduled late: ${s.at} < ${s.made}`);
  r.p.stop();
});

test('clicks: one per beat, accented on the downbeat, and off when click() says no', () => {
  const ms = piece('3/4', ['C5:2.', 'D5:2.']);
  play({ ms, bpm: 60 }, 7);
  roughly(clock.clicks.map((c) => c.at - clock.clicks[0].at), [0, 1, 2, 3, 4, 5], 1e-6, 'click times');
  assert.deepEqual(clock.clicks.map((c) => c.accent), [true, false, false, true, false, false]);
  const r2 = play({ ms, bpm: 60, click: () => false }, 7);
  assert.equal(clock.clicks.length, 0);
  assert.equal(r2.of('end').length, 1);
});

for (const [time, bar, n] of [['3/4', 'C5:2.', 3], ['4/4', 'C5:1', 4], ['2/4', 'C5:2', 2], ['6/8', 'C5:4.', 2], ['9/8', 'C5:4. C5:4. C5:4.', 3], ['2/2', 'C5:1', 2], ['3/8', 'C5:4.', 3]]) {
  test(`count-in in ${time} is ${n} clicks, then the music starts after it`, () => {
    const ms = piece(time, [bar]);
    const beatSecs = ms[0].met.beat / Q; // at 60 bpm, one beat per second whatever the beat unit
    const r = play({ ms, bpm: 60, count: true, click: () => false }, n * beatSecs + 2);
    assert.deepEqual(r.of('count').map((x) => x.n), Array.from({ length: n }, (_, i) => i + 1));
    roughly(r.of('count').map((x) => x.at), Array.from({ length: n }, (_, i) => 0.12 + i), 1 / 60 + 1e-6, 'count times');
    assert.ok(near(r.of('slice')[0].at, 0.12 + n, 1 / 60 + 1e-6), `first slice at ${r.of('slice')[0].at}`);
    // count-in clicks are forced even with the click off, and the first is accented
    assert.equal(clock.clicks.length, n);
    assert.deepEqual(clock.clicks.map((c) => c.accent), [true, ...Array(n - 1).fill(false)]);
    r.p.stop();
  });
}

test('a pickup measure counts in a full measure and does not accent its first click', () => {
  const ms = assignTab(resolve([{ key: 0, time: '3/4', measures: [{ v: ['G4:4'] }, { v: ['C5:2.'] }] }]));
  assert.equal(ms[0].pickup, true);
  const r = play({ ms, bpm: 60, count: true }, 8);
  assert.equal(r.of('count').length, 3);
  const music = clock.clicks.slice(3).map((c) => c.accent);
  assert.deepEqual(music, [false, true, false, false]);
  assert.ok(near(r.of('slice')[1].at - r.of('slice')[0].at, 1, 1 / 60 + 1e-6), 'the downbeat comes one beat after the pickup');
});

test('loop: passes repeat seamlessly, onPass counts them, onEnd never comes', () => {
  const ms = piece('2/4', ['C5:4 D5:4']);
  const r = play({ ms, bpm: 60, loop: true }, 6.5);
  assert.deepEqual(r.of('pass').map((x) => x.n), [1, 2, 3]);
  roughly(r.of('pass').map((x) => x.at), [2.12, 4.12, 6.12], 1 / 60 + 1e-6, 'pass times');
  roughly(r.of('slice').map((x) => x.at), [0.12, 1.12, 2.12, 3.12, 4.12, 5.12, 6.12], 1 / 60 + 1e-6, 'slice times across passes');
  assert.equal(r.of('end').length, 0);
  assert.equal(r.p.playing, true);
  r.p.stop();
});

test('loop with countEvery: a count-in before every pass', () => {
  const ms = piece('2/4', ['C5:4 D5:4']);
  const r = play({ ms, bpm: 60, loop: true, count: true, countEvery: true }, 8);
  assert.deepEqual(r.log.map((x) => (x.k === 'count' ? 'c' + x.n : x.k[0])), ['c1', 'c2', 's', 's', 'p', 'c1', 'c2', 's', 's']);
  r.p.stop();
});

test('loop with count but not countEvery: only the first pass is counted in', () => {
  const ms = piece('2/4', ['C5:4 D5:4']);
  const r = play({ ms, bpm: 60, loop: true, count: true }, 6);
  assert.deepEqual(r.log.map((x) => (x.k === 'count' ? 'c' + x.n : x.k[0])), ['c1', 'c2', 's', 's', 'p', 's', 's']);
  r.p.stop();
});

test('setTempo keeps the musical position and changes the rate from there', () => {
  const ms = piece('4/4', ['C5:4 D5:4 E5:4 F5:4', 'G5:4 A5:4 B5:4 C6:4']);
  const r = play({ ms, bpm: 60 }, 1.5); // C5 and D5 played, E5 scheduled for 2.12 not yet
  r.p.setTempo(120);
  assert.equal(r.p.bpm, 120);
  clock.advance(5);
  const t = r.of('slice').map((x) => x.at);
  assert.equal(t.length, 8, 'no slice lost or repeated');
  assert.deepEqual(clock.plucks.map((s) => s.midi), [60, 62, 64, 65, 67, 69, 71, 72]);
  const gaps = t.slice(1).map((x, i) => +(x - t[i]).toFixed(2));
  // the first gap is at the old rate; after the change every gap is half a second
  assert.ok(near(gaps[0], 1, 0.02), `gaps ${gaps}`);
  for (const g of gaps.slice(2)) assert.ok(near(g, 0.5, 0.02), `gaps ${gaps}`);
  assert.equal(r.of('end').length, 1);
});

test('setTempo while stopped only stores the new tempo', () => {
  const p = new A.Player();
  p.setTempo(90);
  assert.equal(p.bpm, 90);
  assert.equal(p.playing, false);
});

test('muted voices are not plucked, but their slices still move the cursor', () => {
  const ms = piece('2/4', [['C5:4 D5:4', 'C4:2']]);
  const r = play({ ms, bpm: 60, voices: (vi) => vi !== 0 }, 3);
  assert.deepEqual(clock.plucks.map((s) => s.midi), [48]);
  assert.equal(r.of('slice').length, 2);
  play({ ms, bpm: 60, voices: (vi) => vi === 0 }, 3);
  assert.deepEqual(clock.plucks.map((s) => s.midi), [60, 62]);
  play({ ms, bpm: 60 }, 3);
  assert.deepEqual(clock.plucks.map((s) => s.midi).sort(), [48, 60, 62]);
});

test('the melody voice is a little louder than the others', () => {
  const ms = piece('2/4', [['C5:2', 'C4:2']]);
  play({ ms, bpm: 60 }, 3);
  const level = Object.fromEntries(clock.plucks.map((s) => [s.midi, s.level]));
  assert.ok(level[60] > level[48]);
});

test('a tied note is not struck again, and the first one sounds for the whole length', () => {
  const ms = piece('2/4', ['C5:2_', 'C5:4 D5:4']);
  play({ ms, bpm: 60 }, 6);
  assert.deepEqual(clock.plucks.map((s) => s.midi), [60, 62]);
  const c = clock.plucks[0];
  // rings two beats + one beat = 3 s, then the release (stop is scheduled 0.8 s after the ring)
  assert.ok(near(c.stopAt - c.at, 3 + 0.8, 1e-6), `C5 stops after ${c.stopAt - c.at}`);
});

test('the same pitch in two voices at once is plucked once', () => {
  const ms = piece('2/4', [['C5:2', 'C5:2']]);
  play({ ms, bpm: 60 }, 3);
  assert.deepEqual(clock.plucks.map((s) => s.midi), [60]);
});

test('a note shared by two voices rings as long as the longer of them, as loud as the louder', () => {
  const ms = piece('4/4', [['E4:4 r:4 r:2', 'E4:1']]); // melody and bass on one notehead, a quarter and a whole
  play({ ms, bpm: 60 }, 1); // (before the end of the piece, whose stop() cuts every note)
  assert.deepEqual(clock.plucks.map((s) => s.midi), [52]);
  const [e] = clock.plucks;
  assert.ok(near(e.stopAt - e.at, 4 + 0.8, 1e-6), `E4 stops after ${e.stopAt - e.at}`);
  assert.equal(e.level, 0.62); // the melody's level
  // a whole note tied over in the lower voice, under a quarter in the upper one
  const tied = piece('4/4', [['E5:4 r:4 r:2', 'E5:1_'], ['r:1', 'E5:1']]);
  play({ ms: tied, bpm: 60 }, 1);
  assert.deepEqual(clock.plucks.map((s) => s.midi), [64]);
  assert.ok(near(clock.plucks[0].stopAt - clock.plucks[0].at, 8 + 0.8, 1e-6));
  // a muted voice's note doesn't count: with the bass muted, the shared note is the melody's quarter
  play({ ms, bpm: 60, voices: (vi) => vi === 0 }, 1);
  assert.ok(near(clock.plucks[0].stopAt - clock.plucks[0].at, 1 + 0.8, 1e-6));
  play({ ms, bpm: 60, voices: (vi) => vi === 1 }, 1);
  assert.deepEqual(clock.plucks.map((s) => [s.midi, s.level]), [[52, 0.5]]);
  assert.ok(near(clock.plucks[0].stopAt - clock.plucks[0].at, 4 + 0.8, 1e-6));
  // strikes directly: the slur-cut short one loses to the long one
  const slurred = A.markSlurs(piece('4/4', [['E5:4^ F5:4 r:2', 'E5:1']]));
  const [x] = A.strikes(slurred[0].slices[0], { rate: Q, plan: A.tiePlan(slurred)[0] });
  assert.deepEqual([x.midi, x.secs, x.fall], [64, 4, 0.09]);
});

test('grace notes sound just before their main note', () => {
  const ms = piece('2/4', ['B4:4 ~D5:16 ~E5:16 C5:4']);
  play({ ms, bpm: 60 }, 3);
  const [, a, b, c] = clock.plucks;
  assert.deepEqual([a.midi, b.midi, c.midi], [62, 64, 60]);
  assert.ok(near(c.at - a.at, 0.14, 1e-6) && near(c.at - b.at, 0.07, 1e-6), `graces at ${a.at - c.at}, ${b.at - c.at}`);
});

test('stop() silences ringing notes at once and no callback fires afterwards', () => {
  const ms = piece('4/4', ['C5:1', 'D5:1']);
  const r = play({ ms, bpm: 60 }, 0.5);
  assert.equal(clock.plucks.length, 1);
  const n = r.log.length;
  r.p.stop();
  assert.equal(r.p.playing, false);
  const c = clock.plucks[0];
  assert.ok(c.stopAt <= clock.now + 0.05 + 1e-9, 'the ringing note is stopped within 50 ms');
  clock.advance(10);
  assert.equal(r.log.length, n, 'nothing after stop');
  assert.equal(clock.plucks.length, 1, 'nothing new is scheduled after stop');
});

test('start() while playing restarts from the beginning without doubling the scheduler', () => {
  const ms = piece('2/4', ['C5:4 D5:4']);
  const p = new A.Player(), log = [];
  players.push(p);
  const o = { ms, bpm: 60, loop: false, count: false, click: () => false, onSlice: (m, s) => log.push(s.t), onEnd: () => log.push('end') };
  p.start(o);
  clock.advance(1.5);
  p.start(o);
  clock.advance(3);
  assert.deepEqual(log, [0, Q, 0, Q, 'end']);
});

test('a section that does not start at measure 1 is timed from its own first measure', () => {
  const ms = piece('2/4', ['C5:2', 'D5:4 E5:4', 'F5:2']);
  const r = play({ ms: ms.slice(1), bpm: 60 }, 4.5);
  roughly(r.of('slice').map((x) => x.at), [0.12, 1.12, 2.12], 1 / 60 + 1e-6, 'slice times');
  roughly(r.of('end').map((x) => x.at), [4.12], 1 / 60 + 1e-6, 'end');
});

test('output latency delays the callbacks, not the sound', () => {
  const ms = piece('2/4', ['C5:2']);
  clock.latency = 0.2;
  const r = play({ ms, bpm: 60 }, 1);
  clock.latency = 0;
  assert.ok(near(clock.plucks[0].at - r.t0, 0.12, 1e-6));
  assert.ok(near(r.of('slice')[0].at, 0.32, 1 / 60 + 1e-6), `slice at ${r.of('slice')[0].at}`);
  r.p.stop();
});

test('latency told only by getOutputTimestamp counts too, and the longer of the two delays is taken', () => {
  const ms = piece('2/4', ['C5:4 D5:4']), first = (latency, stamp) => {
    clock.latency = latency; clock.stamp = stamp;
    const r = play({ ms, bpm: 60 }, 1);
    clock.latency = 0; clock.stamp = null;
    r.p.stop();
    return r.of('slice')[0].at;
  };
  clock.advance(1); // the timestamp needs a clock that has run for a while
  const behind = (s) => (now) => ({ contextTime: now - s, performanceTime: performance.now() });
  assert.ok(near(first(0, behind(0.2)), 0.32, 1 / 60 + 0.005), 'only in the timestamp');
  assert.ok(near(first(0.05, behind(0.2)), 0.32, 1 / 60 + 0.005), 'outputLatency leaves the Bluetooth part out');
  assert.ok(near(first(0.2, behind(0)), 0.32, 1 / 60 + 0.005), 'the timestamp leaves it out');
  // timestamps that can't be right: ahead of the clock, or left over from another start
  assert.ok(near(first(0.05, behind(-3)), 0.17, 1 / 60 + 0.005), 'ahead of the clock');
  assert.ok(near(first(0.05, () => ({ contextTime: 0.001, performanceTime: performance.now() })), 0.17, 1 / 60 + 0.005), 'counted from another start');
  assert.ok(near(first(0.05, () => { throw new Error('no'); }), 0.17, 1 / 60 + 0.005), 'a timestamp that throws');
});

test('after the page was held up, the music goes on from where it was: nothing bunches up, and the cursor stays with it', () => {
  const ms = piece('4/4', ['C5:8 D5:8 E5:8 F5:8 G5:8 A5:8 B5:8 C6:8']);
  const r = play({ ms, bpm: 120 }, 0.5); // eighths every 0.25 s from 0.12; C, D and E are queued
  const before = clock.plucks.length;
  clock.stall(1); // longer than the look-ahead: F, G and A are overdue
  clock.advance(3);
  assert.deepEqual(clock.plucks.map((s) => s.midi), [60, 62, 64, 65, 67, 69, 71, 72], 'no note lost');
  for (const s of clock.plucks) assert.ok(s.at >= s.made, `scheduled late: ${s.at} < ${s.made}`);
  const at = clock.plucks.map((s) => s.at - r.t0);
  assert.ok(at[before] >= 1.5, `the next note waits for the page: ${at}`);
  roughly(at.slice(before).map((x) => x - at[before]), at.slice(before).map((_, i) => i * 0.25), 1e-6, 'even eighths again');
  const slices = r.of('slice'), end = r.of('end')[0].at;
  for (const s of slices.filter((x) => x.n >= before)) assert.ok(near(s.at, at[s.n], 1 / 60 + 1e-6), `cursor ${s.at}, sound ${at[s.n]}`);
  assert.ok(near(end, at.at(-1) + 0.25, 1 / 60 + 1e-6), `end at ${end}`);
});

test('when several notes went by in one frame, the cursor goes straight to the last of them', () => {
  const ms = piece('4/4', ['C5:16 D5:16 E5:16 F5:16 G5:4 A5:2']);
  const r = play({ ms, bpm: 120 }, 0.13); // sixteenths every 0.125 s: C shown, D queued
  clock.stall(0.13);
  clock.advance(2);
  assert.deepEqual(r.of('slice').map((x) => x.n), [0, 1, 2, 3, 4, 5]); // one behind is still shown
  const q = play({ ms, bpm: 240 }, 0.13); // every 0.0625 s: C shown, D, E and F queued
  clock.stall(0.2);
  clock.advance(2);
  assert.deepEqual(q.of('slice').map((x) => x.n), [0, 3, 4, 5]);
});

test('onSlice numbers the slices in playing order, also when a measure comes back', () => {
  const ms = piece('2/4', ['C5:2', 'D5:4 E5:4']);
  const r = play({ ms: [ms[0], ms[0], ms[1]], bpm: 60 }, 7);
  assert.deepEqual(r.of('slice').map((x) => [x.m, x.n]), [['0.0', 0], ['0.0', 1], ['0.1', 2], ['0.1', 3]]);
});

test('rests: the cursor is told about a rest on its beat, but not under a note or for an invisible rest', () => {
  const ms = piece('4/4', [['C5:4 r:4 D5:4 r:4', 's:4 s:4 r:4 C4:4'], 'r:4 s:4 E5:2']);
  const r = play({ ms, bpm: 60 }, 9);
  assert.deepEqual(r.of('rest').map((x) => [x.m, x.t]), [['0.0', Q], ['0.1', 0]]);
  roughly(r.of('rest').map((x) => x.at), [1.12, 4.12], 1 / 60 + 1e-6, 'rest times');
  assert.equal(clock.plucks.length, 4);
});

test('without Web Audio, start() returns false and pluck does nothing', async () => {
  const AC = window.AudioContext;
  delete window.AudioContext;
  try {
    const fresh = await import('../site/audio.js?no-audio');
    const p = new fresh.Player();
    assert.equal(p.start({ ms: piece('2/4', ['C5:2']), bpm: 60 }), false);
    assert.equal(p.playing, false);
    assert.equal(fresh.pluck(60, 0), undefined);
  } finally { window.AudioContext = AC; }
});

/* ---------- fixed bugs ---------- */

test('setTempo during a long note keeps the beat: the next note comes when the old count says, at the new rate', () => {
  const ms = piece('4/4', ['C5:1', 'D5:4 E5:4 F5:4 G5:4']);
  const r = play({ ms, bpm: 60 }, 1.5); // 1.38 beats into the whole note; the last event scheduled was the C at 0.12
  r.p.setTempo(120);
  clock.advance(4);
  const d = clock.plucks.find((s) => s.midi === 62);
  // 4 - 1.38 = 2.62 beats left at 2 beats a second
  assert.ok(near(d.at - r.t0, 1.5 + 2.62 / 2, 0.02), `D5 at ${d.at - r.t0}`);
  const t = r.of('slice').map((x) => x.at);
  for (const g of t.slice(2).map((x, i) => x - t[i + 1])) assert.ok(near(g, 0.5, 0.02), `gaps ${t}`);
});

test('setTempo right after events were queued ahead keeps them, and the rest follow at the new rate', () => {
  const ms = piece('4/4', ['C5:8 D5:8 E5:8 F5:8 G5:8 A5:8 B5:8 C6:8']);
  const r = play({ ms, bpm: 120 }, 0.3); // eighths every 0.25 s; C, D and E are already queued
  const queued = clock.plucks.length;
  r.p.setTempo(60);
  clock.advance(5);
  const at = clock.plucks.map((s) => +(s.at - r.t0).toFixed(3));
  assert.equal(at.length, 8);
  const gaps = at.slice(queued).map((x, i) => +(x - at[queued - 1 + i]).toFixed(3));
  assert.ok(gaps.every((g) => near(g, 0.5, 0.01)), `times ${at}`);
});

test('a section that starts on the second half of a tie strikes it, and holds what follows', () => {
  const ms = piece('2/4', ['C5:2_', 'C5:2_', 'C5:4 D5:4']);
  play({ ms: ms.slice(1), bpm: 60 }, 5);
  assert.deepEqual(clock.plucks.map((s) => s.midi), [60, 62]);
  const c = clock.plucks[0];
  assert.ok(near(c.stopAt - c.at, 2 + 1 + 0.8, 1e-6), `C5 rings ${c.stopAt - c.at}`); // its own half note and the tied quarter
  // the whole piece still strikes it once
  play({ ms, bpm: 60 }, 7);
  assert.deepEqual(clock.plucks.map((s) => s.midi), [60, 62]);
  // stepping note by note: held() says which notes are struck in a run of measures
  const second = ms[1].slices[0].notes[0];
  assert.equal(A.held(second, ms), true);
  assert.equal(A.held(second, ms.slice(1)), false);
  assert.equal(A.held(ms[2].slices[0].notes[0], ms.slice(1)), true);
  assert.equal(A.held(ms[0].slices[0].notes[0], ms), false);
});

test('ties in the played order: a tie into a 1st ending holds into the 2nd ending too, nothing is struck twice', () => {
  const ms = A.joinTies(assignTab(resolve([{ key: 0, time: '2/4', measures: [{ v: ['C5:2'], bar: '|:' }, { v: ['D5:4 E5:4_'] }, { v: ['E5:4 F5:4'], bar: ':|', end: 1 }, { v: ['E5:4 G5:4'], end: 2 }] }])));
  const order = unroll(ms);
  assert.deepEqual(order.map((m) => m.mi), [0, 1, 2, 0, 1, 3]);
  const plan = A.tiePlan(order);
  const e1 = ms[2].slices[0].notes[0], e2 = ms[3].slices[0].notes[0], head = ms[1].slices[1].notes[0];
  assert.equal(plan[2].get(e1), 0);
  assert.equal(plan[5].get(e2), 0); // as written, the 2nd ending's E would be struck again
  assert.equal(plan[1].get(head), 2 * Q);
  assert.equal(plan[4].get(head), 2 * Q);
  play({ ms: order, bpm: 60 }, 14);
  assert.deepEqual(clock.plucks.map((s) => s.midi), [60, 62, 64, 65, 60, 62, 64, 67]);
});

test('stop() silences clicks already queued ahead, so a restart with a count-in does not overlap them', () => {
  const ms = piece('4/4', ['C5:8 D5:8 E5:8 F5:8 G5:8 A5:8 B5:8 C6:8']);
  const r = play({ ms, bpm: 240, count: true }, 0.2); // beats every 0.25 s, clicks queued 0.25 s ahead
  const ahead = clock.clicks.filter((c) => c.at > clock.now);
  assert.ok(ahead.length > 0, 'a click is queued ahead');
  r.p.stop();
  for (const c of ahead) assert.ok(c.stopAt <= clock.now + 1e-9, `click at ${c.at} still sounds`);
});

test('a change of meter keeps the written notes at their speed and clicks on each measure\'s own beats', () => {
  const ms = A.joinTies(assignTab(resolve([{ key: 0, time: '2/4', measures: [{ v: ['C5:4 D5:4'] }, { v: ['E5:8 F5:8 G5:8 A5:8 B5:8 C6:8'], time: '6/8' }] }])));
  assert.equal(ms[1].met.beat, 1.5 * Q);
  assert.ok(ms.every((m) => m.tempoBeat === Q));
  play({ ms, bpm: 60 }, 7);
  // quarters a second in 2/4, eighths half a second in 6/8
  roughly(clock.plucks.map((s) => s.at - clock.plucks[0].at), [0, 1, 2, 2.5, 3, 3.5, 4, 4.5], 1e-6, 'note times');
  roughly(clock.clicks.map((c) => c.at - clock.clicks[0].at), [0, 1, 2, 3.5], 1e-6, 'click times'); // two quarters, then two dotted quarters
  // a section in 6/8 is played at the same speed as in the whole piece
  play({ ms: ms.slice(1), bpm: 60 }, 4);
  roughly(clock.plucks.slice(0, 3).map((s) => s.at - clock.plucks[0].at), [0, 0.5, 1], 1e-6, 'section note times');
});

/* ---------- tuning notes ---------- */

test('tuneNote plucks one open string again every 3 s until stopped; another string stops the first', () => {
  clock.reset();
  assert.equal(A.tuneNote(40), true);
  assert.equal(A.tuneMidi(), 40);
  clock.advance(0.1);
  assert.deepEqual(clock.plucks.map((s) => s.midi), [40]);
  assert.ok(clock.plucks[0].stopAt > 3, 'it rings until the next pluck');
  clock.advance(3);
  assert.deepEqual(clock.plucks.map((s) => s.midi), [40, 40]);
  assert.ok(clock.plucks[0].stopAt <= clock.now, 'the one before is stopped when it sounds again');
  A.tuneNote(64);
  assert.equal(A.tuneMidi(), 64);
  assert.ok(clock.plucks[1].stopAt <= clock.now + 0.05, 'the other string is stopped at once');
  clock.advance(6.05);
  assert.deepEqual(clock.plucks.map((s) => s.midi), [40, 40, 64, 64, 64]);
  A.stopTune();
  assert.equal(A.tuneMidi(), null);
  assert.ok(clock.plucks.at(-1).stopAt <= clock.now + 0.05);
  clock.advance(10);
  assert.equal(clock.plucks.length, 5, 'nothing after stop');
  A.stopTune(); // twice is fine
});
