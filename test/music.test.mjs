import test from 'node:test';
import assert from 'node:assert/strict';
import { assignTab, formatToken, parseToken, resolve, sections, unroll } from '../site/music.js';

const arp = (mel, b, g) => mel.map((n) => `${n}:8t ${b}:8t ${g}:8t`).join(' ');
const ROMANCE = [{ key: 1, time: '3/4', measures: [
  { v: [arp(['B5', 'B5', 'B5'], 'B4', 'G4'), 'E3:2.'] }, { v: [arp(['B5', 'A5', 'G5'], 'B4', 'G4'), 'E3:2.'] },
  { v: [arp(['E6', 'D6', 'C6'], 'B4', 'G4'), 'E3:2.'] }, { v: [arp(['C6', 'B5', 'A5'], 'E5', 'C5'), 'A3:2.'] },
] }];
const one = (v, key = 0, time = '4/4') => resolve([{ key, time, measures: [].concat(v).map((x) => ({ v: [].concat(x) })) }]);
const midi = (ms) => ms.flatMap((m) => m.slices.flatMap((s) => s.notes.map((n) => n.midi)));
const tab = (m) => m.slices.map((s) => s.notes.map((n) => `${n.str}/${n.fret}`).join('+'));

test('tokens survive a round trip', () => {
  for (const t of ['E5:8', 'C4+E4+G4:4.', 'G#4@3=1!i:16t^', 'Bb4:2_', 'r:8', 's:4', '~D5:16']) assert.equal(formatToken(parseToken(t)), t);
  assert.equal(formatToken(parseToken('G5:4=0')), 'G5=0:4');
  assert.equal(parseToken('H5:4'), null);
});

test('accidentals: key, carried within the measure, reset after the barline', () => {
  assert.deepEqual(midi(one(['F5:4 Fn5:4 F5:4 F5:4', 'F5:1'], 1)), [66, 65, 65, 65, 66]); // sounding pitch, an octave below written
});

test('a voice that does not fill the meter is flagged', () => {
  const ms = one(['C5:1', 'C5:2 D5:4', 'C5:1']);
  assert.deepEqual(ms.map((m) => m.issues.length), [0, 1, 0]);
});

test('a short first measure is a pickup', () => {
  const ms = one(['C5:4', 'C5:1']);
  assert.deepEqual(ms.map((m) => m.no), [0, 1]);
});

test('tab lets arpeggios ring across strings', () => {
  const ms = assignTab(resolve(ROMANCE));
  assert.deepEqual(tab(ms[0]).slice(0, 3), ['1/7+6/0', '2/0', '3/0']);
  assert.deepEqual(tab(ms[3]).slice(0, 3), ['1/8+5/0', '2/5', '3/5']);
});

test('a printed string number wins', () => {
  const [m] = assignTab(one('E5@2:1'));
  assert.deepEqual(tab(m), ['2/5']);
});

test('sections follow the requested length', () => {
  const secs = sections(assignTab(resolve(ROMANCE)), 2);
  assert.deepEqual(secs.map((s) => s.name), ['Measures 1–2', 'Measures 3–4']);
});

// one letter per measure: |:c starts a repeat, c:| ends one, c:|: does both, |:c:| repeats c alone, c|| is a double bar;
// [1 or [2 in front marks an ending, a leading ' a pickup
const bars = (text) => text.split(' ').map((w) => {
  const [, pk, end, beg, id, bar = ''] = /^(')?(?:\[([12]))?(\|:)?([a-z])(.*)$/.exec(w);
  return { id, bar: beg ? (bar === ':|' ? '|:|' : '|:') : bar, end: +end || 0, pickup: !!pk };
});
const order = (text) => unroll(bars(text)).map((m) => m.id).join('');

test('repeats play twice', () => {
  assert.equal(order('a b c d'), 'abcd');
  assert.equal(order('a b |:c d:| e'), 'abcdcde');
  assert.equal(order('a b:| c'), 'ababc'); // no |: goes back to the start
  assert.equal(order('a b:| c d:| e'), 'ababcdcde'); // ...or to just after the last repeat
  assert.equal(order('a |:b:| c'), 'abbc');
});

test('first and second endings', () => {
  assert.equal(order('a |:b [1c [1d:| [2e f'), 'abcdbef');
  assert.equal(order('|:a [1b:| [2c|| |:d [1e:| [2f g'), 'abacdedfg');
});

test('a double repeat ends one repeat and starts the next', () => {
  assert.equal(order('|:a b:|: c d:| e'), 'ababcdcde');
});

test('after a pickup the repeat goes back to the first full measure', () => {
  assert.equal(order("'p a b:| c"), 'pababc');
  assert.equal(order("'|:p a b:| c"), 'pabpabc'); // unless the repeat sign is on the pickup
});

test('malformed repeats end and never throw', () => {
  assert.equal(order('a [2b c'), 'abc'); // 2nd ending alone
  assert.equal(order('a [1b c'), 'abc'); // 1st ending without a repeat
  assert.equal(order('|:a |:b c:| d:| e'), 'abcbcdde'); // nested: each end repeats once, from the latest start
  assert.equal(order('a:| |:b:| c'), 'aabbc');
  assert.equal(order("'p:| a"), 'pa'); // an end inside the pickup has nothing to go back to
  assert.equal(order('|:a [1b [2c:| d'), 'abcacd'); // endings in the wrong order
  assert.deepEqual(unroll([]), []);
  const many = Array.from({ length: 60 }, (_, i) => ({ id: i, bar: ['|:', ':|', ':|:', '|:|', '||', ''][i % 6], end: i % 4 === 1 ? 1 : i % 7 === 2 ? 2 : 0 }));
  assert.ok(unroll(many).length <= 120);
});

test('a capo takes frets away at the top', () => {
  const tab0 = assignTab(one('E6:1')), tab5 = assignTab(resolve([{ measures: [{ v: ['E6:1'] }] }], 'std', 5), 'std', 5);
  assert.deepEqual(tab(tab0[0]), ['1/12']);
  assert.deepEqual(tab(tab5[0]), ['1/12']); // frets count from the capo, the score is read as written
  assert.deepEqual(resolve([{ measures: [{ v: ['B6:1'] }] }], 'std', 0)[0].issues, []); // fret 19
  assert.deepEqual(resolve([{ measures: [{ v: ['B6:1'] }] }], 'std', 2)[0].issues, ['a note above the fretboard']);
  const [m] = assignTab(resolve([{ measures: [{ v: ['B5:1'] }] }], 'std', 9), 'std', 9); // capo 9 leaves 10 frets: 1st string fret 7, not 2nd string fret 12
  assert.deepEqual(tab(m), ['1/7']);
  const [high] = assignTab(resolve([{ measures: [{ v: ['F#6:1'] }] }], 'std', 9), 'std', 9); // would need fret 14
  assert.deepEqual(high.issues, ['a note above the fretboard']);
  assert.equal(high.slices[0].notes[0].fret, null);
});
