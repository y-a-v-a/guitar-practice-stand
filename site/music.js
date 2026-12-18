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
export function meter(t) {
  const m = /^(\d+)\/(\d+)$/.exec(t || '');
  const n = m ? +m[1] : 4, d = m ? +m[2] : 4;
  const compound = d >= 8 && n % 3 === 0 && n > 3;
  return { n, d, len: (n * Q * 4) / d, beat: compound ? (3 * Q * 4) / d : (Q * 4) / d, compound };
}

/* ---------- a whole piece, resolved ---------- */

export const FRETS = 19;
export const capoOf = (p) => (Number.isInteger(p?.capo) && p.capo > 0 && p.capo < 10 ? p.capo : 0);

// lines: [{key, time, measures:[{v:[..], key?, time?, bar?, end?, pos?}]}]
export function resolve(lines, tuning = 'std', capo = 0) {
  const out = [];
  let key = 0, time = '4/4', at = 0, number = 1, carry = {};
  const open = TUNINGS[tuning] || TUNINGS.std;
  const low = open.midi[5], high = open.midi[0] + FRETS - capo;
  lines.forEach((line, li) => {
    if (!line || !line.measures) return;
    if (Number.isFinite(line.key)) key = line.key;
    if (line.time) time = line.time;
    line.measures.forEach((src, mi) => {
      const keyWas = key, timeWas = time;
      if (Number.isFinite(src.key)) key = src.key;
      if (src.time) time = src.time;
      const met = meter(time);
      const issues = [], voices = [];
      (src.v || []).forEach((text, vi) => {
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

      // accidentals: printed one, else earlier in this measure, else tied over, else the key
      const seen = {}, all = voices.flatMap((v) => v.events).sort((a, b) => a.t - b.t || a.vi - b.vi), next = {};
      for (const ev of all) {
        for (const g of ev.graces) for (const n of g.notes) alter(n, seen, key, {});
        for (const n of ev.notes) {
          alter(n, seen, key, ev.t === 0 ? carry : {});
          if (n.midi < low) issues.push('a note below the lowest string');
          if (n.midi > high) issues.push('a note above the fretboard');
          if (ev.tie && ev.t + ev.ticks >= Math.max(...voices.map((v) => v.total)) - 1) next[n.step + n.oct] = n.alter;
        }
      }
      carry = next;

      const longest = Math.max(0, ...voices.map((v) => v.total));
      const first = out.length === 0;
      const pickup = first && longest > 0 && longest < met.len - 1;
      const len = pickup ? longest : Math.max(longest, met.len);
      const beats = (x) => +(x / met.beat).toFixed(2);
      const splits = /^(:\||\|\||\|:|:\|:)$/.test(src.bar || '') || /(:\||\|\||:\|:)$/.test(out.at(-1)?.bar || '');
      for (const v of voices) {
        if (pickup || splits) continue;
        if (Math.abs(v.total - met.len) > 2) issues.push(`voice ${v.vi + 1} adds up to ${beats(v.total)} beats instead of ${beats(met.len)}`);
      }
      if (!voices.length) issues.push('nothing read here');
      const realLen = splits && longest ? longest : len;

      out.push({
        id: li + '.' + mi, li, mi, at, len: realLen, key, time, met, pickup,
        no: pickup ? 0 : number, showKey: first || key !== keyWas, showTime: first || time !== timeWas,
        bar: src.bar || '', end: src.end || 0, pos: src.pos || '', unsure: !!src.unsure, issues: [...new Set(issues)], voices, slices: slice(voices, realLen),
      });
      if (!pickup) number++;
      at += realLen;
    });
  });
  return out;
}

function alter(n, seen, key, tied) {
  const k = n.step + n.oct;
  if (n.acc) n.alter = seen[k] = ALTER[n.acc];
  else if (k in seen) n.alter = seen[k];
  else if (k in tied) n.alter = tied[k];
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

/* ---------- fingering: beam search over string choices and hand position ---------- */

export function assignTab(measures, tuning = 'std', capo = 0) {
  const open = (TUNINGS[tuning] || TUNINGS.std).midi, top = FRETS - capo;
  const slices = [];
  for (const m of measures) for (const s of m.slices) slices.push({ s, t: m.at + s.t });
  let beam = [{ cost: 0, pos: 1, held: [], prev: null, combo: null, last: null }];
  let tied = new Map();

  for (const { s, t } of slices) {
    const uniq = new Map();
    for (const n of s.notes) {
      const u = uniq.get(n.midi) || { midi: n.midi, dur: 0, string: 0, finger: null, vi: n.vi };
      u.dur = Math.max(u.dur, n.dur);
      u.string ||= n.string;
      u.finger ??= n.finger;
      uniq.set(n.midi, u);
    }
    const notes = [...uniq.values()].sort((a, b) => b.midi - a.midi);
    const cands = combos(notes, open, top);
    const next = [];
    for (const st of beam) {
      const held = st.held.filter((h) => h.end > t + 2);
      for (const c of cands) for (const p of positions(c, st.pos)) {
        let cost = st.cost + c.cost + p.cost;
        const d = Math.abs(p.pos - st.pos);
        if (d) cost += 1 + 0.55 * d;
        if (c.fretted) cost += 0.1 * (p.pos - 1);
        for (const h of held) {
          const same = c.notes.find((n) => n.string === h.string);
          const left = Math.min(4, (h.end - t) / Q);
          if (same && !(tied.has(h.midi) && same.midi === h.midi)) cost += 1.2 + 1.3 * left;
          else if (h.fret && c.fretted && (h.fret < p.pos || h.fret > p.pos + 4)) cost += 1 + 0.8 * left;
        }
        if (st.last && c.notes.length === 1 && st.last.length === 1) cost += 0.12 * Math.abs(c.notes[0].string - st.last[0].string);
        if (st.last) for (const n of c.notes) if (st.last.some((l) => l.string === n.string && Math.abs(l.midi - n.midi) > 3)) cost += 1.5; // leaps should ring across strings
        for (const n of c.notes) if (tied.has(n.midi)) { const h = st.held.find((x) => x.midi === n.midi); if (h && h.string !== n.string) cost += 30; }
        next.push({ cost, pos: p.pos, prev: st, combo: c, last: c.notes, h: held });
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
  for (const m of measures) for (const v of m.voices) for (const ev of v.events) for (const g of ev.graces) for (const n of g.notes) graceTab(n, ev.notes[0], open, top);
  return measures;
}

function graceTab(n, main, open, top) {
  const on = main?.str && n.midi - open[main.str - 1] >= 0 ? main.str : open.findIndex((o) => n.midi - o >= 0 && n.midi - o <= top) + 1;
  n.str = on; n.fret = on ? n.midi - open[on - 1] : null;
}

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
      list.push({ midi: n.midi, dur: n.dur, string: i + 1, fret: f, finger: n.finger, cost: c });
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
    if (!any) go(i + 1, used, acc, cost + 25);
  };
  go(0, [], [], 0);
  out.sort((a, b) => a.cost - b.cost);
  return out.slice(0, 28);
}

function positions(c, from) {
  if (!c.fretted) return [{ pos: from, cost: 0 }];
  const out = [];
  for (let p = Math.max(1, c.hi - 4); p <= Math.max(1, c.lo); p++) {
    let cost = c.hi - p > 3 ? 1.6 : 0;
    for (const n of c.notes) if (n.fret && n.finger > 0) cost += 2.2 * Math.abs(n.fret - p + 1 - n.finger);
    out.push({ pos: p, cost });
  }
  return out.length ? out : [{ pos: c.lo, cost: 4 }];
}

function fingers(slices) {
  let held = [];
  for (const { s, t } of slices) {
    held = held.filter((h) => h.end > t + 2 && !s.notes.some((n) => n.str === h.str));
    const list = [...new Map(s.notes.filter((n) => n.fret > 0).map((n) => [n.str, n])).values()].sort((a, b) => a.fret - b.fret || b.str - a.str);
    const used = new Map(held.filter((h) => h.fret).map((h) => [h.finger, h.fret]));
    for (const n of list) if (n.finger > 0) used.set(n.finger, n.fret);
    const low = list[0]?.fret, barre = list.length > 3 && list.filter((n) => n.fret === low).length > 1;
    for (const n of list) {
      if (n.finger > 0) { n.fin = n.finger; continue; }
      if (barre && n.fret === low) { n.fin = 1; used.set(1, low); continue; }
      let f = Math.min(4, Math.max(1, n.fret - s.pos + 1));
      const want = f;
      while (f <= 4 && used.has(f)) f++;
      if (f > 4) { f = want; while (f > 1 && used.has(f) && used.get(f) !== n.fret) f--; }
      n.fin = f;
      used.set(f, n.fret);
    }
    for (const n of s.notes) if (n.fret > 0 && !n.fin) n.fin = list.find((x) => x.str === n.str)?.fin || 0;
    s.hold = held.map((h) => ({ str: h.str, fret: h.fret, fin: h.finger }));
    held.push(...s.notes.filter((n) => n.str).map((n) => ({ str: n.str, fret: n.fret, finger: n.fin || 0, end: t + n.dur })));
  }
}

/* ---------- repeats: the order the measures are played in ---------- */

// |: starts a repeat, :| ends one, :|: does both, |:| repeats one measure. A :| without |: goes back to the
// first full measure, or to just after the previous repeat. Each repeat plays twice; the second time skips
// the 1st ending. Every :| jumps once at most, so bad input can't loop.
export function unroll(ms) {
  const out = [], done = new Set();
  let from = Math.max(0, ms.findIndex((m) => !m.pickup)), again = -1;
  for (let i = 0; i < ms.length && out.length <= ms.length * 2;) {
    const m = ms[i], bar = m.bar || '';
    if (/^\|:/.test(bar) && i > again) from = i;
    if (i > again || m.end !== 1) out.push(m);
    if (/:\|:?$/.test(bar) && !done.has(i)) { done.add(i); again = i; i = from; continue; }
    if (done.has(i) && i === again) from = i + 1;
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
    const hard = /(:\||\|\||\|\]|:\|:)$/.test(m.bar);
    if (real >= want || (hard && i < measures.length - 1)) push();
  });
  push();
  for (let i = out.length - 1; i > 0; i--) {
    const solo = out[i].length === 1 && want > 1 && out[i - 1].length <= want && !/(:\||\|\|)$/.test(out[i - 1].at(-1).bar);
    if (solo) { out[i - 1].push(...out[i]); out.splice(i, 1); }
  }
  return out.map((ms, i) => describe(ms, i));
}

export const spanName = (ms) => {
  const a = ms[0].no, b = ms.at(-1).no;
  return a === b ? `Measure ${a}` : a === 0 ? `Pickup to ${b}` : `Measures ${a}–${b}`;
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
