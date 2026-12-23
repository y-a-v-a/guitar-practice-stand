// assignTab: strings, frets and fingers. Structural invariants on generated music, and musical properties on
// a few pieces of well-known study material, rather than exact frets where taste could differ.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TUNINGS, assignTab, resolve } from '../site/music.js';

const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (r, a) => a[Math.floor(r() * a.length)];
const tabbed = (measures, o = {}) => assignTab(resolve([{ key: o.key || 0, time: o.time || '4/4', measures: measures.map((v) => (typeof v === 'object' && !Array.isArray(v) ? v : { v: [].concat(v) })) }], o.tuning), o.tuning);
const slices = (ms) => ms.flatMap((m) => m.slices);
const allNotes = (ms) => slices(ms).flatMap((s) => s.notes);
const shape = (s) => s.notes.map((n) => `${n.str}/${n.fret}`).join('+');

// every placed note agrees with its pitch and the tuning; two different pitches never share a string at once
function checkTab(ms, tuning = 'std') {
  const open = TUNINGS[tuning].midi;
  for (const s of slices(ms)) {
    const on = new Map();
    for (const n of s.notes) {
      if (!n.str) { assert.equal(n.fret, null); continue; }
      assert.ok(n.str >= 1 && n.str <= 6, `string ${n.str}`);
      assert.equal(n.fret, n.midi - open[n.str - 1], `midi ${n.midi} on string ${n.str}`);
      assert.ok(n.fret >= 0 && n.fret <= 19, `fret ${n.fret}`);
      if (on.has(n.str)) assert.equal(on.get(n.str), n.midi, `two pitches on string ${n.str} in ${shape(s)}`);
      on.set(n.str, n.midi);
    }
    assert.ok(Number.isInteger(s.pos) && s.pos >= 1 && s.pos <= 19, `position ${s.pos}`);
  }
}
// fingers: 1-4 on fretted notes, none on open strings, one finger never on two frets at once (held notes included)
function checkFingers(ms) {
  for (const s of slices(ms)) {
    const at = new Map();
    for (const n of s.notes) {
      if (n.fret > 0) assert.ok(n.fin >= 1 && n.fin <= 4, `finger ${n.fin} at fret ${n.fret}`);
      if (n.fret === 0) assert.ok(!n.fin, 'a finger on an open string');
      if (n.fret > 0) {
        if (at.has(n.fin)) assert.equal(at.get(n.fin), n.fret, `finger ${n.fin} on two frets in ${shape(s)}`);
        at.set(n.fin, n.fret);
      }
    }
    const sounding = new Set(s.notes.map((n) => n.str));
    for (const h of s.hold || []) if (h.fret > 0 && h.fin && !sounding.has(h.str) && at.has(h.fin)) assert.equal(at.get(h.fin), h.fret, `held finger ${h.fin} also used at another fret`);
  }
}

/* ---------- invariants on generated music ---------- */

const NAMES = [];
for (let o = 3; o <= 6; o++) for (const s of 'CDEFGAB') NAMES.push(s + o);

test('property: random two-voice music gets consistent strings, frets and fingers in every tuning', () => {
  const r = rng(1);
  for (let k = 0; k < 120; k++) {
    const tuning = pick(r, Object.keys(TUNINGS));
    const measures = Array.from({ length: 4 }, () => [
      Array.from({ length: 4 }, () => Array.from({ length: 1 + Math.floor(r() * 2) }, () => pick(r, NAMES.slice(9, 24))).join('+') + ':4').join(' '),
      Array.from({ length: 2 }, () => pick(r, NAMES.slice(1, 13)) + pick(r, [':2', ':2_'])).join(' '),
    ]);
    const ms = tabbed(measures, { tuning, key: Math.floor(r() * 7) - 3 });
    checkTab(ms, tuning);
    checkFingers(ms);
  }
});

test('property: chords of up to six notes, built from real shapes, are placed whole', () => {
  const r = rng(2), open = TUNINGS.std.midi;
  for (let k = 0; k < 300; k++) {
    // a chord that is playable by construction: one fret (or open) per string within a 4-fret box
    // at most four fretted notes, so four fingers are enough without a barre
    const base = 1 + Math.floor(r() * 9), strings = [0, 1, 2, 3, 4, 5].filter(() => r() < 0.7);
    if (!strings.length) continue;
    let fretted = 0;
    const midis = [...new Set(strings.map((i) => open[i] + (r() < 0.25 || fretted >= 4 ? 0 : (fretted++, base + Math.floor(r() * 4)))))];
    const name = (m) => { const w = m + 12, o = Math.floor(w / 12) - 1; return ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][w % 12].replace(/(.)#/, '$1#') + o; };
    const ms = tabbed([midis.map(name).join('+') + ':1']);
    checkTab(ms);
    checkFingers(ms);
    const notes = allNotes(ms);
    assert.ok(notes.every((n) => n.str), `dropped a note of ${midis.map(name)}: ${shape(ms[0].slices[0])}`);
    const fr = notes.filter((n) => n.fret > 0).map((n) => n.fret);
    if (fr.length) assert.ok(Math.max(...fr) - Math.min(...fr) <= 4, `wide shape for ${midis.map(name)}: ${shape(ms[0].slices[0])}`);
  }
});

test('the same music always gets the same tab', () => {
  const v = ['E5:8 F#5:8 G5:8 A5:8 B5:4 G5:4', 'E3:2 B3:2'];
  const a = tabbed([v, v]), b = tabbed([v, v]);
  assert.deepEqual(slices(a).map(shape), slices(b).map(shape));
  assert.deepEqual(slices(a).map((s) => s.notes.map((n) => n.fin)), slices(b).map((s) => s.notes.map((n) => n.fin)));
});

test('unison in two voices shares one string and fret', () => {
  const [m] = tabbed([['G4:2 B4:2', 'G4:1']]);
  const [first] = m.slices;
  assert.equal(first.notes.length, 2);
  assert.equal(first.notes[0].str, first.notes[1].str);
  assert.equal(first.notes[0].fret, first.notes[1].fret);
});

/* ---------- printed marks ---------- */

test('printed string numbers win, even when another string is easier', () => {
  assert.deepEqual(slices(tabbed(['E5@2:4 B4@3:4 G4@4:4 D4@5:4'])).map(shape), ['2/5', '3/4', '4/5', '5/5']);
  assert.deepEqual(slices(tabbed(['A4@3:4 A4@4:4 A4@5:4 A4:4'])).map(shape).slice(0, 3), ['3/2', '4/7', '5/12']);
  // in a chord
  const [c] = tabbed(['E4@5+B4:1']);
  assert.ok(c.slices[0].notes.some((n) => n.midi === 52 && n.str === 5 && n.fret === 7));
});

test('a printed string the note cannot be played on is ignored, not obeyed into a negative fret', () => {
  const [m] = tabbed(['E3@1:1']);
  checkTab([m]);
  assert.equal(m.slices[0].notes[0].str, 6);
});

test('printed fingers are kept, and 0 means an open string', () => {
  const ms = tabbed(['F5=2:4 G5=4:4 B4=0:4 E5=4:4']);
  const n = allNotes(ms);
  assert.deepEqual(n.map((x) => x.fin || 0), [2, 4, 0, 4]);
  assert.equal(n[2].fret, 0);
  // E5 with finger 4 can't be the open string: it goes to string 2, fret 5
  assert.deepEqual([n[3].str, n[3].fret], [2, 5]);
  checkFingers(ms);
});

test('a printed finger moves the hand: =1 on fret 5 puts it in position V', () => {
  const ms = tabbed(['A5=1:4 B5:4 C6:4 D6:4']);
  assert.deepEqual(slices(ms).map(shape), ['1/5', '1/7', '1/8', '1/10']);
  assert.equal(ms[0].slices[0].pos, 5);
  assert.deepEqual(allNotes(ms).map((n) => n.fin).slice(0, 3), [1, 3, 4]);
});

/* ---------- tunings ---------- */

test('alternate tunings: the low notes move to the retuned strings', () => {
  assert.deepEqual(slices(tabbed(['D3:2 A3:2'], { tuning: 'dropD' })).map(shape), ['6/0', '5/0']);
  assert.deepEqual(slices(tabbed(['E3:2 G3:2'], { tuning: 'dropD' })).map(shape), ['6/2', '6/5']);
  assert.deepEqual(slices(tabbed(['D3:2 G3:2'], { tuning: 'gd' })).map(shape), ['6/0', '5/0']);
  // lute tuning: F#4 is the open 3rd string, G4 is fret 1
  assert.deepEqual(slices(tabbed(['F#4:2 G4:2'], { tuning: 'lute' })).map(shape), ['3/0', '3/1']);
  // in standard tuning D3 is out of range and gets no string
  const std = allNotes(tabbed(['D3:1']));
  assert.deepEqual([std[0].str, std[0].fret], [0, null]);
});

/* ---------- held notes ---------- */

test('a held bass note keeps its string while the melody moves over it', () => {
  // A on the 5th string rings for the whole bar; the melody must not take the 5th string
  const ms = tabbed([['E4:4 A4:4 C5:4 E5:4', 'A3:1']]);
  const bass = allNotes(ms).find((n) => n.midi === 45);
  assert.deepEqual([bass.str, bass.fret], [5, 0]);
  for (const s of ms[0].slices.slice(1)) assert.ok(s.notes.every((n) => n.str !== 5), `melody on the bass string: ${shape(s)}`);
  checkFingers(ms);
});

test('a fretted bass note held under the melody keeps its finger down', () => {
  const ms = tabbed([['B4:4 C5:4 D5:4 E5:4', 'G3:1']]);
  const g = allNotes(ms).find((n) => n.midi === 43);
  assert.deepEqual([g.str, g.fret], [6, 3]);
  for (const s of ms[0].slices.slice(1)) {
    const held = s.hold.find((h) => h.str === 6);
    assert.ok(held, 'the bass is shown as held');
    assert.equal(held.fin, g.fin);
    // nothing else uses that finger on another fret
    assert.ok(s.notes.every((n) => !(n.fret > 0 && n.fin === g.fin && n.fret !== 3)), shape(s));
  }
});

test('a note tied over the barline stays on its string', () => {
  const ms = tabbed([['C5:4 D5:4 E5:4 F5:4', 'B3:1_'], ['G5:4 F5:4 E5:4 D5:4', 'B3:1']]);
  const b = allNotes(ms).filter((n) => n.midi === 47);
  assert.equal(b.length, 2);
  assert.equal(b[0].str, b[1].str);
});

test('grace notes get a string and fret too', () => {
  const [m] = tabbed(['~D5:16 C5:2 ~A4:16 G4:2']);
  const graces = m.voices[0].events.flatMap((e) => e.graces.flatMap((g) => g.notes));
  assert.equal(graces.length, 2);
  for (const g of graces) {
    assert.ok(g.str >= 1);
    assert.equal(g.fret, g.midi - TUNINGS.std.midi[g.str - 1]);
  }
  // played on the main note's string when it can be
  const main = m.slices[0].notes[0];
  assert.equal(graces[0].str, main.str);
});

/* ---------- chords ---------- */

const CHORDS = {
  'E major': ['E3+B3+E4+G#4+B4+E5', '6/0+5/2+4/2+3/1+2/0+1/0'],
  'A minor': ['A3+E4+A4+C5+E5', '5/0+4/2+3/2+2/1+1/0'],
  'C major': ['C4+E4+G4+C5+E5', '5/3+4/2+3/0+2/1+1/0'],
  'D minor': ['D4+A4+D5+F5', '4/0+3/2+2/3+1/1'],
  'G major': ['G3+B3+D4+G4+B4+G5', '6/3+5/2+4/0+3/0+2/0+1/3'],
  'F barre': ['F3+C4+F4+A4+C5+F5', '6/1+5/3+4/3+3/2+2/1+1/1'],
};
for (const [name, [notes, want]] of Object.entries(CHORDS)) {
  test(`${name} chord gets the first-position shape every guitarist knows`, () => {
    const ms = tabbed([notes + ':1']);
    assert.equal(shape(ms[0].slices[0]), want);
    checkFingers(ms);
  });
}

test('the F barre is fingered as a barre: finger 1 across fret 1', () => {
  const [m] = tabbed(['F3+C4+F4+A4+C5+F5:1']);
  const fret1 = m.slices[0].notes.filter((n) => n.fret === 1);
  assert.equal(fret1.length, 3);
  assert.ok(fret1.every((n) => n.fin === 1));
  assert.deepEqual(new Set(m.slices[0].notes.filter((n) => n.fret > 1).map((n) => n.fin)).size, 3);
});

test('a seven-note chord drops what cannot fit and places the rest', () => {
  const ms = tabbed(['E3+F3+F#3+G3+G#3+A3+A#3:1']);
  checkTab(ms);
  const placed = allNotes(ms).filter((n) => n.str);
  assert.equal(placed.length, 2); // only the 5th and 6th strings reach these pitches
});

test('a chord whose notes can all be placed never loses one', () => {
  const ms = tabbed([['G6+B4:1', 'G3:1']]);
  assert.ok(allNotes(ms).every((n) => n.str), shape(ms[0].slices[0]));
});

/* ---------- study material, written out from memory as token text ---------- */

// C major scale, two octaves, up and down (Carcassi / Sagreras style first exercise)
const SCALE = [
  'C4:8 D4:8 E4:8 F4:8 G4:8 A4:8 B4:8 C5:8', 'D5:8 E5:8 F5:8 G5:8 A5:8 B5:8 C6:4',
  'C6:8 B5:8 A5:8 G5:8 F5:8 E5:8 D5:8 C5:8', 'B4:8 A4:8 G4:8 F4:8 E4:8 D4:8 C4:4',
];
// Giuliani op. 1 style right-hand arpeggio p-i-m-a-m-i over C, G7, Am, G (sixteenths)
const arp = (p, i, m, a) => `${p}:16 ${i}:16 ${m}:16 ${a}:16 ${m}:16 ${i}:16 ${p}:16 ${i}:16 ${m}:16 ${a}:16 ${m}:16 ${i}:16 ${p}:16 ${i}:16 ${m}:16 ${a}:16`;
const ARPEGGIO = [arp('C4', 'G4', 'C5', 'E5'), arp('B3', 'G4', 'D5', 'F5'), arp('A3', 'A4', 'C5', 'E5'), arp('G3', 'G4', 'B4', 'D5')];
// a waltz accompaniment in A minor with open-string basses (bass on 1, chord on 2 and 3), Carulli style
const WALTZ = [['r:4 C5+E5:4 C5+E5:4', 'A3:2.'], ['r:4 B4+E5:4 B4+E5:4', 'E3:2.'], ['r:4 B4+D5:4 G#4+D5:4', 'E3:2.'], ['r:4 C5+E5:4 A4+C5:4', 'A3:2.']];
// Sor-style two-voice study in C: melody in thirds over a moving bass
const THIRDS = [['E5+C5:4 F5+D5:4 G5+E5:4 E5+C5:4', 'C4:2 G3:2'], ['F5+D5:4 D5+B4:4 E5+C5:2', 'G3:2 C4:2']];
const ROMANCE = [{ v: ['B5:8t B4:8t G4:8t B5:8t B4:8t G4:8t B5:8t B4:8t G4:8t', 'E3:2.'] }, { v: ['B5:8t B4:8t G4:8t A5:8t B4:8t G4:8t G5:8t B4:8t G4:8t', 'E3:2.'] }, { v: ['G5:8t B4:8t G4:8t F#5:8t B4:8t G4:8t E5:8t B4:8t G4:8t', 'E3:2.'] }, { v: ['E5:8t B4:8t G4:8t G5:8t B4:8t G4:8t B5:8t B4:8t G4:8t', 'E3:2.'] }];

const OPEN_NAMES = { E3: 6, A3: 5, D4: 4, G4: 3, B4: 2, E5: 1 };
const openUse = (ms) => allNotes(ms).filter((n) => Object.values(OPEN_NAMES).some((s) => n.midi === TUNINGS.std.midi[s - 1]));

test('C major scale, two octaves: first position for the first octave, one shift up for the top', () => {
  const ms = tabbed(SCALE);
  checkTab(ms);
  checkFingers(ms);
  const n = allNotes(ms);
  // the lower octave (C4 to C5 and back) stays in the first three frets
  const low = n.filter((x) => x.midi <= 60);
  assert.ok(low.every((x) => x.fret <= 3), low.map((x) => x.fret).join());
  // open strings for D, G, B and E in the first octave
  assert.deepEqual(n.slice(1, 8).filter((x) => x.fret === 0).map((x) => x.str), [4, 3, 2]);
  // the top never goes above the 8th fret, and the whole scale uses at most two positions
  assert.ok(n.every((x) => x.fret <= 8));
  assert.ok(new Set(slices(ms).map((s) => s.pos)).size <= 2);
  // fingers follow the frets inside a position (fret - position + 1)
  for (const s of slices(ms)) for (const x of s.notes) if (x.fret > 0) assert.ok(Math.abs(x.fin - (x.fret - s.pos + 1)) <= 1, `fret ${x.fret} finger ${x.fin} in position ${s.pos}`);
});

test('arpeggio study: everything in first position, open strings ring, bass on the bass strings', () => {
  const ms = tabbed(ARPEGGIO);
  checkTab(ms);
  checkFingers(ms);
  assert.ok(allNotes(ms).every((n) => n.fret <= 3), slices(ms).map(shape).join(' '));
  assert.ok(slices(ms).every((s) => s.pos === 1));
  // G4, B4 and E5 are open strings
  for (const n of openUse(ms)) assert.equal(n.fret, 0, `midi ${n.midi} fretted on string ${n.str}`);
  // the bass of each measure is on string 5 or 6
  assert.deepEqual(ms.map((m) => m.slices[0].notes[0].str), [5, 5, 5, 6]);
  // the right-hand pattern stays on four different strings (in the G chord B and D share the 2nd string, as usual)
  for (const m of ms.slice(0, 3)) assert.equal(new Set(m.slices.slice(0, 4).map((s) => s.notes[0].str)).size, 4);
});

test('open-string waltz: open basses, chords in the first four frets', () => {
  const ms = tabbed(WALTZ, { time: '3/4' });
  checkTab(ms);
  checkFingers(ms);
  assert.deepEqual(ms.map((m) => shape(m.slices[0])), ['5/0', '6/0', '6/0', '5/0']);
  assert.ok(allNotes(ms).every((n) => n.fret <= 4));
  // E5 is always the open 1st string (B4 has to be fretted when D5 takes the 2nd string)
  for (const n of allNotes(ms).filter((x) => x.midi === 64)) assert.deepEqual([n.str, n.fret], [1, 0]);
  assert.ok(ms.every((m) => !m.issues.length));
});

test('melody in thirds over a bass: low position, no note lost, the bass keeps its strings', () => {
  const ms = tabbed(THIRDS);
  checkTab(ms);
  checkFingers(ms);
  assert.ok(allNotes(ms).every((n) => n.str && n.fret <= 5), slices(ms).map(shape).join(' '));
  for (const n of allNotes(ms).filter((x) => x.vi === 1)) assert.ok(n.str >= 5, `bass on string ${n.str}`);
});

test('Romance opening: the triplets ring on open strings 2 and 3 under the melody on string 1', () => {
  const ms = tabbed(ROMANCE, { key: 1, time: '3/4' });
  checkTab(ms);
  checkFingers(ms);
  for (const s of slices(ms)) for (const n of s.notes) {
    if (n.midi === 59) assert.deepEqual([n.str, n.fret], [2, 0]);
    if (n.midi === 55) assert.deepEqual([n.str, n.fret], [3, 0]);
    if (n.midi === 40) assert.deepEqual([n.str, n.fret], [6, 0]);
  }
  const melody = allNotes(ms).filter((n) => n.midi > 59);
  assert.ok(melody.every((n) => n.str === 1), melody.map((n) => n.str).join());
});

/* ---------- fingering quality ---------- */

// fingers should rise with the frets inside one hand shape (held notes included)
const crossed = (s) => {
  const f = [...s.notes.filter((n) => n.fret > 0), ...(s.hold || []).filter((h) => h.fret > 0 && h.fin && !s.notes.some((n) => n.str === h.str)).map((h) => ({ ...h, fin: h.fin }))];
  return f.some((a) => f.some((b) => a.fret < b.fret && a.fin > b.fin));
};

test('fingers never cross: a higher fret never gets a lower finger (thirds over a bass)', () => {
  const ms = tabbed(THIRDS);
  const bad = slices(ms).filter(crossed).map((s) => s.notes.map((n) => `${n.str}/${n.fret}f${n.fin}`).join('+'));
  assert.deepEqual(bad, []);
});

test('open D major chord is fingered 1-3-2, not with crossed fingers', () => {
  const [m] = tabbed(['D4+A4+D5+F#5:1']);
  assert.deepEqual(m.slices[0].notes.filter((n) => n.fret).map((n) => [n.str, n.fin]).sort(), [[1, 2], [2, 3], [3, 1]]);
});

test('a barre at fret 3 uses fingers 2-3-4 above it, not finger 4 three times', () => {
  const [m] = tabbed(['C4+G4+C5+E5+G5:1']);
  const s = m.slices[0];
  assert.equal(s.pos, 3);
  assert.deepEqual(new Set(s.notes.filter((n) => n.fret === 5).map((n) => n.fin)).size, 3);
});

// the fingerings in every chord chart: string/fret and finger for each fretted note, the hand position
const SHAPES = {
  'E major': ['E3+B3+E4+G#4+B4+E5', '5/2f2 4/2f3 3/1f1', 1],
  'A minor': ['A3+E4+A4+C5+E5', '4/2f2 3/2f3 2/1f1', 1],
  'C major': ['C4+E4+G4+C5+E5', '5/3f3 4/2f2 2/1f1', 1],
  'D minor': ['D4+A4+D5+F5', '3/2f2 2/3f3 1/1f1', 1],
  'G major': ['G3+B3+D4+G4+B4+G5', '6/3f3 5/2f2 1/3f4', 1],
  'D major': ['D4+A4+D5+F#5', '3/2f1 2/3f3 1/2f2', 1],
  'A major': ['A3+E4+A4+C#5+E5', '4/2f1 3/2f2 2/2f3', 1],
  'F barre': ['F3+C4+F4+A4+C5+F5', '6/1f1 5/3f3 4/3f4 3/2f2 2/1f1 1/1f1', 1],
  'B7': ['B3+D#4+A4+B4+F#5', '5/2f2 4/1f1 3/2f3 1/2f4', 1],
  'C barre at 3': ['C4+G4+C5+E5+G5', '5/3f1 4/5f2 3/5f3 2/5f4 1/3f1', 3],
  'B minor barre at 2': ['B3+F#4+B4+D5+F#5', '5/2f1 4/4f3 3/4f4 2/3f2 1/2f1', 2],
  'A barre at 5': ['A3+E4+A4+C#5+E5+A5', '6/5f1 5/7f3 4/7f4 3/6f2 2/5f1 1/5f1', 5],
};
for (const [name, [notes, want, pos]] of Object.entries(SHAPES)) {
  test(`fingering: ${name} gets its standard fingering`, () => {
    const ms = tabbed([notes + ':1']);
    const s = ms[0].slices[0];
    assert.equal(s.notes.filter((n) => n.fret > 0).map((n) => `${n.str}/${n.fret}f${n.fin}`).join(' '), want);
    assert.equal(s.pos, pos);
    checkFingers(ms);
    assert.ok(!crossed(s));
  });
}

test('fingering: random two-voice music never crosses fingers or lays a finger other than the index across strings', () => {
  const r = rng(1);
  let n = 0;
  for (let k = 0; k < 120; k++) {
    const tuning = pick(r, Object.keys(TUNINGS));
    const measures = Array.from({ length: 4 }, () => [
      Array.from({ length: 4 }, () => Array.from({ length: 1 + Math.floor(r() * 2) }, () => pick(r, NAMES.slice(9, 24))).join('+') + ':4').join(' '),
      Array.from({ length: 2 }, () => pick(r, NAMES.slice(1, 13)) + pick(r, [':2', ':2_'])).join(' '),
    ]);
    for (const s of slices(tabbed(measures, { tuning, key: Math.floor(r() * 7) - 3 }))) {
      n++;
      assert.ok(!crossed(s), s.notes.map((x) => `${x.str}/${x.fret}f${x.fin}`).join('+'));
      const by = new Map();
      for (const x of s.notes.filter((x) => x.fret > 0)) by.set(x.fin, new Set([...(by.get(x.fin) || []), x.str]));
      for (const [fin, strs] of by) assert.ok(fin === 1 || strs.size === 1 || (strs.size === 2 && Math.abs(Math.max(...strs) - Math.min(...strs)) === 1), `finger ${fin} on strings ${[...strs]}`);
    }
  }
  assert.ok(n > 1500);
});

test('a slurred pair stays on one string', () => {
  // without the slur, the leap would ring across strings
  assert.equal(new Set(allNotes(tabbed(['E5:4 A5:4 r:2'])).map((n) => n.str)).size, 2);
  assert.deepEqual(slices(tabbed(['E5:4^ A5:4 r:2'])).map(shape), ['1/0', '1/5']);
  assert.deepEqual(slices(tabbed(['G4:4^ C5:4 r:2'])).map(shape), ['3/0', '3/5']);
  // pull-offs to an open string, and a slur over a held bass
  assert.deepEqual(slices(tabbed(['F5:8^ E5:8 E5:4 r:2'])).map(shape), ['1/1', '1/0', '1/0']);
  const ms = tabbed([['B5:4^ C6:4 r:2', 'E3:1']]);
  const [a, b] = slices(ms).map((s) => s.notes.find((n) => n.vi === 0));
  assert.equal(a.str, b.str);
});

test('notes that cannot be placed as written are flagged on their measure', () => {
  const [both] = tabbed(['E3+F3:1']);
  assert.ok(both.issues.includes('a chord that can’t be fingered'), both.issues.join());
  const [seven] = tabbed(['E3+F3+F#3+G3+G#3+A3+A#3:1']);
  assert.ok(seven.issues.includes('a chord that can’t be fingered'));
  const [str] = tabbed(['E3@1:1']);
  assert.deepEqual(str.issues, ['the printed string doesn’t fit this note']);
  const [fin] = tabbed(['F5=0:1']);
  assert.deepEqual(fin.issues, ['the printed finger doesn’t fit this note']);
  // out of range is said once, by resolve, not again here
  assert.deepEqual(tabbed(['D3:1'])[0].issues, ['a note below the lowest string']);
  // marks that fit, and running assignTab twice, add nothing
  const ok = tabbed(['E5@2:4 B4@3:4 G4@4:4 D4@5:4', 'F5=2:4 G5=4:4 B4=0:4 E5=4:4']);
  assert.deepEqual(ok.flatMap((m) => m.issues), []);
  assignTab(both ? [both] : []);
  assert.equal(both.issues.filter((x) => x === 'a chord that can’t be fingered').length, 1);
});

const CANT = 'a chord that can’t be fingered';

test('a chord that needs more than four fingers, or a hand wider than any, is flagged', () => {
  const [six] = tabbed(['F5+C#5+A#4+F#4+D4+A#3:1']); // frets 1 to 6, one on each string
  assert.deepEqual(six.issues, [CANT]);
  const [far] = tabbed(['G6@1+G3@6:1']); // string 1 fret 15 with string 6 fret 3
  assert.deepEqual(far.issues, [CANT]);
  // frets 1 and 7 are too far apart at the nut, not from a capo at 5, where the frets are narrower
  assert.deepEqual(tabbed(['B5@1+F3@6:1'])[0].issues, [CANT]);
  assert.deepEqual(assignTab(resolve([{ measures: [{ v: ['E6@1+A#3@6:1'] }] }], 'std', 5), 'std', 5)[0].issues, []);
  // flagged once, also when the music comes back to it, and running assignTab again adds nothing
  const twice = tabbed(['F5+C#5+A#4+F#4+D4+A#3:2 F5+C#5+A#4+F#4+D4+A#3:2']);
  assignTab(twice);
  assert.deepEqual(twice[0].issues, [CANT]);
});

test('real shapes are not flagged: open chords, every full barre, wide classical stretches', () => {
  for (const [notes] of [...Object.values(CHORDS), ...Object.values(SHAPES)]) assert.deepEqual(tabbed([notes + ':1'])[0].issues, [], notes);
  const name = (m) => ['Cn', 'C#', 'Dn', 'D#', 'En', 'Fn', 'F#', 'Gn', 'G#', 'An', 'A#', 'Bn'][(m + 12) % 12] + (Math.floor((m + 12) / 12) - 1);
  const chord = (frets) => frets.map((f, i) => (f == null ? null : name(TUNINGS.std.midi[i] + f) + '@' + (i + 1))).filter(Boolean).join('+') + ':1';
  for (let b = 1; b <= 12; b++) {
    // E-shape major and minor, A-shape major and minor, all six (or five) strings, frets b to b+2
    for (const frets of [[b, b, b + 1, b + 2, b + 2, b], [b, b, b, b + 2, b + 2, b], [b, b + 2, b + 2, b + 2, b, null], [b, b + 1, b + 2, b + 2, b, null], [b + 3, b + 1, b + 2, b + 2, b, null]]) {
      const [m] = tabbed([chord(frets)]);
      assert.deepEqual(m.issues, [], `${chord(frets)} -> ${shape(m.slices[0])}`);
    }
  }
  // stretches a classical hand makes: frets 1 to 5 across strings, 2 to 6, a 1-4-5 bass and melody, 5 frets in high position
  for (const frets of [[5, null, null, null, null, 1], [1, 3, 5, null, null, null], [null, 5, null, 2, null, 1], [6, null, 2, null, null, null], [12, null, null, 7, null, null], [17, null, null, 12, null, 13], [null, null, 4, 2, 1, 5]]) {
    const [m] = tabbed([chord(frets)]);
    assert.deepEqual(m.issues, [], `${chord(frets)} -> ${shape(m.slices[0])}`);
  }
  // the study material above, and random playable chords, are never flagged
  for (const piece of [SCALE, ARPEGGIO, THIRDS]) assert.deepEqual(tabbed(piece).flatMap((m) => m.issues), []);
  assert.deepEqual(tabbed(WALTZ, { time: '3/4' }).flatMap((m) => m.issues), []);
  assert.deepEqual(tabbed(ROMANCE, { key: 1, time: '3/4' }).flatMap((m) => m.issues), []);
});

test('speed: a dense 100-measure piece is resolved and tabbed well under a second', () => {
  const r = rng(9), list = [];
  for (let i = 0; i < 100; i++) list.push([
    Array.from({ length: 8 }, () => Array.from({ length: 1 + Math.floor(r() * 3) }, () => pick(r, NAMES.slice(9, 26))).join('+') + ':8').join(' '),
    Array.from({ length: 4 }, () => pick(r, NAMES.slice(1, 13)) + ':4').join(' '),
  ]);
  // about 0.2 and 0.35 s on a laptop; the bound only catches a search that blew up
  for (const piece of [list, list.map(() => ['F3+C4+F4+A4+C5+F5:8 '.repeat(8).trim()])]) {
    const t0 = performance.now(), ms = tabbed(piece), took = performance.now() - t0;
    checkTab(ms);
    checkFingers(ms);
    assert.ok(took < 1500, `took ${took.toFixed(0)} ms`);
  }
});

/* ---------- a notehead shared by two voices, as in most printed guitar music ---------- */

test('a printed finger counts whichever of the two voices sharing the note carries it', () => {
  for (const v of [['F5=1:2.', 'F5:8 C5=1:8 A#4=2:8 C5:8 F4=3:8 A4:8'], ['F5:2.', 'F5=1:8 C5=1:8 A#4=2:8 C5:8 F4=3:8 A4:8']]) {
    const m = assignTab(resolve([{ key: 2, time: '3/4', measures: [{ v }] }]))[0];
    assert.deepEqual(m.issues, [], v[0]);
    for (const n of m.slices[0].notes) assert.equal(n.fin, 1, v[0]);
  }
});

test('a grace note before a chord goes on the string of the chord note it leads to', () => {
  const m = assignTab(resolve([{ key: -1, time: '3/4', measures: [{ v: ['~D4:8 D3+D4:2.'] }] }], 'dropD'), 'dropD')[0], ev = m.voices[0].events[0];
  const g = ev.graces[0].notes[0], main = ev.notes.find((n) => n.midi === g.midi);
  assert.deepEqual([g.str, g.fret], [main.str, main.fret]);
});
