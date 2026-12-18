import test from 'node:test';
import assert from 'node:assert/strict';
import { assignTab, formatToken, parseToken, resolve, sections, unroll, PLAYS } from '../site/music.js';

const arp = (mel, b, g) => mel.map((n) => `${n}:8t ${b}:8t ${g}:8t`).join(' ');
const ROMANCE = [{ key: 1, time: '3/4', measures: [
  { v: [arp(['B5', 'B5', 'B5'], 'B4', 'G4'), 'E3:2.'] }, { v: [arp(['B5', 'A5', 'G5'], 'B4', 'G4'), 'E3:2.'] },
  { v: [arp(['E6', 'D6', 'C6'], 'B4', 'G4'), 'E3:2.'] }, { v: [arp(['C6', 'B5', 'A5'], 'E5', 'C5'), 'A3:2.'] },
] }];
const one = (v, key = 0, time = '4/4') => resolve([{ key, time, measures: [].concat(v).map((x) => ({ v: [].concat(x) })) }]);
const midi = (ms) => ms.flatMap((m) => m.slices.flatMap((s) => s.notes.map((n) => n.midi)));
const tab = (m) => m.slices.map((s) => s.notes.map((n) => `${n.str}/${n.fret}`).join('+'));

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
  assert.equal(order('|:a |:b c:| d'), 'abcbcd'); // a start without an end is ignored
  assert.equal(order('|:a |:b |:c:| d'), 'abccd');
  assert.equal(order('a:| |:b:| c'), 'aabbc');
  assert.equal(order("'p:| a"), 'pa'); // an end inside the pickup has nothing to go back to
  assert.equal(order('|:a [1b [2c:| d'), 'abcacd'); // endings in the wrong order
  assert.deepEqual(unroll([]), []);
  const many = Array.from({ length: 60 }, (_, i) => ({ id: i, bar: ['|:', ':|', ':|:', '|:|', '||', ''][i % 6], end: i % 4 === 1 ? 1 : i % 7 === 2 ? 2 : 0 }));
  assert.ok(unroll(many).length <= 120);
  // starts nested deeper and deeper, then as many ends: capped at PLAYS times the measures, every measure kept in order once at least
  const deep = bars(Array.from({ length: 40 }, (_, i) => (i < 20 ? '|:' : '') + String.fromCharCode(97 + (i % 26)) + (i >= 20 ? ':|' : '')).join(' '));
  const got = unroll(deep);
  assert.equal(PLAYS, 16);
  assert.ok(got.length <= 40 * PLAYS && got.length >= 40);
  assert.deepEqual(got.slice(0, 21), deep.slice(0, 21));
  // random bars and endings never hang or throw
  const r = ((s) => () => ((s = (s * 16807) % 2147483647) / 2147483647))(5);
  for (let k = 0; k < 300; k++) {
    const ms = Array.from({ length: 1 + Math.floor(r() * 30) }, (_, i) => ({ id: i, bar: ['|:', ':|', ':|:', '|:|', '||', '', '', ''][Math.floor(r() * 8)], end: [0, 0, 1, 2][Math.floor(r() * 4)], pickup: i === 0 && r() < 0.2 }));
    assert.ok(unroll(ms).length <= ms.length * PLAYS);
  }
  // a thousand nested starts and ends: still capped, and quick
  const t0 = performance.now(), huge = bars(Array.from({ length: 1000 }, (_, i) => (i < 500 ? '|:' : '') + 'a' + (i >= 500 ? ':|' : '')).join(' '));
  assert.ok(unroll(huge).length <= 1000 * PLAYS && performance.now() - t0 < 500);
});

test('nested repeats: the inner one plays twice on each pass of the outer one', () => {
  assert.equal(order('|:a |:b c:| d:| e'), 'abcbcdabcbcde');
  assert.equal(order('x |:a |:b:| c:| y'), 'xabbcabbcy');
  // endings of the inner and of the outer repeat
  assert.equal(order('|:a |:b [1c:| [2d e:| f'), 'abcbdeabcbdef');
  assert.equal(order('|:a |:b:| [1c:| [2d'), 'abbcabbd');
  // after a nested repeat, a :| without |: still goes back to just after it
  assert.equal(order('|:a |:b:| c:| d e:| f'), 'abbcabbcdedef');
});

test('repeats nested three and four deep play in full', () => {
  const three = 'abcdecdefbcdecdefg';
  assert.equal(order('|:a |:b |:c d e:| f:| g:| h'), three + three + 'h'); // 37 measures from 8
  const inner = 'cddecdde', mid = 'b' + inner + 'f', outer = 'a' + mid + mid + 'g';
  assert.equal(order('|:a |:b |:c |:d:| e:| f:| g:| h'), outer + outer + 'h'); // 45 from 8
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

test('a capo limits grace notes too', () => {
  const grace = (v, capo) => { const [m] = assignTab(resolve([{ measures: [{ v: [v] }] }], 'std', capo), 'std', capo); return [m.voices[0].events[0].graces[0].notes[0], m]; };
  const [hi, m] = grace('~B6:8 E5:1', 9); // would need fret 19 on string 1, only 10 are left
  assert.deepEqual([hi.str, hi.fret], [0, null]);
  assert.deepEqual(m.issues, ['a note above the fretboard']);
  const [ok, m2] = grace('~D6:8 E5:1', 9); // the top fret, 10 from the capo
  assert.deepEqual([ok.str, ok.fret, m2.issues], [1, 10, []]);
  const [off] = grace('~B5:8 E5@2:1', 9); // on the main note's string 2 it would be fret 12: it moves to string 1
  assert.deepEqual([off.str, off.fret], [1, 7]);
  const [low] = grace('~F6:8 G6:1', 0); // without a capo, still on the main note's string
  assert.deepEqual([low.str, low.fret], [1, 13]);
});
