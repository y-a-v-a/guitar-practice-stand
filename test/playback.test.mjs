import test from 'node:test';
import assert from 'node:assert/strict';
import { Q, assignTab, resolve, unroll } from '../site/music.js';

// Just enough of an AudioContext to run the scheduler; time only moves when the test moves it.
const started = [], frames = [];
const node = () => ({ connect: (x) => x, gain: { value: 1, setTargetAtTime() {}, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, frequency: { value: 0 }, Q: { value: 0 }, start() {}, stop() {} });
class FakeContext {
  sampleRate = 4000; currentTime = 0; state = 'running'; destination = node();
  createGain = node; createBiquadFilter = node; createOscillator = node;
  createDynamicsCompressor = () => ({ ...node(), threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} });
  createBuffer = (c, n) => ({ getChannelData: () => new Float32Array(n) });
  createBufferSource = () => ({ ...node(), start: (t) => started.push(t) });
  resume() { return Promise.resolve(); }
}
globalThis.window = { AudioContext: FakeContext };
globalThis.requestAnimationFrame = (f) => frames.push(f);
globalThis.cancelAnimationFrame = () => {};
const { Player, joinTies, markSlurs, strikes, wake } = await import('../site/audio.js');

const piece = (measures, time = '2/4', capo = 0) => markSlurs(joinTies(assignTab(resolve([{ time, measures }], 'std', capo), 'std', capo)));
const notes = (ms) => ms.flatMap((m) => m.slices.flatMap((s) => s.notes));

test('a slur softens the next note and stops the one before', () => {
  const ms = piece([{ v: ['A5:8^ G5:8 F5:8 E5:8', 'A3:2'] }]);
  const [a, , g, f] = notes(ms); // slices: A5+A3, G5, F5, E5
  assert.deepEqual([a.slurred, g.slurred, f.slurred], [false, true, false]);
  assert.equal(a.cut, true);
  assert.equal(a.ring, Q / 2); // stops when G sounds
  assert.equal(notes(ms)[1].cut, false); // the bass rings on
  const [first] = strikes(ms[0].slices[0], { rate: Q });
  const [second] = strikes(ms[0].slices[1], { rate: Q });
  const [third] = strikes(ms[0].slices[2], { rate: Q });
  assert.ok(second.level < third.level / 2);
  assert.equal(first.secs, 0.5);
  assert.ok(first.fall < 0.05);
});

test('a slur reaches across a tie, a barline and not across a rest', () => {
  const ms = piece([{ v: ['C5:4 D5:4_'] }, { v: ['D5:4^ C5:4'] }, { v: ['E5:4^ r:4'] }, { v: ['D5:2'] }]);
  const all = notes(ms);
  assert.equal(all[1].ring, Q * 2); // tied D rings into the next measure, then the slur stops it
  assert.equal(all[1].cut, true);
  assert.equal(all[3].slurred, true);
  assert.equal(all.at(-1).slurred, false);
  assert.equal(all[0].cut, false);
});

test('a capo raises what sounds', () => {
  const [m] = piece([{ v: ['E5:2'] }], '2/4', 3);
  assert.deepEqual(strikes(m.slices[0], { shift: 3, rate: Q }).map((x) => x.midi), [m.slices[0].notes[0].midi + 3]);
});

test('the player plays repeats in order, one after the other', () => {
  const ms = piece([{ v: ['C5:2'], bar: '|:' }, { v: ['D5:2'], end: 1, bar: ':|' }, { v: ['E5:2'], end: 2 }, { v: ['F5:2'] }]);
  const ctx = wake(), seen = [], p = new Player();
  let ended = false;
  const ticks = [], real = globalThis.setInterval;
  globalThis.setInterval = (f) => ticks.push(f); // run the scheduler by hand
  started.length = 0;
  p.start({ ms: unroll(ms), bpm: 600, loop: false, count: false, click: () => false, onSlice: (m) => seen.push(m.id), onEnd: () => { ended = true; } });
  globalThis.setInterval = real;
  for (; ctx.currentTime < 2; ctx.currentTime += 0.05) { ticks.at(-1)(); frames.at(-1)(); } // 5 measures of 0.2 s
  assert.deepEqual(seen, ['0.0', '0.1', '0.0', '0.2', '0.3']);
  assert.ok(ended);
  assert.equal(started.length, 5);
  assert.deepEqual(started.map((t) => +(t - started[0]).toFixed(3)), [0, 0.2, 0.4, 0.6, 0.8]);
});
