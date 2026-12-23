// Music model: token text -> events -> tab. Pure functions, no DOM.
// Token text, per voice: "E5:8 C5+G4:4. r:8 F#4@3=2:16t" (pitch as printed, :duration, @string, =finger, !pima, _ tie, ^ slur, ~ grace)
// A capo leaves the written pitch alone: tab frets count from the capo, fewer frets are left, and it all sounds capo semitones higher.

export const Q = 1680; // ticks per quarter
const SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const STEPS = 'CDEFGAB';
const ALTER = { '': null, n: 0, '#': 1, '##': 2, x: 2, b: -1, bb: -2 };
const ACC = { '-2': 'bb', '-1': 'b', 0: 'n', 1: '#', 2: '##' };
const TUP = { t: [3, 2], t3: [3, 2], t5: [5, 4], t6: [6, 4], t7: [7, 4] };

export const TUNINGS = {
  std: { name: 'Standard', midi: [64, 59, 55, 50, 45, 40] },
  dropD: { name: '6th string to D', midi: [64, 59, 55, 50, 45, 38] },
  gd: { name: '6th to D, 5th to G', midi: [64, 59, 55, 50, 43, 38] },
  lute: { name: '3rd string to F♯', midi: [64, 59, 54, 50, 45, 40] },
};

export const pitchName = (m) => ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'][m % 12];
// What to tune to, string 6 first: the open strings' sounding pitch without a capo (it goes on after tuning).
export const openStrings = (tuning) => (TUNINGS[tuning] || TUNINGS.std).midi.map((midi, i) => ({ str: i + 1, midi, name: pitchName(midi) })).reverse();

/* ---------- tokens ---------- */

const NOTE = /^([A-G])(##|bb|x|#|b|n)?(-?\d)(?:@([1-6]))?(?:=([0-4]))?(?:!([pima]))?$/;
const TOK = /^(~)?(.+?):(64|32|16|8|4|2|1)(\.{0,2})(t[3567]?)?([_^]*)$/;

export function parseToken(text) {
  const m = TOK.exec(text.replace(/^([^+:]+)(:[\d.t]+[_^]*)([@=!].+)$/, '$1$3$2')); // marks written after the length are moved back
  if (!m) return null;
  const [, grace, body, d, dots, tup, flags] = m;
  let ticks = (Q * 4) / +d;
  ticks *= dots.length === 2 ? 1.75 : dots.length ? 1.5 : 1;
  if (tup) ticks *= TUP[tup][1] / TUP[tup][0];
  const tok = { grace: !!grace, base: +d, dots: dots.length, tup: tup || '', tie: flags.includes('_'), slur: flags.includes('^'), ticks, notes: [], rest: false, space: false };
  if (body === 'r') tok.rest = true;
  else if (body === 's') tok.rest = tok.space = true;
  else {
    for (const p of body.split('+')) {
      const n = NOTE.exec(p);
      if (!n) return null;
      tok.notes.push({ step: n[1], acc: n[2] || '', oct: +n[3], string: n[4] ? +n[4] : 0, finger: n[5] ? +n[5] : null, rh: n[6] || '' });
    }
  }
  return tok;
}

export function formatToken(t) {
  const body = t.space ? 's' : t.rest ? 'r' : t.notes.map((n) => n.step + n.acc + n.oct + (n.string ? '@' + n.string : '') + (n.finger != null ? '=' + n.finger : '') + (n.rh ? '!' + n.rh : '')).join('+');
  return (t.grace ? '~' : '') + body + ':' + t.base + '.'.repeat(t.dots) + t.tup + (t.tie ? '_' : '') + (t.slur ? '^' : '');
}

export const splitVoice = (s) => String(s || '').trim().split(/\s+/).filter(Boolean);

/* ---------- key and meter ---------- */

export function keyAlter(step, key) {
  const i = key > 0 ? 'FCGDAEB'.indexOf(step) : 'BEADGCF'.indexOf(step);
  return i < Math.abs(key) ? Math.sign(key) : 0;
}
export const KEY_SPEC = (k) => ({ '-7': 'Cb', '-6': 'Gb', '-5': 'Db', '-4': 'Ab', '-3': 'Eb', '-2': 'Bb', '-1': 'F', 0: 'C', 1: 'G', 2: 'D', 3: 'A', 4: 'E', 5: 'B', 6: 'F#', 7: 'C#' })[k] || 'C';
// A meter that can't be counted (0/4, 99/1, 4/3) is read as 4/4; ok says whether it was usable.
export function meter(t) {
  const m = /^(\d+)\/(\d+)$/.exec(t || '');
  const ok = !!m && +m[1] >= 1 && +m[1] <= 32 && [1, 2, 4, 8, 16, 32].includes(+m[2]);
  const n = ok ? +m[1] : 4, d = ok ? +m[2] : 4;
  const compound = d >= 8 && n % 3 === 0 && n > 3;
  return { n, d, len: (n * Q * 4) / d, beat: compound ? (3 * Q * 4) / d : (Q * 4) / d, compound, ok };
}

/* ---------- a whole piece, resolved ---------- */

export const FRETS = 19;
export const capoOf = (p) => (Number.isInteger(p?.capo) && p.capo > 0 && p.capo < 10 ? p.capo : 0);

// lines: [{key, time, measures:[{v:[..], key?, time?, bar?, end?, pos?}]}]
// Never throws on odd stored shapes: a measure that isn't an object is left out, a string v is one voice.
// A measure split by a repeat or double barline is two partial measures that add up to the meter: neither is
// flagged, each takes its real length, and both carry the printed number (ids stay li.mi).
export function resolve(lines, tuning = 'std', capo = 0) {
  const raw = [];
  let key = 0, time = '4/4', carry = {};
  const open = TUNINGS[tuning] || TUNINGS.std;
  const low = open.midi[5], high = open.midi[0] + FRETS - capo;
  const setTime = (t, issues) => { if (!t) return; if (meter(t).ok) time = t; else issues.push(`can't count the time signature “${String(t).slice(0, 8)}”`); };
  // a key is -7..7 sharps (+) or flats (-); any other number is left out and the key before stays
  const setKey = (k, issues) => { if (typeof k !== 'number') return; if (Number.isInteger(k) && Math.abs(k) <= 7) key = k; else issues.push(`can't use the key signature “${String(k).slice(0, 8)}”`); };
  const range = (n, issues) => { if (n.midi < low) issues.push('a note below the lowest string'); if (n.midi > high) issues.push('a note above the fretboard'); };
  (Array.isArray(lines) ? lines : []).forEach((line, li) => {
    if (!line || !Array.isArray(line.measures)) return;
    const lineIssues = [];
    setKey(line.key, lineIssues);
    setTime(line.time, lineIssues);
    line.measures.forEach((src, mi) => {
      if (!src || typeof src !== 'object') return;
      const issues = lineIssues.splice(0), voices = [];
      setKey(src.key, issues);
      setTime(src.time, issues);
      const met = meter(time);
      (Array.isArray(src.v) ? src.v : typeof src.v === 'string' ? [src.v] : []).forEach((text, vi) => {
        const events = [];
        let t = 0, graces = [];
        splitVoice(text).forEach((raw, ti) => {
          const tok = parseToken(raw);
          if (!tok) { issues.push(`can't read “${raw.slice(0, 20)}”`); return; }
          if (tok.grace) { graces.push({ ...tok, raw, ti, vi }); return; }
          const ev = { ...tok, t, vi, ti, graces };
          graces = [];
          ev.notes = tok.notes.map((n, ni) => ({ ...n, ni, vi, ti }));
          events.push(ev);
          t += tok.ticks;
        });
        if (events.length) voices.push({ vi, events, total: Math.round(t) });
      });

      // accidentals: printed one, else tied over (same voice, first beat), else earlier in this measure, else the key
      const seen = {}, all = voices.flatMap((v) => v.events).sort((a, b) => a.t - b.t || a.vi - b.vi), next = {};
      const longest = Math.max(0, ...voices.map((v) => v.total));
      for (const ev of all) {
        for (const g of ev.graces) for (const n of g.notes) { alter(n, seen, key, {}); range(n, issues); }
        for (const n of ev.notes) {
          alter(n, seen, key, ev.t === 0 ? carry[ev.vi] || {} : {});
          range(n, issues);
          if (ev.tie && ev.t + ev.ticks >= longest - 1) (next[ev.vi] ||= {})[n.step + n.oct] = n.alter;
        }
      }
      carry = next;
      if (!voices.length) issues.push('nothing read here');
      raw.push({ li, mi, key, time, met, src, issues, voices, longest });
    });
  });

  // pair up the two halves of a measure split by a repeat or double barline
  const partial = (r) => r.longest > 0 && r.longest < r.met.len - 1;
  const half = new Array(raw.length).fill(0);
  raw.forEach((r, i) => {
    const b = raw[i + 1];
    if (i === 0 || half[i] || !b || !partial(r) || !partial(b) || r.met.len !== b.met.len) return;
    if (!/(:\|:?|\|\|)$/.test(String(r.src.bar || '')) && !/^\|:/.test(String(b.src.bar || ''))) return;
    if (Math.abs(r.longest + b.longest - r.met.len) <= 2) { half[i] = 1; half[i + 1] = 2; }
  });

  const out = [];
  let at = 0, number = 1;
  raw.forEach((r, i) => {
    const { li, mi, key, time, met, src, issues, voices, longest } = r, prev = out.at(-1);
    const pickup = i === 0 && partial(r);
    const len = pickup || half[i] ? longest : Math.max(longest, met.len), beats = (x) => +(x / met.beat).toFixed(2);
    const want = half[i] ? len : met.len;
    for (const v of voices) if (!pickup && Math.abs(v.total - want) > 2) issues.push(`voice ${v.vi + 1} adds up to ${beats(v.total)} beats instead of ${beats(want)}`);
    if (half[i] === 2) number--;
    out.push({
      id: li + '.' + mi, li, mi, at, len, key, time, met, pickup, split: half[i],
      no: pickup ? 0 : number, showKey: !prev || key !== prev.key, showTime: !prev || time !== prev.time,
      bar: String(src.bar || ''), end: +src.end === 1 || +src.end === 2 ? +src.end : 0, pos: String(src.pos || ''), unsure: !!src.unsure, issues: [...new Set(issues)], voices, slices: slice(voices, len),
    });
    if (!pickup) number++;
    at += len;
  });
  const beat = out.find((m) => !m.pickup)?.met.beat ?? out[0]?.met.beat;
  for (const m of out) m.tempoBeat = beat; // the tempo counts beats of the first full measure's meter, see Player
  return out;
}

function alter(n, seen, key, tied) {
  const k = n.step + n.oct;
  if (n.acc) n.alter = seen[k] = ALTER[n.acc];
  else if (k in tied) n.alter = tied[k]; // a tie keeps its pitch, whatever another voice prints at the same instant
  else if (k in seen) n.alter = seen[k];
  else n.alter = keyAlter(n.step, key);
  n.midi = (n.oct + 1) * 12 + SEMI[n.step] + n.alter - 12; // written an octave above sounding
  n.vex = n.step.toLowerCase() + (n.alter ? ACC[n.alter] : '') + '/' + n.oct;
}

function slice(voices, len) {
  const by = new Map();
  for (const v of voices) for (const ev of v.events) {
    if (ev.rest || !ev.notes.length) continue;
    if (!by.has(ev.t)) by.set(ev.t, { t: ev.t, evs: [], notes: [] });
    const s = by.get(ev.t);
    s.evs.push(ev);
    for (const n of ev.notes) { n.dur = ev.ticks; n.t = ev.t; s.notes.push(n); }
  }
  const list = [...by.values()].sort((a, b) => a.t - b.t);
  list.forEach((s, i) => { s.dur = (list[i + 1]?.t ?? len) - s.t; });
  return list;
}

// Ticks in a measure where a rest is printed and no voice starts a note: the cursor stops there too, so it keeps up with the beat.
export function rests(m) {
  const notes = new Set(m.slices.map((s) => s.t)), out = new Set();
  for (const v of m.voices) for (const ev of v.events) if (ev.rest && !ev.space && !notes.has(ev.t) && ev.t < m.len) out.add(ev.t);
  return [...out].sort((a, b) => a - b);
}

/* ---------- fingering: beam search over string choices and hand position ---------- */

export function assignTab(measures, tuning = 'std', capo = 0) {
  const open = (TUNINGS[tuning] || TUNINGS.std).midi, top = FRETS - capo;
  const slices = [];
  for (const m of measures) for (const s of m.slices) slices.push({ s, t: m.at + s.t });
  // a slur (^) is played by the left hand, so on one string: remember which pitch each slurred note comes from
  const from = new Map(), last = new Map();
  for (const m of measures) for (const v of m.voices) for (const ev of v.events) {
    const p = last.get(v.vi);
    if (p?.slur && p.notes.length === 1 && ev.notes.length === 1) from.set(ev.notes[0], p.notes[0].midi);
    last.set(v.vi, ev.rest ? null : ev);
  }
  let beam = [{ cost: 0, pos: 1, held: [], prev: null, combo: null, last: null }];
  let tied = new Map();

  for (const { s, t } of slices) {
    const uniq = new Map();
    for (const n of s.notes) {
      const u = uniq.get(n.midi) || { midi: n.midi, dur: 0, string: 0, finger: null, vi: n.vi, from: null };
      u.dur = Math.max(u.dur, n.dur);
      u.string ||= n.string;
      u.finger ??= n.finger;
      u.from ??= from.get(n) ?? null;
      uniq.set(n.midi, u);
    }
    const notes = [...uniq.values()].sort((a, b) => b.midi - a.midi);
    const cands = combos(notes, open, top);
    const next = [];
    for (const st of beam) {
      const held = st.held.filter((h) => h.end > t + 2);
      for (const c of cands) {
        const still = held.filter((h) => h.fret && !c.notes.some((n) => n.string === h.string));
        const need = still.length && c.fretted ? fingersNeeded([...still, ...c.notes]) : 0;
        for (const p of positions(c, st.pos)) {
          let cost = st.cost + c.cost + p.cost;
          const d = Math.abs(p.pos - st.pos);
          if (d) cost += 1 + 0.55 * d;
          if (c.fretted) cost += 0.1 * (p.pos - 1);
          if (need > 4) cost += 4 * (need - 4); // the held notes and the new ones need more than four fingers
          for (const h of held) {
            const same = c.notes.find((n) => n.string === h.string);
            const left = Math.min(4, (h.end - t) / Q);
            if (same && !(tied.has(h.midi) && same.midi === h.midi)) cost += 1.2 + 1.3 * left;
            else if (h.fret && c.fretted && (h.fret < p.pos || h.fret > p.pos + 4)) cost += 1 + 0.8 * left;
          }
          if (st.last && c.notes.length === 1 && st.last.length === 1) cost += 0.12 * Math.abs(c.notes[0].string - st.last[0].string);
          if (st.last) for (const n of c.notes) if (n.from == null && st.last.some((l) => l.string === n.string && Math.abs(l.midi - n.midi) > 3)) cost += 1.5; // leaps should ring across strings
          for (const n of c.notes) if (tied.has(n.midi)) { const h = st.held.find((x) => x.midi === n.midi); if (h && h.string !== n.string) cost += 30; }
          for (const n of c.notes) if (n.from != null) { const h = st.held.find((x) => x.midi === n.from); if (h && h.string !== n.string) cost += 8; } // a slur stays on its string
          next.push({ cost, pos: p.pos, prev: st, combo: c, last: c.notes, h: held });
        }
      }
    }
    next.sort((a, b) => a.cost - b.cost);
    const keys = new Set(), keep = [];
    for (const n of next) {
      const k = n.pos + '|' + n.combo.notes.map((x) => x.string).join('');
      if (keys.has(k)) continue;
      keys.add(k);
      n.held = [...n.h.filter((h) => !n.combo.notes.some((x) => x.string === h.string)), ...n.combo.notes.map((x) => ({ midi: x.midi, string: x.string, fret: x.fret, end: t + x.dur }))];
      n.h = null;
      keep.push(n);
      if (keep.length >= 36) break;
    }
    beam = keep.length ? keep : beam.map((b) => ({ ...b, prev: b, combo: { notes: [], fretted: 0 }, held: [] }));
    tied = new Map(s.evs.filter((e) => e.tie).flatMap((e) => e.notes.map((n) => [n.midi, 1])));
  }

  let st = beam[0];
  for (let i = slices.length - 1; i >= 0 && st; i--, st = st.prev) {
    const { s } = slices[i];
    s.pos = st.pos;
    const map = new Map((st.combo?.notes || []).map((n) => [n.midi, n]));
    for (const n of s.notes) {
      const c = map.get(n.midi);
      n.str = c?.string || 0;
      n.fret = c ? c.fret : null;
    }
  }
  fingers(slices);
  // what could not be placed as written is flagged on its measure
  for (const m of measures) {
    const flag = (x) => { if (!m.issues.includes(x)) m.issues.push(x); };
    for (const v of m.voices) for (const ev of v.events) for (const g of ev.graces) for (const n of g.notes) {
      graceTab(n, ev.notes.reduce((a, b) => (a && Math.abs(a.midi - n.midi) <= Math.abs(b.midi - n.midi) ? a : b), null), open, top);
      if (!n.str) flag(n.midi < open[5] ? 'a note below the lowest string' : 'a note above the fretboard'); // resolve says so too, with the same capo
    }
    for (const s of m.slices) {
      const fr = s.notes.filter((n) => n.fret > 0).map((n) => n.fret + capo);
      if (s.stuck || (fr.length && reach(Math.min(...fr), Math.max(...fr)) > REACH)) flag('a chord that can’t be fingered');
    }
    for (const s of m.slices) for (const n of s.notes) {
      if (!n.str && open.some((o) => n.midi - o >= 0 && n.midi - o <= top)) flag('a chord that can’t be fingered');
      if (n.str && n.string && n.str !== n.string) flag('the printed string doesn’t fit this note');
      if (n.str && n.finger != null && (n.finger === 0 ? n.fret > 0 : n.fret === 0 || n.fin !== n.finger)) flag('the printed finger doesn’t fit this note');
    }
  }
  return measures;
}

// a grace note goes on its main note's string (in a chord: the nearest note's) if it fits there under the top fret, else on the first string it fits
function graceTab(n, main, open, top) {
  const fits = (s) => s > 0 && n.midi - open[s - 1] >= 0 && n.midi - open[s - 1] <= top;
  const on = fits(main?.str) ? main.str : open.findIndex((_, i) => fits(i + 1)) + 1;
  n.str = on; n.fret = on ? n.midi - open[on - 1] : null;
}

// How far the hand has to open for frets lo..hi (counted from the nut, so a capo moves them up), in scale lengths:
// frets 1-5 at the nut are about 0.19, 1-6 0.24. Beyond 0.25 no hand reaches (1-7 at the nut, 3-10, 7-16, 12 to 19+).
const reach = (lo, hi) => 2 ** (-lo / 12) - 2 ** (-hi / 12);
const REACH = 0.25;

function combos(notes, open, top) {
  const opts = notes.map((n) => {
    const list = [];
    for (let i = 0; i < 6; i++) {
      const f = n.midi - open[i];
      if (f < 0 || f > top) continue;
      let c = 0.06 * f + (i > 1 ? 0.12 * Math.max(0, f - 6) : 0) + (f > 12 ? 1 : 0);
      if (f === 0) c -= 0.25;
      if (n.string && n.string !== i + 1) c += 40;
      if (n.finger === 0 && f) c += 20;
      if (n.finger > 0 && !f) c += 20;
      list.push({ midi: n.midi, dur: n.dur, string: i + 1, fret: f, finger: n.finger, from: n.from, cost: c });
    }
    return list;
  });
  let out = [];
  const go = (i, used, acc, cost) => {
    if (i === opts.length) {
      const fr = acc.filter((n) => n.fret).map((n) => n.fret);
      const lo = Math.min(...fr), hi = Math.max(...fr), span = fr.length ? hi - lo : 0;
      if (span > 3) cost += (span - 3) * (span > 4 ? 9 : 2);
      const bar = fr.filter((f) => f === lo).length;
      if (bar > 1 && fr.length > 3) cost += 1;
      if (fr.length - (bar > 1 ? bar - 1 : 0) > 4) cost += 18;
      out.push({ notes: acc, fretted: fr.length, lo, hi, cost });
      return;
    }
    let any = false;
    for (const o of opts[i]) if (!used.includes(o.string)) { any = true; go(i + 1, [...used, o.string], [...acc, o], cost + o.cost); }
    if (!any) go(i + 1, used, acc, cost + 400); // dropping a note is worse than any stretch, so only a note with no string left is lost
  };
  go(0, [], [], 0);
  out.sort((a, b) => a.cost - b.cost);
  return out.slice(0, 28);
}

// fingers a set of fretted notes needs at least: one for the lowest fret (a barre if need be), one per note above it
function fingersNeeded(notes) {
  const fr = notes.filter((n) => n.fret > 0).map((n) => n.fret), lo = Math.min(...fr);
  return fr.length ? 1 + fr.filter((f) => f > lo).length : 0;
}

const byFret = (a, b) => a.fret - b.fret || b.str - a.str;

// Hand positions for a string choice, each with what fingering it costs there. Cached on the choice.
function positions(c, from) {
  if (!c.fretted) return [{ pos: from, cost: 0 }];
  if (c.places) return c.places;
  const list = c.notes.filter((n) => n.fret).map((n) => ({ str: n.string, fret: n.fret, finger: n.finger })).sort(byFret);
  const opens = c.notes.filter((n) => !n.fret).map((n) => n.string);
  const out = [];
  for (let p = Math.max(1, c.hi - 4); p <= Math.max(1, c.lo); p++) {
    let cost = c.hi - p > 3 ? 1.6 : 0;
    for (const n of list) if (n.finger > 0) cost += 2.2 * Math.abs(n.fret - p + 1 - n.finger);
    const best = hands(list, [], p, opens, null, 1)[0];
    out.push({ pos: p, cost: cost + 0.5 * (best ? best.cost : 12), barre: best && best.fins.filter((f) => f === 1).length > 1 });
  }
  const best = out.reduce((a, b) => (b.cost < a.cost ? b : a), out[0]);
  if (best?.barre) return (c.places = out.filter((p) => p.pos === c.lo)); // a barre puts the hand at its fret
  return (c.places = out.length ? out : [{ pos: c.lo, cost: 4 }]);
}

// Finger choices for the fretted notes of one slice, cheapest first: [{cost, fins}], fins in the order of list.
// list: [{str, fret, finger?}] sorted by byFret; held: [{str, fret, fin}] fingers still down; opens: strings ringing open.
// Fingers rise with the frets, and on one fret from the bass side (E: 1-2-3, D: 1-3-2). A finger holds one fret: the
// index can lie across strings at the lowest fret (a barre) if no open string rings under it; another finger covers
// two neighbouring strings only when nothing else works. Each finger wants to sit at fret - pos + 1.
function hands(list, held, pos, opens, last, k = 4) {
  if (!list.length) return [{ cost: 0, fins: [] }];
  const all = [...list, ...held], lo = Math.min(...all.map((n) => n.fret)), fin = [], out = [];
  const cross = (a, fa, b, fb) => (fa === fb ? 0 : (a.fret - b.fret) * (fa - fb) < 0 ? 8 : a.fret === b.fret && (a.str - b.str) * (fa - fb) > 0 ? 1.5 : 0);
  const finish = (cost) => {
    const by = new Map();
    list.forEach((n, i) => by.set(fin[i], [...(by.get(fin[i]) || []), n]));
    for (const h of held) if (by.has(h.fin)) by.get(h.fin).push(h);
    for (const [f, ns] of by) {
      if (ns.length < 2) continue;
      const strs = ns.map((n) => n.str), a = Math.min(...strs), b = Math.max(...strs);
      if (f === 1) {
        if (ns[0].fret !== lo || opens.some((o) => o > a && o < b)) return Infinity;
        cost += 2.5 + 0.2 * (ns.length - 2);
      } else if (ns.length === 2 && b - a === 1) cost += 8;
      else return Infinity;
    }
    return cost;
  };
  const go = (i, min, cost, strict) => {
    if (i === list.length) { const c = finish(cost); if (c < Infinity) out.push({ cost: c, fins: fin.slice() }); return; }
    const n = list[i];
    for (let f = strict ? min : 1; f <= 4; f++) {
      if (n.finger > 0 && f !== n.finger) continue;
      if (held.some((h) => h.fin === f && h.fret !== n.fret) || fin.some((g, j) => j < i && g === f && list[j].fret !== n.fret)) continue;
      let c = cost + Math.abs(f - (n.fret - pos + 1));
      const was = last?.get(n.str + ':' + n.fret);
      if (was && was !== f) c += 0.6; // a finger that just played this note keeps it
      for (const h of held) c += cross(h, h.fin, n, f);
      if (!strict) for (let j = 0; j < i; j++) c += cross(list[j], fin[j], n, f);
      fin[i] = f;
      go(i + 1, f, c, strict);
    }
    fin.length = i;
  };
  go(0, 1, 0, true);
  if (!out.length && list.length <= 6) go(0, 1, 0, false);
  return out.sort((a, b) => a.cost - b.cost).slice(0, k);
}

// Left-hand fingers: a small beam over the slices, so a finger chosen for a held bass can leave room for what follows.
function fingers(slices) {
  let beam = [{ cost: 0, held: [], last: null, prev: null }];
  for (const { s, t } of slices) {
    const own = new Map(); // one note per string; where two voices share it, the one with a printed finger
    for (const n of s.notes) if (n.fret > 0 && own.get(n.str)?.finger == null) own.set(n.str, n);
    const list = [...own.values()].sort(byFret);
    const opens = s.notes.filter((n) => n.str && n.fret === 0).map((n) => n.str);
    const next = [];
    const fr = list.map((n) => n.fret), lo = Math.min(...fr), hi = Math.max(...fr);
    for (const st of beam) {
      // a held note out of the hand's reach is let go
      const held = st.held.filter((h) => h.end > t + 2 && !s.notes.some((n) => n.str === h.str) && !(h.fret > 0 && fr.length && Math.max(hi, h.fret) - Math.min(lo, h.fret) > 4));
      const down = held.filter((h) => h.fret > 0 && h.fin), ring = [...opens, ...held.filter((h) => h.fret === 0).map((h) => h.str)];
      let cands = hands(list, down, s.pos, ring, st.last).map((a) => ({ ...a, lift: [] }));
      if (down.length && !(cands[0]?.cost < 8)) { // the held notes are in the way: rather lift one, or all, than cross fingers
        for (const lift of [...(down.length > 1 ? down.map((h) => [h]) : []), down]) cands.push(...hands(list, down.filter((h) => !lift.includes(h)), s.pos, ring, st.last).map((a) => ({ ...a, cost: a.cost + 2 * lift.length, lift })));
      }
      // no hand shape fits (more than four fingers, or a finger on two frets): a guess, flagged by assignTab
      if (!cands.length && ring.length > opens.length) cands = hands(list, [], s.pos, opens, st.last).map((a) => ({ ...a, cost: a.cost + 3, lift: down })); // damp a ringing open string under a barre
      if (!cands.length) cands = [{ cost: 20, lift: down, stuck: true, fins: list.map((n) => (n.finger > 0 ? n.finger : Math.min(4, Math.max(1, n.fret - s.pos + 1)))) }];
      for (const a of cands) next.push({ cost: st.cost + a.cost, prev: st, fins: a.fins, list, stuck: !!a.stuck, hold: a.lift.length ? held.filter((h) => !a.lift.includes(h)) : held });
    }
    next.sort((a, b) => a.cost - b.cost);
    const keys = new Set(), keep = [];
    for (const n of next) {
      const fin = new Map(n.list.map((x, i) => [x.str, n.fins[i]]));
      n.held = [...n.hold, ...s.notes.filter((x) => x.str).map((x) => ({ str: x.str, fret: x.fret, fin: x.fret > 0 ? fin.get(x.str) : 0, end: t + x.dur }))];
      const k = n.held.map((h) => h.str + ':' + h.fret + ':' + h.fin).sort().join();
      if (keys.has(k)) continue;
      keys.add(k);
      n.last = new Map(n.held.filter((h) => h.fret > 0).map((h) => [h.str + ':' + h.fret, h.fin]));
      keep.push(n);
      if (keep.length >= 8) break;
    }
    beam = keep;
  }
  let st = beam[0];
  for (let i = slices.length - 1; i >= 0 && st?.prev; i--, st = st.prev) {
    const { s } = slices[i], fin = new Map(st.list.map((x, k) => [x.str, st.fins[k]]));
    for (const n of s.notes) n.fin = n.fret > 0 ? fin.get(n.str) || 0 : undefined;
    s.hold = st.hold.map((h) => ({ str: h.str, fret: h.fret, fin: h.fin }));
    s.stuck = st.stuck;
  }
}

/* ---------- repeats: the order the measures are played in ---------- */

// |: starts a repeat, :| ends one, :|: does both, |:| repeats one measure. A :| without |: goes back to the
// first full measure, or to just after the previous repeat. Each repeat plays twice; the second time skips
// the 1st ending. Repeats nest: an inner one plays twice on each pass of the outer one. Every :| jumps once per
// pass of the repeat around it, and the result is capped, so bad input can't loop: at most PLAYS times the measures,
// which lets repeats nest four deep (a measure inside all four plays 2^4 times).
export const PLAYS = 16;
export function unroll(ms) {
  const out = [], open = []; // open: the repeats started and not yet ended, innermost last: {at, back}
  let base = { at: Math.max(0, ms.findIndex((m) => !m.pickup)), back: false }; // where a :| without |: goes back to
  for (let i = 0, steps = 0; i < ms.length && out.length < ms.length * PLAYS && steps < ms.length * PLAYS * 2; steps++) {
    const m = ms[i], bar = m.bar || '';
    if (/^\|:/.test(bar) && open.at(-1)?.at !== i) open.push({ at: i, back: false });
    const r = open.at(-1) || base;
    if (!r.back || m.end !== 1) out.push(m);
    if (/:\|:?$/.test(bar)) {
      if (!r.back && r.at <= i) { r.back = true; i = r.at; continue; }
      if (open.length) open.pop();
      if (!open.length) base = { at: i + 1, back: false };
      if (bar.endsWith(':|:')) open.push({ at: i + 1, back: false });
    }
    i++;
  }
  return out;
}

/* ---------- practice sections ---------- */

export function sections(measures, size = 0) {
  if (!measures.length) return [];
  const body = measures.filter((m) => !m.pickup);
  const avg = body.reduce((a, m) => a + m.slices.length, 0) / Math.max(1, body.length);
  const want = size || (avg > 7 ? 2 : 4);
  const out = [];
  let cur = [];
  const push = () => { if (cur.length) out.push(cur); cur = []; };
  measures.forEach((m, i) => {
    if (cur.some((x) => !x.pickup) && /^\|:/.test(m.bar)) push(); // a pickup stays with the repeat it leads into
    cur.push(m);
    const real = cur.filter((x) => !x.pickup).length;
    const hard = END.test(m.bar);
    if (real >= want || (hard && i < measures.length - 1)) push();
  });
  push();
  for (let i = out.length - 1; i > 0; i--) { // a lone measure joins the section before, unless a repeat or double bar lies between
    const real = out[i - 1].filter((m) => !m.pickup).length;
    const solo = out[i].length === 1 && !out[i][0].pickup && want > 1 && real <= want && !END.test(out[i - 1].at(-1).bar) && !/^\|:/.test(out[i][0].bar);
    if (solo) { out[i - 1].push(...out[i]); out.splice(i, 1); }
  }
  return out.map((ms, i) => describe(ms, i));
}
const END = /(:\|:?|\|\||\|\])$/;

export const spanName = (ms) => {
  const a = ms[0].no, b = ms.at(-1).no;
  return a === b ? (ms[0].pickup || a === 0 ? 'Pickup' : `Measure ${a}`) : a === 0 ? `Pickup to ${b}` : `Measures ${a}–${b}`;
};

function describe(ms, i) {
  const sl = ms.flatMap((m) => m.slices);
  let shifts = 0, far = 0, stretch = 0, barre = 0, top = 0, hops = [];
  let pos = sl.find((s) => s.notes.some((n) => n.fret))?.pos || 1;
  for (const s of sl) {
    const fr = s.notes.filter((n) => n.fret > 0);
    if (!fr.length) continue;
    const d = Math.abs(s.pos - pos);
    if (d > 1) { shifts++; if (d > far) { far = d; hops = [pos, s.pos]; } }
    pos = s.pos;
    top = Math.max(top, ...fr.map((n) => n.fret));
    stretch = Math.max(stretch, Math.max(...fr.map((n) => n.fret)) - Math.min(...fr.map((n) => n.fret)));
    const ones = new Set(fr.filter((n) => n.fin === 1).map((n) => n.str));
    if (ones.size > 1) barre = Math.max(barre, Math.min(...fr.map((n) => n.fret)));
  }
  const beats = ms.reduce((a, m) => a + m.len / m.met.beat, 0);
  const dense = sl.length / Math.max(1, beats);
  const multi = ms.some((m) => m.voices.filter((v) => v.events.some((e) => !e.rest)).length > 1);
  const why = [];
  if (far > 2) why.push(`shift from position ${hops[0]} to ${hops[1]}`);
  if (barre) why.push(`barre at fret ${barre}`);
  if (stretch > 3) why.push(`stretch of ${stretch + 1} frets`);
  if (dense >= 3.5) why.push('fast notes');
  if (!why.length && multi) why.push('two voices to balance');
  if (!why.length) why.push(top > 4 ? `reaches fret ${top}` : 'stays in one position');
  const hard = shifts * 0.8 + far * 0.35 + (barre ? 2.2 : 0) + Math.max(0, stretch - 2) * 1.2 + dense * 0.5 + (multi ? 0.8 : 0) + top * 0.06;
  return { i, ms, id: ms[0].id, name: spanName(ms), why, hard, multi };
}

/* ---------- text for Claude ---------- */

export function asText(ms) {
  return ms.map((m) => {
    const tab = m.slices.map((s) => s.notes.filter((n) => n.str).map((n) => `s${n.str}f${n.fret}`).join('+')).join(' ');
    return `m${m.no} (${m.time}, key ${KEY_SPEC(m.key)} major signature): ${m.voices.map((v, i) => `voice${i + 1} ${v.events.map(formatToken).join(' ')}`).join(' | ')}\n   tab in use: ${tab}`;
  }).join('\n');
}
