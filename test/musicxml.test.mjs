import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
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

/* ---------- hostile and broken files ---------- */

test('pathological XML returns fast with a warning, never hangs or throws', () => {
  const inputs = {
    'DOCTYPE subset never closed': '<!DOCTYPE x ' + '[]'.repeat(100000),
    'open tags never closed': '<a '.repeat(70000),
    'deep unclosed tags, unmatched closes': '<a>'.repeat(40000) + '</b>'.repeat(40000),
    'attribute without =': '<score-partwise ' + 'x'.repeat(250000) + '>',
    'unpaired quotes': '<a ">'.repeat(50000) + '<b>'.repeat(10000),
    'comment, CDATA, PI never closed': '<!--' + '<a>'.repeat(50000) + '<![CDATA[' + '<?'.repeat(50000),
    'lone <': '< '.repeat(120000),
    'entities': '<score-partwise>' + '&a'.repeat(100000) + '&#99999999999;'.repeat(10000),
  };
  for (const [name, xml] of Object.entries(inputs)) {
    assert.ok(xml.length >= 200000, name);
    const t0 = performance.now(), r = fromMusicXML(xml), took = performance.now() - t0;
    assert.ok(took < 300, `${name}: ${took.toFixed(0)} ms`); // about 1-30 ms; before, minutes for the first, seconds for the next two
    assert.ok(r.warnings.length && Array.isArray(r.lines), name);
  }
  // only the first 64 levels nest: a score buried deeper is read with a warning
  const deep = '<x>'.repeat(70) + readFileSync(fixture('study-tab.musicxml'), 'utf8').replace(/^[\s\S]*?(<score-partwise)/, '$1');
  assert.equal(parseXML('<a>'.repeat(100)).deep, true);
  assert.ok(Array.isArray(fromMusicXML(deep).warnings));
});

test('the reader keeps what the old one read: quotes, entities, CDATA, comments, a DOCTYPE with a subset', () => {
  const doc = parseXML(`<?xml version="1.0"?><!DOCTYPE s [<!ENTITY x "y">]><!-- c --><s:a b='1>2' c="it's" d=bare e = "x&amp;y"><b/><c x="1"/>t&lt;<![CDATA[<raw>]]><d></a></b>tail</d></s:a>`);
  const a = doc.c[0];
  assert.deepEqual([a.n, a.a], ['a', { b: '1>2', c: "it's", d: 'bare', e: 'x&y' }]);
  assert.deepEqual(a.c.map((x) => x.n), ['b', 'c', 'd']);
  assert.equal(a.t, 't<<raw>');
  assert.equal(a.c[2].t, ''); // </a> closes d and a, </b> closes nothing, so the text after them is at the top
  assert.equal(doc.t, 'tail');
});

test('a 2 MB score imports in reasonable time', () => {
  const mel = ['E5', 'F#5', 'G5', 'A5', 'B5', 'C6', 'D6', 'E6'], bass = ['E3', 'A3', 'D4', 'G3'];
  const ms = Array.from({ length: 640 }, (_, i) => ({ v: [mel.map((n, k) => `${mel[(k + i) % 8]}+${['B4', 'G4', 'C5'][k % 3]}!${'ima'[k % 3]}:8`).join(' '), bass.map((n, k) => `${bass[(k + i) % 4]}@${6 - (k % 2)}:4`).join(' ')] }));
  const xml = toMusicXML({ title: 'Big', tuning: 'std', tempo: 80, lines: Array.from({ length: 160 }, (_, l) => ({ key: 1, time: '4/4', measures: ms.slice(l * 4, l * 4 + 4) })) });
  assert.ok(xml.length > 2e6);
  const t0 = performance.now(), r = fromMusicXML(xml), took = performance.now() - t0;
  assert.ok(took < 2000, `took ${took.toFixed(0)} ms`); // about 0.15 s on a laptop
  assert.deepEqual(r.warnings, ['Only the first 200 of 640 measures were imported.']);
  assert.deepEqual(r.lines[0].measures[0].v, ['B4!i+E5:8 G4!m+F#5:8 C5!a+G5:8 B4!i+A5:8 G4!m+B5:8 C5!a+C6:8 B4!i+D6:8 G4!m+E6:8', 'E3@6:4 A3@5:4 D4@6:4 G3@5:4']); // chords low to high
});

// a zip file by hand: [{name, data (bytes), method: 0 stored | 8 deflated, size?: claimed size, at?: claimed offset}]
function zip(entries) {
  const locals = [], central = [];
  let at = 0;
  for (const f of entries) {
    const name = Buffer.from(f.name), data = f.method === 8 ? deflateRawSync(f.data) : Buffer.from(f.data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(f.method, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(f.data.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(f.method, 10); ch.writeUInt32LE(f.size ?? data.length, 20); ch.writeUInt32LE(f.data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(f.at ?? at, 42);
    locals.push(lh, name, data); central.push(ch, name);
    at += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

test('.mxl: a small file that unpacks to more than 20 MB is refused, damaged offsets are caught', async () => {
  const score = readFileSync(fixture('study-tab.musicxml'));
  assert.equal(await readScore(zip([{ name: 'score.musicxml', data: score, method: 8 }])), score.toString('utf8'));
  assert.equal(await readScore(zip([{ name: 'score.musicxml', data: score, method: 0 }])), score.toString('utf8'));
  const bomb = zip([{ name: 'score.musicxml', data: Buffer.alloc(30e6, 0x20), method: 8 }]);
  assert.ok(bomb.length < 100e3);
  const t0 = performance.now();
  await assert.rejects(readScore(bomb), /too large/);
  assert.ok(performance.now() - t0 < 2000);
  await assert.rejects(readScore(zip([{ name: 'score.musicxml', data: score, method: 0, size: 5e6 }])), /damaged/); // size past the end
  await assert.rejects(readScore(zip([{ name: 'score.musicxml', data: score, method: 0, at: 4e9 }])), /damaged/); // header past the end
  await assert.rejects(readScore(zip([{ name: 'score.musicxml', data: score, method: 0, at: 7 }])), /damaged/); // not a local header
});

/* ---------- ties, split measures, capo, odd text ---------- */

const note = (step, oct, o = '') => `<note>${o.includes('chord') ? '<chord/>' : ''}<pitch><step>${step}</step><octave>${oct}</octave></pitch><duration>4</duration>${o.includes('start') ? '<tie type="start"/>' : ''}${o.includes('stop') ? '<tie type="stop"/>' : ''}<voice>1</voice><type>whole</type></note>`;
const score = (...measures) => `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>G</part-name></score-part></part-list><part id="P1">${measures.map((m, i) => `<measure number="${i + 1}">${i ? '' : '<attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef></attributes>'}${m}</measure>`).join('')}</part></score-partwise>`;

test('a tie on only some notes of a chord is left out, with a warning naming the measure', () => {
  const r = fromMusicXML(score(note('C', 3, 'start') + note('E', 3, 'chord'), note('C', 3, 'stop') + note('E', 3, 'chord')));
  assert.deepEqual(r.lines[0].measures.map((m) => m.v), [['C4+E4:1'], ['C4+E4:1']]); // C is struck again, E is not held silently
  assert.deepEqual(r.warnings, ['Measure 1: a tie on only some notes of a chord was left out, so they are played again.']);
  const all = fromMusicXML(score(note('C', 3, 'start') + note('E', 3, 'chord start'), note('C', 3, 'stop') + note('E', 3, 'chord stop')));
  assert.deepEqual([all.lines[0].measures[0].v, all.warnings], [['C4+E4:1_'], []]);
  const later = fromMusicXML(score(note('C', 3) + note('E', 3, 'chord start'), note('E', 3, 'stop')));
  assert.deepEqual([later.lines[0].measures[0].v, later.warnings.length], [['C4+E4:1'], 1]); // the tie on the second note counts too
});

test('a measure split by a repeat survives export and import as two halves sharing a number', () => {
  const piece = { title: 'Split', tuning: 'std', tempo: 72, lines: [{ state: 'done', key: 0, time: '3/4', measures: [{ v: ['C5:2.'] }, { v: ['D5:2'], bar: ':|' }, { v: ['E5:4'] }, { v: ['F5:2.'] }] }] };
  const back = fromMusicXML(toMusicXML(piece));
  assert.deepEqual(back.warnings, []);
  assert.deepEqual(texts(back), texts(piece));
  assert.deepEqual(back.lines[0].measures.map((m) => m.bar || ''), ['', ':|', '', '']);
  const ms = M.resolve(back.lines);
  assert.deepEqual(ms.map((m) => [m.no, m.split, m.len / M.Q, m.issues.length]), [[1, 0, 3, 0], [2, 1, 2, 0], [2, 2, 1, 0], [3, 0, 3, 0]]);
  assert.deepEqual(shape(back), shape(piece));
  // the same after a |: in the middle of a measure
  const start = { ...piece, lines: [{ ...piece.lines[0], measures: [{ v: ['C5:2.'] }, { v: ['D5:2'] }, { v: ['E5:4'], bar: '|:' }, { v: ['F5:2.'], bar: ':|' }] }] };
  const b2 = fromMusicXML(toMusicXML(start));
  assert.deepEqual([b2.warnings, texts(b2), M.resolve(b2.lines).map((m) => m.no)], [[], texts(start), [1, 2, 2, 3]]);
});

test('control characters in titles from storage are left out of the export', () => {
  const xml = toMusicXML({ ...EXAMPLE, title: 'Ro\u0000man\u0007ce\u001f \ud800x \u00e9\ud83c\udfb8', composer: 'A\u000bB\ttab' });
  assert.match(xml, /<work-title>Romance x é🎸<\/work-title>/);
  assert.match(xml, /<creator type="composer">AB\ttab<\/creator>/);
  assert.equal(wellFormed(xml), 'ok');
  assert.doesNotMatch(xml, /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
  assert.deepEqual([fromMusicXML(xml).title], ['Romance x é🎸']);
});

test('a capo is exported in the staff details and read back', () => {
  const xml = toMusicXML({ ...EXAMPLE, capo: 3 });
  assert.match(xml, /<staff-details><capo>3<\/capo><\/staff-details>/);
  assert.equal(fromMusicXML(xml).capo, 3);
  const both = toMusicXML({ ...TRICKY, capo: 9 });
  assert.match(both, /<\/staff-tuning><capo>9<\/capo><\/staff-details>/); // after the tuning, as the schema orders it
  const back = fromMusicXML(both);
  assert.deepEqual([back.capo, back.tuning, back.warnings], [9, 'dropD', []]);
  assert.equal('capo' in fromMusicXML(toMusicXML(EXAMPLE)), false); // no capo, no field
  assert.doesNotMatch(toMusicXML({ ...EXAMPLE, capo: 12 }), /<capo>/); // out of reach, as capoOf says
  const odd = fromMusicXML(xml.replace('<capo>3</capo>', '<capo>14</capo>'));
  assert.deepEqual(['capo' in odd, odd.warnings], [false, ['The capo in the file is out of reach and was left out.']]);
});

test('the capo is read only from the imported part, not from another instrument\'s', () => {
  const capo = (c) => `<attributes><staff-details><capo>${c}</capo></staff-details></attributes>`;
  const two = (p1, p2) => score(p1 + note('C', 4)).replace('</part-list>', '<score-part id="P2"><part-name>Second guitar</part-name></score-part></part-list>')
    .replace('</part></score-partwise>', `</part><part id="P2"><measure number="1"><attributes><divisions>1</divisions><clef><sign>G</sign><line>2</line></clef></attributes>${p2}${note('E', 4)}</measure></part></score-partwise>`);
  const a = fromMusicXML(two('', capo(5)));
  assert.equal('capo' in a, false);
  assert.ok(a.warnings.includes('Only the first part with notes was imported.'));
  assert.equal(fromMusicXML(two(capo(2), capo(5))).capo, 2);
  // a second staff in the same part that isn't notation or tab (a piano left hand, say) doesn't count either
  assert.equal('capo' in fromMusicXML(score('<attributes><staff-details number="3"><capo>4</capo></staff-details></attributes>' + note('C', 4))), false);
  assert.equal(fromMusicXML(score('<attributes><staff-details number="1"><capo>4</capo></staff-details></attributes>' + note('C', 4))).capo, 4);
});

test('a DOCTYPE subset with ]> inside a comment or a quoted string still reads', () => {
  const plain = score(note('C', 4));
  // what follows a ]> cut short would open an element around the score
  for (const sub of ['<!-- ]> -->', '<!-- ]> <old-header> -->', '<!ENTITY x "a]> <b">', "<!ENTITY y 'it]> <s'>", '<?pi ]> <c ?>', '<!-- \' --><!ENTITY z "q">']) {
    const r = fromMusicXML(`<?xml version="1.0"?><!DOCTYPE score-partwise [${sub}]>${plain}`);
    assert.equal(r.lines.length, 1, sub);
    assert.deepEqual(r.warnings, [], sub);
  }
  // unclosed comments and quotes in the subset, and many of them, stay fast
  for (const xml of ['<!DOCTYPE x [' + '<!--'.repeat(60000), '<!DOCTYPE x [' + '"]'.repeat(120000), '<!DOCTYPE x [' + '<!-- -->"a"'.repeat(30000)]) {
    const t0 = performance.now(), r = fromMusicXML(xml);
    assert.ok(performance.now() - t0 < 300);
    assert.ok(r.warnings.length);
  }
});

test('.mxl errors are worded for the player and marked so the app shows them', async () => {
  const score = readFileSync(fixture('study-tab.musicxml'));
  const broken = zip([{ name: 'score.musicxml', data: score, method: 8 }]);
  broken.fill(0x55, 40, 200); // inside the packed data
  for (const [buf, want] of [[broken, /damaged/], [new Uint8Array([0x50, 0x4b, 1, 2]), /damaged/], [zip([{ name: 'readme.txt', data: Buffer.from('x'), method: 0 }]), /no score/], [zip([{ name: 'a.xml', data: score, method: 12 }]), /packed in a way/]]) {
    await assert.rejects(readScore(buf), (e) => e.code === 'mxl' && want.test(e.message));
  }
});
