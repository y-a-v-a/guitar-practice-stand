// How well Claude read a line: what it read (line.r0) against the text after the owner's corrections. Pure, no DOM.
// Notes are compared as sounding pitch and length after key and carried accidentals (M.resolve), so a needless printed
// natural or another spelling of the same pitch is not an error. Measures, then each voice's notes, are lined up by
// sequence (edit distance), not by time, so one wrong length is one error and does not make every later note wrong.
import { joinTies } from './audio.js';
import { resolve } from './music.js';

// A line on its own, resolved and its ties joined. The meter is printed once, so a line may not say it: a tie goes over a barline
// where the notes of the measure end, whatever the meter. One into the next line is given something to hold there, which rings
// without end.
function music(line) {
  let ms = [];
  try { ms = resolve([{ key: line?.key, time: line?.time, measures: Array.isArray(line?.measures) ? line.measures : [] }]); } catch { ms = []; }
  let at = 0;
  for (const m of ms) { m.at = at; at += Math.max(0, ...m.voices.map((v) => v.total)); }
  const on = (ms.at(-1)?.voices || []).map((v) => v.events.at(-1)).filter((e) => e.tie && !e.rest);
  const evs = on.map((e) => ({ vi: e.vi, t: 0, notes: e.notes.map((n) => ({ midi: n.midi, dur: Infinity })) }));
  joinTies([...ms, { id: 'next', at, slices: [{ evs }] }]);
  return [ms, evs];
}

// a line -> measures of voices (by position) of events {m: sorted midis, t: ticks, g: grace, tie: tied on, as written, holds: the
// midis that this tie keeps ringing}; rests are left out
function events(line) {
  const [ms, next] = music(line), before = [];
  const link = (e, x) => { for (const n of e.notes) if (n.heldOver) before[e.vi]?.holds.add(n.midi); before[e.vi] = x; };
  const out = ms.map((m) => {
    const vs = [];
    for (const v of m.voices) {
      const out = [];
      for (const e of v.events) {
        for (const g of e.graces) if (g.notes.length) out.push({ m: g.notes.map((n) => n.midi).sort((a, b) => a - b), t: 0, g: true, tie: false, holds: new Set() });
        if (e.rest || !e.notes.length) continue;
        const x = { m: e.notes.map((n) => n.midi).sort((a, b) => a - b), t: Math.round(e.ticks), g: false, tie: e.tie, holds: new Set() };
        link(e, x);
        out.push(x);
      }
      vs[v.vi] = out;
    }
    return vs;
  });
  for (const e of next) link(e);
  return out;
}

const common = (a, b) => { let i = 0, j = 0, n = 0; while (i < a.length && j < b.length) { if (a[i] === b[j]) { n++; i++; j++; } else if (a[i] < b[j]) i++; else j++; } return n; };
const sameM = (a, b) => a.length === b.length && common(a, b) === a.length;
// Notes both have, tied on in only one of them, where that tie does hold a note: one that leads to another pitch is not heard, and
// where the tie was read but the note after it wrong, the wrong pitch is the only error.
const ties = (o, c) => c.m.filter((x) => o.m.includes(x) && ((c.holds.has(x) && !o.tie) || (o.holds.has(x) && !c.tie))).length;
// cost of reading event o where the corrected text has c: 0 same, 0.3 length or tie only, up to 0.7 pitch only, 1 both
const cost = (o, c) => (sameM(o.m, c.m) ? 0 : 0.7 * (1 - common(o.m, c.m) / Math.max(o.m.length, c.m.length))) + (o.t === c.t && !ties(o, c) ? 0 : 0.3);

// edit distance between a and b (gap 1, substitution sub(x, y) <= 1); returns [total, pairs [i|-1, j|-1]]
function align(a, b, sub) {
  const n = a.length, k = b.length, d = Array.from({ length: n + 1 }, (_, i) => Float64Array.from({ length: k + 1 }, (_, j) => i + j));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= k; j++) d[i][j] = Math.min(d[i - 1][j - 1] + sub(a[i - 1], b[j - 1]), d[i - 1][j] + 1, d[i][j - 1] + 1);
  const pairs = [];
  let i = n, j = k;
  while (i || j) {
    if (i && j && Math.abs(d[i][j] - (d[i - 1][j - 1] + sub(a[i - 1], b[j - 1]))) < 1e-9) pairs.push([--i, --j]);
    else if (i && Math.abs(d[i][j] - (d[i - 1][j] + 1)) < 1e-9) pairs.push([--i, -1]);
    else pairs.push([-1, --j]);
  }
  return [d[n][k], pairs.reverse()];
}

const ZERO = () => ({ notes: 0, right: 0, pitch: 0, length: 0, missing: 0, extra: 0, added: 0, removed: 0 });
const size = (evs) => evs.reduce((a, e) => a + e.m.length, 0);
const voices = (a, b) => Array.from({ length: Math.max(a.length, b.length) }, (_, vi) => [a[vi] || [], b[vi] || []]);

// one measure as read (o) against as corrected (c), added into n
function measureInto(n, o, c) {
  for (const [ov, cv] of voices(o, c)) {
    for (const [i, j] of align(ov, cv, cost)[1]) {
      if (j < 0) { n.extra += ov[i].m.length; continue; }
      const e = cv[j];
      n.notes += e.m.length;
      if (i < 0) { n.missing += e.m.length; continue; }
      const r = ov[i], same = common(r.m, e.m), swapped = Math.min(e.m.length, r.m.length) - same;
      n.pitch += swapped;
      n.missing += e.m.length - same - swapped;
      n.extra += r.m.length - same - swapped;
      const off = r.t === e.t ? ties(r, e) : same;
      n.length += off;
      n.right += same - off;
    }
  }
}
// 0 when two measures hold the same notes, 1 when nothing lines up
function distance(o, c) {
  let sum = 0, most = 0;
  for (const [ov, cv] of voices(o, c)) { sum += align(ov, cv, cost)[0]; most += Math.max(ov.length, cv.length); }
  return most ? Math.min(1, sum / most) : 0;
}

export const pct = (n) => (!n.notes ? null : n.right === n.notes ? 100 : Math.min(99, Math.round((100 * n.right) / n.notes)));
// anything changed that touches notes or measures
export const fixed = (n) => n.right !== n.notes || n.extra > 0 || n.added > 0 || n.removed > 0;

// r0: the line as read ({key, time, measures}); now: the line as it is. Counts, all in notes except added/removed (measures):
// notes (in the corrected text), right (pitch and length as read), pitch (another pitch was read), length (right pitch,
// wrong length, or a tie dropped or added after it), missing (not read at all), extra (read but not there), added and removed measures; pct = right / notes.
export function compare(r0, now) {
  const a = events(r0), b = events(now), n = ZERO();
  for (const [i, j] of align(a, b, distance)[1]) {
    if (i < 0) { n.added++; for (const v of b[j]) if (v) { n.notes += size(v); n.missing += size(v); } }
    else if (j < 0) { n.removed++; for (const v of a[i]) if (v) n.extra += size(v); }
    else measureInto(n, a[i], b[j]);
  }
  return { ...n, pct: pct(n) };
}

// Another count of the same, by what is heard: each note struck as start, pitch and how long it rings, whichever voice it is written
// in, and a note two voices share only once (at its longest). Tied notes are one note, as they are played (joinTies), and grace
// notes sound one after another, so each has its place before the main note. Slurs are not looked at. For a reading against a
// transcription made apart from it, where the voices may be split another way and still be right. Measures are lined up in order.
// {notes, right, length, missing, extra, pct, wrong: [text]}
export function compareSound(r0, now) {
  const heard = (line) => music(line)[0].map((m) => {
    const out = new Map(), put = (k, ticks) => out.set(k, Math.max(out.get(k) ?? 0, Math.round(ticks)));
    for (const v of m.voices) for (const e of v.events) {
      const at = Math.round(e.t);
      e.graces.forEach((g, i) => { for (const n of g.notes) put(`grace ${n.midi}, ${e.graces.length - i} before the note at ${at}`, 0); });
      if (!e.rest) for (const n of e.notes) if (!n.heldOver) put(`${n.midi} at ${at}`, n.ring);
    }
    return out;
  });
  const long = (ticks) => (ticks === Infinity ? 'into the next line' : ticks);
  const a = heard(r0), b = heard(now), n = { notes: 0, right: 0, length: 0, missing: 0, extra: 0 }, wrong = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const o = a[i] || new Map(), c = b[i] || new Map();
    for (const [k, ticks] of c) {
      n.notes++;
      if (!o.has(k)) { n.missing++; wrong.push(`measure ${i + 1}: missed ${k}`); }
      else if (o.get(k) !== ticks) { n.length++; wrong.push(`measure ${i + 1}: ${k} lasts ${long(o.get(k))}, not ${long(ticks)}`); }
      else n.right++;
    }
    for (const k of o.keys()) if (!c.has(k)) { n.extra++; wrong.push(`measure ${i + 1}: extra ${k}`); }
  }
  return { ...n, pct: pct(n), wrong };
}

export function sum(list) {
  const n = ZERO();
  for (const c of list) for (const k of Object.keys(n)) n[k] += c?.[k] || 0;
  return { ...n, pct: pct(n) };
}

// The reading report the owner copies out: per line read by Claude, what was read, what it is now, and the counts.
export function report(piece, made = new Date()) {
  const lines = (piece.lines || []).flatMap((l, i) => (l?.r0 && Array.isArray(l.measures) ? [{
    line: i + 1, prompt: l.r0.pv || null, key: l.key ?? 0, time: l.time || null,
    r0: { key: l.r0.key, ...(l.r0.time && { time: l.r0.time }), measures: l.r0.measures },
    now: { key: l.key ?? 0, ...(l.time && { time: l.time }), measures: l.measures.map(({ v, key, time, bar }) => ({ v, ...(key != null && { key }), ...(time && { time }), ...(bar && { bar }) })) },
    counts: compare(l.r0, l),
  }] : []));
  return { app: 'guitar-practice-stand', kind: 'reading-report', version: 1, made: made.toISOString(), title: piece.title || '', tuning: piece.tuning, lines, total: sum(lines.map((l) => l.counts)) };
}
