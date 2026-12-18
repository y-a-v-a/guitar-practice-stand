import test from 'node:test';
import assert from 'node:assert/strict';
import { assignTab, formatToken, parseToken, resolve, sections } from '../site/music.js';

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
