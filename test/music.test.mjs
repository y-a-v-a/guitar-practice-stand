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

/* ---------- tokens ---------- */

import { KEY_SPEC, Q, TUNINGS, asText, keyAlter, meter, pitchName, spanName, splitVoice } from '../site/music.js';

// a tiny seeded random source, so a failing case can be replayed
const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (r, a) => a[Math.floor(r() * a.length)];

test('token lengths in ticks: plain, dotted, double dotted, every tuplet', () => {
  const ticks = (t) => parseToken(t).ticks;
  assert.equal(Q, 1680);
  assert.deepEqual(['C5:1', 'C5:2', 'C5:4', 'C5:8', 'C5:16', 'C5:32', 'C5:64'].map(ticks), [6720, 3360, 1680, 840, 420, 210, 105]);
  assert.equal(ticks('C5:4.'), 2520);
  assert.equal(ticks('C5:4..'), 2940);
  assert.equal(ticks('C5:2..'), 5880);
  assert.equal(ticks('C5:8t'), 560);
  assert.equal(ticks('C5:8t3'), 560);
  assert.equal(ticks('C5:16t5'), 336); // five in the time of four
  assert.equal(ticks('C5:16t6'), 280);
  assert.equal(ticks('C5:16t7'), 240);
  assert.equal(ticks('C5:4.t'), 1680); // a dotted triplet quarter is a quarter
  // three triplet eighths, five quintuplet sixteenths, seven septuplet sixteenths fill a quarter
  assert.equal(3 * ticks('C5:8t'), Q);
  assert.equal(5 * ticks('C5:16t5'), Q);
  assert.equal(7 * ticks('C5:16t7'), Q);
  assert.equal(6 * ticks('C5:16t6'), Q);
});

test('token fields: grace, rest, space, tie, slur, chord, marks', () => {
  const t = parseToken('~C#5@2=3!m+Ebb4+Gn4:16._^');
  assert.equal(t.grace, true);
  assert.equal(t.base, 16);
  assert.equal(t.dots, 1);
  assert.equal(t.tie, true);
  assert.equal(t.slur, true);
  assert.deepEqual(t.notes, [
    { step: 'C', acc: '#', oct: 5, string: 2, finger: 3, rh: 'm' },
    { step: 'E', acc: 'bb', oct: 4, string: 0, finger: null, rh: '' },
    { step: 'G', acc: 'n', oct: 4, string: 0, finger: null, rh: '' },
  ]);
  assert.deepEqual([parseToken('r:4').rest, parseToken('r:4').space, parseToken('r:4').notes], [true, false, []]);
  assert.deepEqual([parseToken('s:2').rest, parseToken('s:2').space], [true, true]);
  assert.equal(parseToken('C5=0:4').notes[0].finger, 0); // open string marked with 0
  assert.equal(parseToken('Cx5:4').notes[0].acc, 'x');
});

test('marks written after the length are moved back in front of it', () => {
  for (const [after, canon] of [['G5:4=0', 'G5=0:4'], ['G4:8.@3', 'G4@3:8.'], ['G#4:16t^@3=1!i', 'G#4@3=1!i:16t^'], ['~G5:8@2', '~G5@2:8'], ['B4:2_!p', 'B4!p:2_'], ['A4:16t5@4', 'A4@4:16t5']]) {
    assert.equal(formatToken(parseToken(after)), canon, after);
  }
});

test('invalid tokens read as null, never throw', () => {
  for (const bad of ['', 'E5', ':4', 'E5:3', 'E5:4...', 'E5:4t2', 'E5:4t4', 'e5:4', 'H5:4', 'E5@0:4', 'E5@7:4', 'E5=5:4', 'E5!x:4', 'E10:4', 'E5:2:4', 'r+E5:4', 'C4+:4', '+C4:4', ' E5:4', 'E5:4 ', 'E5:128', 'E5:4%', '~~E5:4', 'E#b5:4', 'C4+E4:4@2', 'R:4', 'S:4']) {
    assert.equal(parseToken(bad), null, JSON.stringify(bad));
  }
});

test('property: any generated token round-trips exactly through formatToken', () => {
  const r = rng(7);
  const note = () => pick(r, 'CDEFGAB') + pick(r, ['', '', '#', 'b', 'n', '##', 'bb', 'x']) + pick(r, [2, 3, 4, 5, 6]) + (r() < 0.3 ? '@' + (1 + Math.floor(r() * 6)) : '') + (r() < 0.3 ? '=' + Math.floor(r() * 5) : '') + (r() < 0.2 ? '!' + pick(r, 'pima') : '');
  for (let i = 0; i < 3000; i++) {
    const body = r() < 0.1 ? 'r' : r() < 0.05 ? 's' : Array.from({ length: 1 + Math.floor(r() * 4) }, note).join('+');
    const tok = (r() < 0.1 && body !== 'r' && body !== 's' ? '~' : '') + body + ':' + pick(r, [1, 2, 4, 8, 16, 32, 64]) + pick(r, ['', '', '.', '..']) + pick(r, ['', '', 't', 't3', 't5', 't6', 't7']) + pick(r, ['', '', '_', '^', '_^']);
    const p = parseToken(tok);
    assert.ok(p, tok);
    assert.equal(formatToken(p), tok);
    assert.deepEqual(parseToken(formatToken(p)), p);
  }
});

test('fuzz: random strings never make parseToken throw, and what parses re-parses the same', () => {
  const r = rng(11), alphabet = 'ABCDEFGHrs~#bnx0123456789:.t_^@=!+pima -';
  for (let i = 0; i < 5000; i++) {
    const s = Array.from({ length: Math.floor(r() * 14) }, () => pick(r, alphabet)).join('');
    const p = parseToken(s);
    if (p) assert.deepEqual(parseToken(formatToken(p)), p, s);
  }
});

test('splitVoice: whitespace of any kind, and junk input', () => {
  assert.deepEqual(splitVoice('  C5:4\tD5:4\n E5:2 '), ['C5:4', 'D5:4', 'E5:2']);
  assert.deepEqual(splitVoice(''), []);
  assert.deepEqual(splitVoice(null), []);
  assert.deepEqual(splitVoice(undefined), []);
  assert.deepEqual(splitVoice(42), ['42']);
});

/* ---------- key and meter ---------- */

test('keyAlter: every key from 7 flats to 7 sharps', () => {
  const SHARPS = 'FCGDAEB', FLATS = 'BEADGCF';
  for (let key = -7; key <= 7; key++) {
    const got = Object.fromEntries([...'CDEFGAB'].map((s) => [s, keyAlter(s, key)]));
    const want = Object.fromEntries([...'CDEFGAB'].map((s) => [s, key > 0 && SHARPS.indexOf(s) < key ? 1 : key < 0 && FLATS.indexOf(s) < -key ? -1 : 0]));
    assert.deepEqual(got, want, `key ${key}`);
    assert.equal(Object.values(got).filter(Boolean).length, Math.abs(key));
  }
  assert.deepEqual([-7, -1, 0, 1, 2, 6, 7].map(KEY_SPEC), ['Cb', 'F', 'C', 'G', 'D', 'F#', 'C#']);
  assert.equal(KEY_SPEC(99), 'C');
});

test('the key applies to every octave, a printed natural cancels it', () => {
  const ms = resolve([{ key: 2, time: '4/4', measures: [{ v: ['F4:4 C5:4 F5:4 C6:4'] }, { v: ['Fn4:4 Cn5:4 F5:4 C6:4'] }] }]);
  assert.deepEqual(midi(ms), [54, 61, 66, 73, 53, 60, 66, 73]);
  const flats = resolve([{ key: -3, time: '4/4', measures: [{ v: ['B4:4 E5:4 A4:4 D5:4'] }] }]);
  assert.deepEqual(midi(flats), [58, 63, 56, 62]);
});

test('meter: simple and compound beats and lengths', () => {
  const m = (t) => { const x = meter(t); return [x.n, x.d, x.len / Q, x.beat / Q, x.compound]; };
  assert.deepEqual(m('4/4'), [4, 4, 4, 1, false]);
  assert.deepEqual(m('3/4'), [3, 4, 3, 1, false]);
  assert.deepEqual(m('2/4'), [2, 4, 2, 1, false]);
  assert.deepEqual(m('2/2'), [2, 2, 4, 2, false]);
  assert.deepEqual(m('3/2'), [3, 2, 6, 2, false]);
  assert.deepEqual(m('3/8'), [3, 8, 1.5, 0.5, false]);
  assert.deepEqual(m('6/8'), [6, 8, 3, 1.5, true]);
  assert.deepEqual(m('9/8'), [9, 8, 4.5, 1.5, true]);
  assert.deepEqual(m('12/8'), [12, 8, 6, 1.5, true]);
  assert.deepEqual(m('5/4'), [5, 4, 5, 1, false]);
  assert.deepEqual(m('6/16'), [6, 16, 1.5, 0.75, true]);
  for (const junk of [undefined, null, '', 'C', '4/4/4', 'three']) assert.deepEqual(m(junk), [4, 4, 4, 1, false], String(junk));
});

test('pitchName and spanName', () => {
  assert.deepEqual([40, 45, 50, 55, 59, 64, 61, 70].map(pitchName), ['E', 'A', 'D', 'G', 'B', 'E', 'C♯', 'B♭']);
  assert.equal(spanName([{ no: 3 }]), 'Measure 3');
  assert.equal(spanName([{ no: 3 }, { no: 4 }, { no: 5 }]), 'Measures 3–5');
  assert.equal(spanName([{ no: 0 }, { no: 2 }]), 'Pickup to 2');
});

/* ---------- resolve ---------- */

const lines1 = (measures, o = {}) => resolve([{ key: 0, time: '4/4', ...o, measures }], o.tuning);

test('an accidental tied over the barline carries into the next measure, then the key returns', () => {
  const ms = lines1([{ v: ['C5:2 F#5:2_'] }, { v: ['F5:2 F5:2'] }]);
  assert.deepEqual(midi(ms), [60, 66, 66, 65]);
  // in G major a natural tied over stays natural for the tied note only
  const g = resolve([{ key: 1, time: '4/4', measures: [{ v: ['Fn5:1_'] }, { v: ['F5:2 F5:2'] }] }]);
  assert.deepEqual(midi(g), [65, 65, 66]);
  // an accidental not tied over is forgotten at the barline
  assert.deepEqual(midi(lines1([{ v: ['F#5:1'] }, { v: ['F5:1'] }])), [66, 65]);
  // a tie that ends inside the measure does not carry
  assert.deepEqual(midi(lines1([{ v: ['F#5:2_ F#5:2'] }, { v: ['F5:1'] }])), [66, 66, 65]);
  // a tie at the end of the lower voice carries too
  assert.deepEqual(midi(lines1([{ v: ['C5:1', 'F#4:2 F4:2_'] }, { v: ['C5:1', 'F4:1'] }])), [60, 54, 54, 60, 54]);
});

test('accidentals: only the same octave, across voices, and grace notes count', () => {
  assert.deepEqual(midi(lines1([{ v: ['F#5:4 F4:4 F5:4 F#4:4'] }])), [66, 53, 66, 54]);
  assert.deepEqual(midi(lines1([{ v: ['C5:2 F5:2', 'F#5:2 r:2'] }])), [60, 66, 66]); // the bass's F# at beat 1 applies to the melody's later F
  const g = lines1([{ v: ['~F#5:16 F5:1'] }]);
  assert.equal(g[0].voices[0].events[0].graces[0].notes[0].midi, 66);
  assert.deepEqual(midi(g), [66]);
  assert.deepEqual(midi(lines1([{ v: ['Ebb5:4 E5:4 Ex5:4 E5:4'] }])), [62, 62, 66, 66]);
});

test('written pitch sounds an octave lower: the open strings', () => {
  assert.deepEqual(midi(lines1([{ v: ['E3:4 A3:4 D4:4 G4:4'] }, { v: ['B4:2 E5:2'] }])), [40, 45, 50, 55, 59, 64]);
});

test('key and meter changes in the middle of a line', () => {
  const ms = lines1([{ v: ['F5:1'] }, { v: ['F5:2.'], time: '3/4', key: 1 }, { v: ['F5:2.'] }, { v: ['F5:2'], time: '2/4', key: -1 }]);
  assert.deepEqual(ms.map((m) => [m.key, m.time, m.len / Q]), [[0, '4/4', 4], [1, '3/4', 3], [1, '3/4', 3], [-1, '2/4', 2]]);
  assert.deepEqual(ms.map((m) => [m.showKey, m.showTime]), [[true, true], [true, true], [false, false], [true, true]]);
  assert.deepEqual(midi(ms), [65, 66, 66, 65]);
  assert.ok(ms.every((m) => !m.issues.length));
  assert.deepEqual(ms.map((m) => m.at / Q), [0, 4, 7, 10]);
});

test('key and meter carry from line to line, and a line can change them', () => {
  const ms = resolve([
    { key: 1, time: '3/4', measures: [{ v: ['F5:2.'] }] },
    { measures: [{ v: ['F5:2.'] }] }, // nothing given: keeps G major and 3/4
    { key: -2, time: '2/4', measures: [{ v: ['B4:2'] }, { v: ['E5:2'] }] },
  ]);
  assert.deepEqual(ms.map((m) => [m.id, m.key, m.time]), [['0.0', 1, '3/4'], ['1.0', 1, '3/4'], ['2.0', -2, '2/4'], ['2.1', -2, '2/4']]);
  assert.deepEqual(midi(ms), [66, 66, 58, 63]);
  assert.ok(ms.every((m) => !m.issues.length));
});

test('a key or meter change at the start of a line is shown', () => {
  const ms = resolve([{ key: 0, time: '4/4', measures: [{ v: ['C5:1'] }] }, { key: 2, time: '3/4', measures: [{ v: ['C5:2.'] }] }]);
  assert.deepEqual([ms[1].showKey, ms[1].showTime], [true, true]);
});

test('measure ids, numbers and positions', () => {
  const ms = resolve([{ key: 0, time: '3/4', measures: [{ v: ['G4:4'] }, { v: ['C5:2.'] }, { v: ['C5:2.'] }] }, { measures: [{ v: ['C5:2.'] }, { v: ['C5:2.'] }] }]);
  assert.deepEqual(ms.map((m) => m.id), ['0.0', '0.1', '0.2', '1.0', '1.1']);
  assert.deepEqual(ms.map((m) => [m.li, m.mi]), [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1]]);
  assert.deepEqual(ms.map((m) => m.no), [0, 1, 2, 3, 4]);
  assert.deepEqual(ms.map((m) => m.pickup), [true, false, false, false, false]);
  assert.deepEqual(ms.map((m) => m.at / Q), [0, 1, 4, 7, 10]);
  assert.deepEqual(ms.map((m) => m.len / Q), [1, 3, 3, 3, 3]);
});

test('only the very first measure can be a pickup; a short later measure is flagged instead', () => {
  const ms = resolve([{ key: 0, time: '4/4', measures: [{ v: ['C5:1'] }, { v: ['C5:2'] }] }, { measures: [{ v: ['C5:4'] }] }]);
  assert.deepEqual(ms.map((m) => m.pickup), [false, false, false]);
  assert.deepEqual(ms.map((m) => m.no), [1, 2, 3]);
  assert.deepEqual(ms.map((m) => m.issues.length), [0, 1, 1]);
  assert.match(ms[1].issues[0], /voice 1 adds up to 2 beats instead of 4/);
  // a short measure still takes its full length in time
  assert.equal(ms[2].at, 8 * Q);
});

test('issues: voices too long or too short, unreadable tokens, empty measures, notes out of range', () => {
  const ms = lines1([{ v: ['C5:1 D5:4', 'C4:1'] }, { v: ['C5:1', 'C4:2'] }, { v: ['C5:1 Q9:4'] }, { v: [] }, { v: ['D3:1'] }, { v: ['C7:1'] }, { v: ['~C2:16 C5:1'] }]);
  assert.match(ms[0].issues.join(), /voice 1 adds up to 5 beats instead of 4/);
  assert.equal(ms[0].len, 5 * Q, 'a long measure takes its real length');
  assert.match(ms[1].issues.join(), /voice 2 adds up to 2 beats instead of 4/);
  assert.match(ms[2].issues.join(), /can't read “Q9:4”/);
  assert.deepEqual(ms[3].issues, ['nothing read here']);
  assert.deepEqual(ms[4].issues, ['a note below the lowest string']);
  assert.deepEqual(ms[5].issues, ['a note above the fretboard']);
  // issues are not repeated
  const dup = lines1([{ v: ['D3:4 D3:4 D3:4 D3:4'] }]);
  assert.deepEqual(dup[0].issues, ['a note below the lowest string']);
  // marked unsure by the reader
  assert.equal(resolve([{ measures: [{ v: ['C5:1'], unsure: true }] }])[0].unsure, true);
});

test('the playable range follows the tuning', () => {
  const ms = (tuning) => resolve([{ key: 0, time: '4/4', measures: [{ v: ['D3:1'] }, { v: ['C#3:1'] }, { v: ['B6:1'] }, { v: ['C7:1'] }] }], tuning).map((m) => m.issues.join());
  assert.deepEqual(ms('std'), ['a note below the lowest string', 'a note below the lowest string', '', 'a note above the fretboard']);
  assert.deepEqual(ms('dropD'), ['', 'a note below the lowest string', '', 'a note above the fretboard']);
  assert.deepEqual(ms('gd'), ['', 'a note below the lowest string', '', 'a note above the fretboard']);
  assert.deepEqual(ms('nonsense'), ms('std'));
  assert.deepEqual(Object.keys(TUNINGS).slice(0, 4), ['std', 'dropD', 'gd', 'lute']);
});

test('a measure split by a repeat barline is not flagged, and takes its real length', () => {
  const ms = resolve([{ key: 0, time: '3/4', measures: [{ v: ['C5:2.'] }, { v: ['C5:2'], bar: ':|' }, { v: ['C5:4'] }, { v: ['C5:2.'] }] }]);
  assert.ok(ms.every((m) => !m.issues.length), JSON.stringify(ms.map((m) => m.issues)));
  assert.deepEqual(ms.map((m) => m.len / Q), [3, 2, 1, 3]);
  assert.deepEqual(ms.map((m) => m.at / Q), [0, 3, 5, 6]);
  for (const bar of ['||', ':|:']) {
    const x = resolve([{ key: 0, time: '4/4', measures: [{ v: ['C5:1'] }, { v: ['C5:2'], bar }, { v: ['C5:2'] }] }]);
    assert.ok(x.every((m) => !m.issues.length), bar);
  }
  // the second half, which carries the |: , is not flagged
  const start = resolve([{ key: 0, time: '4/4', measures: [{ v: ['C5:1'] }, { v: ['C5:2'] }, { v: ['C5:2'], bar: '|:' }, { v: ['C5:1'] }] }]);
  assert.deepEqual(start[2].issues, []);
  // a short measure next to an ordinary barline is still flagged
  const plain = resolve([{ key: 0, time: '4/4', measures: [{ v: ['C5:1'] }, { v: ['C5:2'], bar: '|]' }] }]);
  assert.equal(plain[1].issues.length, 1);
});

test('the first half of a measure split by a repeat start is not flagged either', () => {
  const ms = resolve([{ key: 0, time: '4/4', measures: [{ v: ['C5:1'] }, { v: ['C5:2'] }, { v: ['C5:2'], bar: '|:' }, { v: ['C5:1'] }] }]);
  assert.deepEqual(ms.map((m) => m.issues.length), [0, 0, 0, 0]);
});

test('the two halves of a measure split by a repeat share one measure number', () => {
  const ms = resolve([{ key: 0, time: '3/4', measures: [{ v: ['C5:2.'] }, { v: ['C5:2'], bar: ':|' }, { v: ['C5:4'] }, { v: ['C5:2.'] }] }]);
  assert.deepEqual(ms.map((m) => m.no), [1, 2, 2, 3]);
});

test('slices: notes of all voices grouped by onset, rests left out, durations to the next onset', () => {
  const [m] = lines1([{ v: ['C5:4 r:4 E5:2', 'C4:2 G4:2'] }]);
  assert.deepEqual(m.slices.map((s) => [s.t / Q, s.dur / Q, s.notes.map((n) => n.midi)]), [[0, 2, [60, 48]], [2, 2, [64, 55]]]);
  assert.deepEqual(m.slices[0].notes.map((n) => n.dur / Q), [1, 2]);
  const [sp] = lines1([{ v: ['s:2 C5:2'] }]);
  assert.deepEqual(sp.slices.map((s) => s.t / Q), [2]);
});

test('fuzz: odd shapes and garbage never make resolve, assignTab or sections throw', () => {
  const r = rng(5), junk = () => pick(r, [null, undefined, 0, 7, '', 'x', 'C5:4', 'C5:1', 'r:2 C5:2_', 'C5+E5+G5+C6+E6+G6+C7:4', '~D5:16', 'H5:4', {}, [], true, NaN, '  ', 'C5:4 '.repeat(40)]);
  const shapes = [
    [], [null], [{}], [{ measures: null }], [{ measures: [] }], [{ key: 'x', time: 5, measures: [{ v: ['C5:1'] }] }], [{ key: NaN, time: '4/0', measures: [{ v: ['C5:1'] }] }],
    [{ time: '0/4', measures: [{ v: ['C5:1'] }, { v: ['C5:1'] }] }], [{ measures: [{ v: [null, 5, 'C5:1'] }] }], [{ measures: [{}] }], [{ measures: [{ v: [] }] }], [{ measures: [{ v: ['C5:1'], bar: 7, end: 'x', pos: 3 }] }],
  ];
  for (let i = 0; i < 300; i++) shapes.push(Array.from({ length: Math.floor(r() * 3) }, () => (r() < 0.1 ? junk() : { key: r() < 0.5 ? Math.floor(r() * 15) - 7 : junk(), time: pick(r, ['3/4', '6/8', null, undefined, '2/2', 'x']), measures: Array.from({ length: Math.floor(r() * 4) }, () => ({ v: Array.from({ length: Math.floor(r() * 3) }, junk).map((x) => (typeof x === 'string' ? x : String(x ?? ''))), bar: pick(r, [undefined, '', ':|', '|:', '||', ':|:', '|]']) })) })));
  for (const lines of shapes) {
    for (const tuning of ['std', 'gd']) {
      const ms = assignTab(resolve(lines, tuning), tuning);
      for (const s of sections(ms)) assert.ok(Number.isFinite(s.hard), JSON.stringify(lines));
      asText(ms);
    }
  }
});

test('corrupt stored measures do not crash the whole piece', () => {
  for (const lines of [[{ measures: [null] }], [{ measures: [{ v: 'C5:1' }] }], [{ measures: 'abc' }]]) {
    assert.doesNotThrow(() => resolve(lines), JSON.stringify(lines));
  }
});

/* ---------- sections ---------- */

const bars = (list, o = {}) => assignTab(resolve([{ key: 0, time: '4/4', measures: list.map((b) => (typeof b === 'string' ? { v: ['C5:1'], bar: b } : b)), ...o }]));
const names = (ms, size) => sections(ms, size).map((s) => s.name);

test('sections: sizes 1, 2, 4, 8 and a lone last measure joined to the one before', () => {
  const ms = bars(Array(7).fill(''));
  assert.deepEqual(names(ms, 1), ['Measure 1', 'Measure 2', 'Measure 3', 'Measure 4', 'Measure 5', 'Measure 6', 'Measure 7']);
  assert.deepEqual(names(ms, 2), ['Measures 1–2', 'Measures 3–4', 'Measures 5–7']);
  assert.deepEqual(names(ms, 4), ['Measures 1–4', 'Measures 5–7']);
  assert.deepEqual(names(ms, 8), ['Measures 1–7']);
  assert.deepEqual(names(bars(Array(5).fill('')), 4), ['Measures 1–5']);
  assert.deepEqual(sections([], 2), []);
});

test('sections: automatic size is 4 measures, or 2 when measures are busy', () => {
  assert.deepEqual(names(bars(Array(8).fill('')), 0), ['Measures 1–4', 'Measures 5–8']);
  const busy = Array(8).fill({ v: ['C5:8 D5:8 E5:8 F5:8 G5:8 A5:8 B5:8 C6:8'] });
  assert.deepEqual(names(bars(busy), 0), ['Measures 1–2', 'Measures 3–4', 'Measures 5–6', 'Measures 7–8']);
});

test('sections: a pickup rides along with the first section and does not count', () => {
  const ms = bars([{ v: ['G4:4'] }, ...Array(4).fill('')]);
  assert.deepEqual(names(ms, 2), ['Pickup to 2', 'Measures 3–4']);
  assert.deepEqual(names(ms, 1), ['Pickup to 1', 'Measure 2', 'Measure 3', 'Measure 4']);
  assert.deepEqual(names(bars([{ v: ['G4:4'] }]), 2), ['Pickup']); // a piece that is only a pickup
  assert.equal(spanName([{ no: 0, pickup: true }]), 'Pickup');
});

test('sections: with a pickup, a lone last measure is still joined to the one before', () => {
  assert.deepEqual(names(bars([{ v: ['G4:4'] }, ...Array(5).fill('')]), 4), ['Pickup to 5']);
});

test('sections: repeat signs and double bars end a section', () => {
  const ms = bars(['', '', ':|', '|:', '', '', '', '|]']);
  assert.deepEqual(names(ms, 4), ['Measures 1–3', 'Measures 4–8']);
  assert.deepEqual(names(ms, 2), ['Measures 1–3', 'Measures 4–5', 'Measures 6–8']);
  assert.deepEqual(names(bars(['', '||', '', '']), 4), ['Measures 1–2', 'Measures 3–4']);
  // a lone measure after a repeat or double bar is not merged back across it
  assert.deepEqual(names(bars(['', ':|', ':|']), 2), ['Measures 1–2', 'Measure 3']);
  assert.deepEqual(names(bars(['', '||', '']), 2), ['Measures 1–2', 'Measure 3']);
});

test('sections never merge a lone measure back across a repeat or final barline', () => {
  assert.deepEqual(names(bars(['', ':|:', ':|']), 2), ['Measures 1–2', 'Measure 3']);
  assert.deepEqual(names(bars(['', '|]', '']), 2), ['Measures 1–2', 'Measure 3']);
  assert.deepEqual(names(bars(['', '', '|:']), 2), ['Measures 1–2', 'Measure 3']);
});

test('property: sections cover every measure once, in order, with stable ids and finite difficulty', () => {
  const r = rng(3);
  for (let i = 0; i < 200; i++) {
    const n = 1 + Math.floor(r() * 14);
    const list = Array.from({ length: n }, (_, k) => (k === 0 && r() < 0.3 ? { v: ['G4:4'] } : { v: [pick(r, ['C5:1', 'C5:2 E5:2', 'C5:8 D5:8 E5:8 F5:8 G5:8 A5:8 B5:8 C6:8', 'C5+E5+G5:1']), pick(r, ['', 'C4:1', 'C4:2 G3:2'])].filter(Boolean), bar: pick(r, ['', '', '', ':|', '|:', '||', '|]']) }));
    const ms = bars(list);
    for (const size of [0, 1, 2, 4, 8]) {
      const secs = sections(ms, size);
      assert.deepEqual(secs.flatMap((s) => s.ms.map((m) => m.id)), ms.map((m) => m.id));
      secs.forEach((s, k) => {
        assert.equal(s.i, k);
        assert.equal(s.id, s.ms[0].id);
        assert.ok(s.ms.length > 0);
        assert.ok(Number.isFinite(s.hard) && s.hard >= 0);
        assert.ok(s.why.length > 0 && s.why.every((w) => typeof w === 'string' && w.length));
        assert.equal(s.name, spanName(s.ms));
        // a section never runs past an end repeat or double bar
        s.ms.slice(0, -1).forEach((m) => assert.ok(!/(:\||\|\|)$/.test(m.bar), `section ${s.name} runs past ${m.bar}`));
      });
      // the same input gives the same sections
      assert.deepEqual(sections(ms, size).map((s) => s.id), secs.map((s) => s.id));
    }
  }
});

test('section difficulty: shifts, barres and stretches make a section harder and say why', () => {
  const easy = sections(bars([{ v: ['E5:4 B4:4 G4:4 E5:4'] }]), 1)[0];
  const barre = sections(bars([{ v: ['F3+C4+F4+A4+C5+F5:1'] }]), 1)[0];
  const shift = sections(bars([{ v: ['F5:4 F6:4 F5:4 F6:4'] }]), 1)[0];
  assert.deepEqual(easy.why, ['stays in one position']);
  assert.ok(barre.why.some((w) => /barre at fret 1/.test(w)), barre.why.join());
  assert.ok(shift.why.some((w) => /shift from position/.test(w)), shift.why.join());
  assert.ok(barre.hard > easy.hard && shift.hard > easy.hard);
  const two = sections(bars([{ v: ['E5:2 B4:2', 'E3:1'] }]), 1)[0];
  assert.equal(two.multi, true);
  assert.deepEqual(two.why, ['two voices to balance']);
  const fast = sections(bars([{ v: ['C5:16 D5:16 E5:16 F5:16 G5:16 F5:16 E5:16 D5:16 C5:16 D5:16 E5:16 F5:16 G5:16 F5:16 E5:16 D5:16'] }]), 1)[0];
  assert.ok(fast.why.includes('fast notes'));
});

/* ---------- asText ---------- */

test('asText: one line per measure with tokens per voice and the tab in use', () => {
  const ms = assignTab(resolve([{ key: 1, time: '3/4', measures: [{ v: ['G4:4'] }, { v: ['B4:4 D5:4 G5:4', 'G3:2.'] }] }]));
  const text = asText(ms);
  assert.equal(text, [
    'm0 (3/4, key G major signature): voice1 G4:4',
    '   tab in use: s3f0',
    'm1 (3/4, key G major signature): voice1 B4:4 D5:4 G5:4 | voice2 G3:2.',
    '   tab in use: s2f0+s6f3 s2f3 s1f3',
  ].join('\n'));
  assert.equal(asText([]), '');
});

test('a pickup before a repeat start rides along with the first section', () => {
  const ms = bars([{ v: ['G4:4'] }, '|:', '', '', ':|']);
  assert.deepEqual(names(ms, 2), ['Pickup to 2', 'Measures 3–4']);
});

/* ---------- fixed bugs ---------- */

test('an accidental tied over the barline stays in its own voice', () => {
  assert.deepEqual(midi(lines1([{ v: ['F#5:1_', 'r:1'] }, { v: ['F5:1', 'F5:1'] }])), [66, 66, 65]);
  // and only the tied note: the same voice's next F is natural again
  assert.deepEqual(midi(lines1([{ v: ['F#5:1_'] }, { v: ['F5:2 F5:2'] }])), [66, 66, 65]);
});

test('whole measures next to a repeat are still checked, and halves only pair when they add up', () => {
  const start = resolve([{ key: 0, time: '4/4', measures: [{ v: ['C5:1'] }, { v: ['C5:2 C5:4'], bar: '|:' }, { v: ['C5:1'] }] }]);
  assert.match(start[1].issues.join(), /adds up to 3 beats instead of 4/); // a misread after |: is not hidden
  const long = resolve([{ key: 0, time: '4/4', measures: [{ v: ['C5:1'] }, { v: ['C5:1 C5:4'], bar: ':|' }, { v: ['C5:1'] }] }]);
  assert.equal(long[1].issues.length, 1);
  const odd = resolve([{ key: 0, time: '4/4', measures: [{ v: ['C5:1'] }, { v: ['C5:2'], bar: ':|' }, { v: ['C5:4'] }, { v: ['C5:1'] }] }]);
  assert.deepEqual(odd.map((m) => m.issues.length), [0, 1, 1, 0]); // 2 + 1 beats is not a measure
  assert.deepEqual(odd.map((m) => m.no), [1, 2, 3, 4]);
  // a split pair across two lines, and numbering after it
  const across = resolve([{ key: 0, time: '3/4', measures: [{ v: ['C5:2.'] }, { v: ['C5:2'], bar: '||' }] }, { measures: [{ v: ['C5:4'] }, { v: ['C5:2.'] }] }]);
  assert.deepEqual(across.map((m) => [m.no, m.issues.length, m.len / Q]), [[1, 0, 3], [2, 0, 2], [2, 0, 1], [3, 0, 3]]);
  assert.deepEqual(across.map((m) => m.id), ['0.0', '0.1', '1.0', '1.1']);
});

test('a time signature that cannot be counted is flagged and read as the one before', () => {
  for (const t of ['0/4', '99/1', '4/0', '4/3', '4/7']) assert.equal(meter(t).ok, false, t);
  assert.equal(meter('7/8').ok, true);
  const ms = resolve([{ key: 0, time: '3/4', measures: [{ v: ['C5:2.'] }, { v: ['C5:2.'], time: '0/4' }] }, { time: '99/1', measures: [{ v: ['C5:2.'] }] }]);
  assert.deepEqual(ms.map((m) => m.time), ['3/4', '3/4', '3/4']);
  assert.deepEqual(ms.map((m) => m.issues.length), [0, 1, 1]);
  assert.match(ms[1].issues[0], /can't count the time signature “0\/4”/);
  assert.ok(ms.every((m) => m.len === 3 * Q));
});

test('a tied note keeps its accidental even when another voice prints a natural at the same instant', () => {
  assert.deepEqual(midi(lines1([{ v: ['C5:1', 'F#4:1_'] }, { v: ['Fn4:1', 'F4:1'] }])), [60, 54, 53, 54]);
  // the printed natural still holds for the rest of the measure, in both voices
  assert.deepEqual(midi(lines1([{ v: ['C5:1', 'F#4:1_'] }, { v: ['Fn4:2 F4:2', 'F4:2 F4:2'] }])), [60, 54, 53, 54, 53, 53]);
});

test('a key signature out of -7..7 is flagged and the key before it stays', () => {
  const ms = resolve([{ key: 2, time: '4/4', measures: [{ v: ['C5:1'] }, { v: ['C5:1'], key: 42 }, { v: ['C5:1'], key: -1.5 }, { v: ['C5:1'], key: -7 }] }, { key: -8, measures: [{ v: ['C5:1'] }] }]);
  assert.deepEqual(ms.map((m) => m.key), [2, 2, 2, -7, -7]);
  assert.deepEqual(ms.map((m) => m.issues), [[], ['can\'t use the key signature “42”'], ['can\'t use the key signature “-1.5”'], [], ['can\'t use the key signature “-8”']]);
  assert.deepEqual(resolve([{ key: 99, measures: [{ v: ['F5:1'] }] }])[0].key, 0); // a bad first key leaves C major
  assert.deepEqual(resolve([{ key: '3', measures: [{ v: ['F5:1'] }] }])[0].issues, []); // not a number at all: ignored, as before
});

test('corrupt shapes: a string v reads as one voice, odd lines and measures are skipped, ids stay put', () => {
  const ms = resolve([{ measures: [null, { v: 'C5:1' }, 7, { v: ['C5:1'] }] }, null, { measures: 'abc' }, { measures: [{ v: ['D5:1'] }] }]);
  assert.deepEqual(ms.map((m) => m.id), ['0.1', '0.3', '3.0']);
  assert.ok(ms.every((m) => !m.issues.length));
  assert.deepEqual(resolve(null), []);
  assert.deepEqual(resolve('x'), []);
});
