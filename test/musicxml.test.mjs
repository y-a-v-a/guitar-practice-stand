import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../site/music.js';
import { fromMusicXML, parseXML, readScore, toMusicXML } from '../site/musicxml.js';

const fixture = (f) => new URL(`./fixtures/${f}`, import.meta.url);

// the built-in example, as in app.js
const arp = (mel, b, g, bass) => ({ v: [mel.split(' ').map((n) => `${n}!a:8t ${b}!m:8t ${g}!i:8t`).join(' '), bass + '!p:2.'] });
const EXAMPLE = {
  title: 'Romance, opening', composer: 'Anonymous, 19th century', tempo: 84, tuning: 'std',
  lines: [
    { state: 'done', key: 1, time: '3/4', measures: [arp('B5 B5 B5', 'B4', 'G4', 'E3'), arp('B5 A5 G5', 'B4', 'G4', 'E3'), arp('G5 F5 E5', 'B4', 'G4', 'E3'), arp('E5 G5 B5', 'B4', 'G4', 'E3')] },
    { state: 'done', key: 1, measures: [arp('E6 E6 E6', 'B4', 'G4', 'E3'), arp('E6 D6 C6', 'B4', 'G4', 'E3'), { ...arp('C6 B5 A5', 'E5', 'C5', 'A3'), pos: 'CV' }, { ...arp('A5 B5 C6', 'E5', 'C5', 'A3'), bar: '||' }] },
  ],
};

// two voices, chords, dots, triplets and quintuplets, a tie across the barline (whose accidental carries), grace note, slur,
// printed and carried accidentals, spacer, pickup, repeat with endings, :|:, key and meter changes mid-line and at a line start
const TRICKY = {
  title: 'Tricky & <test>', composer: 'Me', tempo: 66, tuning: 'dropD',
  lines: [
    { state: 'done', key: 1, time: '3/4', measures: [
      { v: ['D5:8 E5:8'] },
      { v: ['G5:4. F5:8 E5:8t D5:8t C5:8t', 'G3+D4:2 B3:4'] },
      { v: ['F5:4 Fn5:8 F5:8 G#5:4_', 'D3:2.'] },
      { v: ['G5:4 ~A5:16 G5:4 A5:8^ B5:8', 'E3:4 s:4 E4@5=2!p:4'] },
      { v: ['B5:2 A5:4', 'G3:2.'], bar: '|:' },
    ] },
    { state: 'done', key: 1, measures: [
      { v: ['C6:8. B5:16 A5=4:4 G5:4', 'A3:2.'], pos: 'VII' },
      { v: ['F#5:2.', 'D3:2.'], end: 1, bar: ':|' },
      { v: ['G5:2 r:4', 'G3:2 r:4'], end: 2, bar: '||' },
      { v: ['B4:8 Bn4:8 A4:16 G4:16 F4:8', 'D3:4 r:4'], key: -1, time: '2/4' },
      { v: ['A4:16t5 B4:16t5 C5:16t5 D5:16t5 E5:16t5 F5:4', 'F3:2'], bar: ':|:' },
      { v: ['F5:4.. r:16', 'F3:4.. s:16'], bar: '||' },
    ] },
    { state: 'done', key: -1, measures: [{ v: ['C5:8 D5:8 E5:8 F##5:4.', 'C4:4. G3:4.'], key: 0, time: '6/8', bar: '|]' }] },
  ],
};

// strict enough for what toMusicXML writes: every tag closed in order, attributes quoted, no raw < or & in text
function wellFormed(xml) {
  const stack = [];
  const body = xml.replace(/^<\?xml[^>]*\?>\s*<!DOCTYPE[^>]*>/, '');
  for (const m of body.matchAll(/<(\/?)([\w:-]+)((?:\s+[\w:-]+="[^"<&]*(?:&(?:amp|lt|gt|quot|apos);[^"<&]*)*")*)\s*(\/?)>|([^<]+)|(<)/g)) {
    if (m[6]) return 'stray <';
    if (m[5] != null) { if (/&(?!(amp|lt|gt|quot|apos);)/.test(m[5])) return 'raw &'; continue; }
    if (m[1]) { if (stack.pop() !== m[2]) return `</${m[2]}> closes the wrong tag`; }
    else if (!m[4]) stack.push(m[2]);
  }
  return stack.length ? `unclosed ${stack.join(' ')}` : 'ok';
}

// per measure and voice: the summed durations in divisions, and the meter in divisions
function durations(xml) {
  const part = parseXML(xml).c[0].c.find((x) => x.n === 'part');
  let div = 0, beats = 4, type = 4;
  return part.c.filter((x) => x.n === 'measure').map((m) => {
    const sums = {};
    for (const e of m.c) {
      if (e.n === 'attributes') {
        const get = (...p) => { let x = e; for (const n of p) x = x?.c.find((y) => y.n === n); return x?.t; };
        div = +(get('divisions') ?? div); beats = +(get('time', 'beats') ?? beats); type = +(get('time', 'beat-type') ?? type);
      }
      if (e.n !== 'note' || e.c.some((x) => x.n === 'chord' || x.n === 'grace')) continue;
      const v = e.c.find((x) => x.n === 'voice').t, d = +e.c.find((x) => x.n === 'duration').t;
      assert.ok(Number.isInteger(d), 'duration is a whole number');
      sums[v] = (sums[v] || 0) + d;
    }
    return { no: m.a.number, pickup: m.a.implicit === 'yes', sums: Object.values(sums), meter: (beats * 4 * div) / type };
  });
}

const shape = (piece) => M.resolve(piece.lines, piece.tuning).map((m) => ({
  no: m.no, at: m.at, len: m.len, key: m.key, time: m.time, pickup: m.pickup, bar: m.bar, end: m.end, pos: m.pos,
  voices: m.voices.map((v) => ({ vi: v.vi, total: v.total, events: v.events.map((e) => ({
    t: e.t, ticks: e.ticks, rest: e.rest, space: e.space, tie: e.tie, slur: e.slur, notes: e.notes.map((n) => [n.midi, n.string, n.finger, n.rh]), graces: e.graces.map((g) => g.notes.map((n) => n.midi)),
  })) })),
}));
const texts = (piece) => piece.lines.flatMap((l) => l.measures.map((m) => m.v));

for (const [name, piece] of [['the example', EXAMPLE], ['a tricky piece', TRICKY]]) {
  test(`export of ${name} is well-formed and every voice fills its measure`, () => {
    const xml = toMusicXML(piece);
    assert.equal(wellFormed(xml), 'ok');
    assert.match(xml, /<clef><sign>G<\/sign><line>2<\/line><clef-octave-change>-1<\/clef-octave-change><\/clef>/);
    const ms = durations(xml), rs = M.resolve(piece.lines);
    ms.forEach((m, i) => {
      for (const s of m.sums) assert.equal(s, m.pickup ? Math.max(...m.sums) : m.meter, `measure ${m.no}`);
      assert.equal(m.sums.length, rs[i].voices.length);
    });
    assert.equal(ms.length, piece.lines.reduce((a, l) => a + l.measures.length, 0));
  });

  test(`${name} survives export and import`, () => {
    const back = fromMusicXML(toMusicXML(piece));
    assert.deepEqual(back.warnings, []);
    assert.deepEqual(shape(back), shape(piece));
    assert.deepEqual(texts(back), texts(piece));
    assert.deepEqual(back.lines.map((l) => l.measures.length), piece.lines.map((l) => l.measures.length));
    assert.deepEqual([back.title, back.composer, back.tempo, back.tuning], [piece.title, piece.composer, piece.tempo, piece.tuning]);
  });
}

test('the export writes guitar the usual way', () => {
  const xml = toMusicXML(TRICKY);
  assert.match(xml, /<measure number="0" implicit="yes">/);
  assert.match(xml, /<pitch><step>D<\/step><octave>4<\/octave><\/pitch>/); // written D5 sounds D4
  assert.match(xml, /<time-modification><actual-notes>5<\/actual-notes><normal-notes>4<\/normal-notes><\/time-modification>/);
  assert.match(xml, /<barline location="left"><ending number="1" type="start">1\.<\/ending><\/barline>/);
  assert.match(xml, /<bar-style>light-heavy<\/bar-style><ending number="1" type="stop"\/><repeat direction="backward"\/>/);
  assert.match(xml, /<technical><string>5<\/string><fingering>2<\/fingering><pluck>p<\/pluck><\/technical>/);
  assert.match(xml, /<note print-object="no"><rest\/>/);
  assert.match(xml, /<staff-tuning line="1"><tuning-step>D<\/tuning-step><tuning-octave>2<\/tuning-octave><\/staff-tuning>/);
  assert.match(xml, /<work-title>Tricky &amp; &lt;test&gt;<\/work-title>/);
});

test('a MuseScore file with a linked tab staff', () => {
  const r = fromMusicXML(readFileSync(fixture('study-tab.musicxml'), 'utf8'));
  assert.deepEqual(r.warnings, []);
  assert.deepEqual([r.title, r.composer, r.tempo, r.tuning], ['Little study in G', 'A. Nonymous', 80, 'std']);
  assert.deepEqual(r.lines, [
    { state: 'done', key: 1, time: '3/4', measures: [
      { v: ['B5@1:4 A5@1:8 G5@1=3:8 F5@1:4', 'G3@6:2.'] },
      { v: ['E5@2+C6@1:2 B5@1:4', 'C4@5:4 s:2'] },
    ] },
    { state: 'done', key: 1, measures: [
      { v: ['G5@1:8 G#5@1:8 A5@1:4 Fn5@1:4', 'D4@4:2.'] },
      { v: ['G5@1:2.', 'G3@6+D4@4+B4@2:2.'], bar: '|]' },
    ] },
  ]);
  assert.deepEqual(M.resolve(r.lines)[0].slices[3].notes.map((n) => n.midi), [66]); // F sharp from the key
});

test('notation and tab as two parts, with repeats, endings and odd lengths', () => {
  const r = fromMusicXML(readFileSync(fixture('dance-two-parts.musicxml'), 'utf8'));
  assert.deepEqual([r.title, r.composer, r.tempo], ['Little dance', 'B. Person', 90]);
  assert.deepEqual(r.warnings, ['Some note lengths had no exact match and were written as tied notes or rounded.']);
  assert.deepEqual(r.lines, [
    { state: 'done', key: 0, time: '2/4', measures: [
      { v: ['G4@3:8'] },
      { v: ['C5@2:8t D5:8t E5:8t F5:4', 'C4:2'], bar: '|:' },
      { v: ['~G5:16 F5:8^ E5:8 D5:4_', 'G3:2'] },
      { v: ['D5:4 r:4', 'G3:4 r:4'], bar: ':|', end: 1 },
    ] },
    { state: 'done', key: 0, measures: [
      { v: ['Fn5:4 F5:4 C6:4', 'D4:2.'], key: 2, time: '3/4', end: 2 },
      { v: ['E5:8 D5:8 C5:8 B4:8 A4:4', 'A3:2_ A3:8 s:8'] },
      { v: ['D5:2.', 'D4+F4+A4:2.'], bar: '|]' },
    ] },
  ]);
  const ms = M.resolve(r.lines);
  assert.deepEqual(ms.map((m) => m.no), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(ms.flatMap((m) => m.issues), []);
  assert.deepEqual(ms[4].slices.map((s) => s.notes.map((n) => n.midi)), [[65, 50], [65], [73]]); // F natural carries, C sharp from the new key
});

test('a compressed .mxl reads the same as the plain file', async () => {
  const text = await readScore(readFileSync(fixture('study-tab.mxl')));
  assert.equal(text, readFileSync(fixture('study-tab.musicxml'), 'utf8'));
});

test('a plain treble clef at sounding pitch is moved up an octave', () => {
  const xml = readFileSync(fixture('study-tab.musicxml'), 'utf8').replace(/<clef-octave-change>-1<\/clef-octave-change>/, '');
  const r = fromMusicXML(xml);
  assert.equal(r.lines[0].measures[0].v[1], 'G3@6:2.');
  assert.match(r.warnings.join(' '), /sounding pitch/);
});

test('import never throws', () => {
  const xml = readFileSync(fixture('dance-two-parts.musicxml'), 'utf8');
  for (const bad of ['', 'not xml at all', '<html><body>hi</body></html>', xml.slice(0, xml.length / 2), xml.slice(0, 3000), xml.replace(/<duration>/g, '<duration>x'), xml.replace(/<type>[^<]*<\/type>/g, '')]) {
    const r = fromMusicXML(bad);
    assert.ok(Array.isArray(r.lines) && Array.isArray(r.warnings));
    if (!r.lines.length) assert.ok(r.warnings.length);
    else M.resolve(r.lines);
  }
  assert.deepEqual(fromMusicXML('<html/>').warnings, ['This file is not a MusicXML score.']);
});

test('a pickup before a start repeat joins the first section', () => {
  const r = fromMusicXML(readFileSync(fixture('dance-two-parts.musicxml'), 'utf8'));
  assert.deepEqual(M.sections(M.assignTab(M.resolve(r.lines))).map((s) => s.name), ['Pickup to 3', 'Measures 4–6']);
});

test('the second half of a measure split by a repeat is exported uncounted, with its own number', () => {
  const xml = toMusicXML({ title: 'Split', tuning: 'std', lines: [{ key: 0, time: '3/4', measures: [{ v: ['C5:2.'] }, { v: ['C5:2'], bar: ':|' }, { v: ['C5:4'] }, { v: ['C5:2.'] }] }] });
  assert.deepEqual([...xml.matchAll(/<measure number="([^"]+)"( implicit="yes")?/g)].map((m) => m[1] + (m[2] ? '*' : '')), ['1', '2', '2X*', '3']);
});
