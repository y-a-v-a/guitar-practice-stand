// Plucked-string synth (Karplus-Strong) and a loop scheduler on the audio clock.
import { rests } from './music.js';

let ctx, bus, clickBus;
const cache = new Map();

export function wake() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {} // iPhone: ignore the ring switch
    const eq = (type, f, g, q) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.gain.value = g; b.Q.value = q; return b; };
    bus = ctx.createGain();
    const chain = [bus, eq('peaking', 105, 5, 1.6), eq('peaking', 215, 4, 1.8), eq('peaking', 430, 2, 1.5), eq('highshelf', 4200, -7, 0.7), ctx.createDynamicsCompressor(), ctx.destination];
    chain.reduce((a, b) => (a.connect(b), b));
    bus.gain.value = 0.75;
    clickBus = ctx.createGain();
    clickBus.gain.value = 0.35;
    clickBus.connect(ctx.destination);
  }
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  return ctx;
}

// The time on the audio clock of what comes out of the speaker now; everything shown while playing goes by this. currentTime
// is ahead of it by the output latency (Bluetooth: a fifth of a second and more) and moves in steps of a whole buffer.
// Browsers tell the delay in two ways and not every one tells it in both: outputLatency (not in Safari before 18.4), and
// getOutputTimestamp, a moment on both clocks; the longer delay is taken, since the other one leaves something out. A timestamp
// that can't be right (left over from before a pause, or counted from another start) is not used.
export function heard() {
  const now = ctx.currentTime, late = now - (ctx.outputLatency || ctx.baseLatency || 0);
  let s = null;
  try { s = ctx.getOutputTimestamp?.(); } catch {}
  if (!(s?.contextTime > 0 && s.performanceTime > 0)) return late;
  const t = s.contextTime + (performance.now() - s.performanceTime) / 1000;
  return t <= now + 0.02 && t > now - 1 ? Math.min(t, late) : late;
}

function string(midi) {
  if (cache.has(midi)) return cache.get(midi);
  const sr = ctx.sampleRate, f = 440 * 2 ** ((midi - 69) / 12);
  const secs = midi < 52 ? 4 : midi < 64 ? 3.2 : 2.4, n = Math.floor(sr * secs);
  const buf = ctx.createBuffer(1, n, sr), y = buf.getChannelData(0);
  const S = midi > 70 ? 0.28 : 0.42, per = sr / f - S, I = Math.floor(per), fr = per - I, ap = (1 - fr) / (1 + fr);
  const rho = 10 ** (-3 / (f * (midi < 52 ? 5.5 : midi < 64 ? 4.2 : 3)));
  let seed = midi * 7919 + 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  // soft, flesh-and-nail excitation plucked near the soundhole
  const ex = new Float32Array(I + 1);
  let a = 0, b = 0;
  for (let i = 0; i <= I; i++) { a += 0.45 * (rnd() - a); b += 0.6 * (a - b); ex[i] = b; }
  const tap = Math.max(1, Math.round(I * 0.22));
  const line = new Float32Array(I);
  let mean = 0;
  for (let i = 0; i < I; i++) { line[i] = ex[i] - 0.8 * ex[(i + I - tap) % I]; mean += line[i] / I; }
  for (let i = 0; i < I; i++) line[i] -= mean;
  let p = 0, prev = 0, xp = 0, yp = 0, peak = 0;
  for (let i = 0; i < n; i++) {
    const cur = line[p];
    const x = rho * ((1 - S) * cur + S * prev);
    prev = cur;
    const o = ap * x + xp - ap * yp;
    xp = x; yp = o;
    line[p] = o;
    p = p + 1 === I ? 0 : p + 1;
    y[i] = cur;
    if (Math.abs(cur) > peak) peak = Math.abs(cur);
  }
  const fade = Math.floor(sr * 0.002), tail = Math.floor(sr * 0.3);
  for (let i = 0; i < n; i++) y[i] = (y[i] / (peak || 1)) * Math.min(1, i / fade) * Math.min(1, (n - i) / tail);
  cache.set(midi, buf);
  return buf;
}

export function pluck(midi, at, secs = 1.5, level = 0.5, fall = 0.09) {
  if (!wake()) return;
  const t = Math.max(ctx.currentTime, at ?? 0), s = ctx.createBufferSource(), g = ctx.createGain();
  s.buffer = string(midi);
  g.gain.value = level;
  g.gain.setTargetAtTime(0, t + secs, fall);
  s.connect(g).connect(bus);
  s.start(t);
  s.stop(t + secs + 0.8);
  return s;
}

// Tuning by ear: one open string, plucked again every `every` seconds until stopped. Only one sounds at a time.
let tone = null;
export function tuneNote(midi, every = 3) {
  stopTune();
  if (!wake()) return false;
  const t = (tone = { midi, src: null, timer: 0 });
  const again = () => { const was = t.src; t.src = pluck(midi, null, every + 0.6, 0.6, 0.4); try { was?.stop(ctx.currentTime + 0.03); } catch {} };
  t.timer = setInterval(again, every * 1000);
  again();
  return true;
}
export function stopTune() {
  if (!tone) return;
  clearInterval(tone.timer);
  try { tone.src?.stop(ctx.currentTime + 0.05); } catch {}
  tone = null;
}
export const tuneMidi = () => tone?.midi ?? null; // the string sounding now, or null

function click(at, accent) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = accent ? 1760 : 1175;
  g.gain.setValueAtTime(accent ? 0.9 : 0.5, at);
  g.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
  o.connect(g).connect(clickBus);
  o.start(at);
  o.stop(at + 0.06);
  return { o, g, end: at + 0.06 };
}

export class Player {
  #timer = 0; #raf = 0; #queue = []; #live = new Set(); #clicks = new Set();
  playing = false;
  bpm = 60;

  // o: {ms (measures in playing order, see unroll), bpm, shift (capo), loop, count, countEvery, click, voices(vi)->bool, onSlice(m, s, k), onRest(m, t), onPass, onEnd, onCount}
  // onSlice's k counts the slices in playing order; onRest: a printed rest at tick t of m where no voice has a note.
  // bpm counts beats of the piece's first meter (m.tempoBeat from resolve, whatever part is played). After a change of
  // meter the written note values keep their speed (ticks per second stay the same, so 2/4 -> 6/8 keeps the eighth),
  // and the click follows each measure's own beats; the count-in counts the first played measure's beats.
  start(o) {
    this.stop();
    if (!wake()) return false;
    this.o = o;
    this.bpm = o.bpm;
    this.beat = o.ms[0].tempoBeat || o.ms[0].met.beat;
    const ev = [], plan = tiePlan(o.ms);
    let at = 0, nth = 0; // measures follow each other, so a repeated one comes again later
    o.ms.forEach((m, k) => {
      for (const s of m.slices) ev.push({ t: at + s.t, s, m, k: nth++, plan: plan[k] });
      for (const t of rests(m)) ev.push({ t: at + t, m, rest: t });
      for (let b = 0; b < m.len - 1; b += m.met.beat) ev.push({ t: at + b, click: true, accent: b === 0 && !m.pickup });
      at += m.len;
    });
    ev.sort((a, b) => a.t - b.t);
    this.len = at;
    this.ev = ev;
    const met = o.ms[0].met, n = Math.max(2, Math.round(met.len / met.beat));
    this.pre = Array.from({ length: n }, (_, i) => ({ t: i * met.beat, click: true, accent: i === 0, force: true, count: i + 1 }));
    this.preLen = n * met.beat;
    this.pass = 0;
    this.list = o.count ? 'pre' : 'ev';
    this.i = 0;
    this.zero = ctx.currentTime + 0.12; // when tick 0 of the current list sounds
    this.playing = true;
    this.#timer = setInterval(() => this.#fill(), 30);
    this.#fill();
    const draw = () => {
      if (!this.playing) return;
      const q = this.#queue, now = heard();
      while (q.length && q[0].at <= now) {
        const x = q.shift();
        if (!(x.move && q[0]?.move && q[0].at <= now)) x.fn(); // after a hiccup the cursor goes straight to where the music is
      }
      this.#raf = requestAnimationFrame(draw);
    };
    this.#raf = requestAnimationFrame(draw);
    return true;
  }

  setTempo(bpm) {
    if (this.playing) { // keep the musical position at now, or at the last event already scheduled if that is later; change the rate from there
      const anchor = Math.max(ctx.currentTime, this.cursor ?? this.zero), tick = (anchor - this.zero) * this.#rate();
      this.bpm = bpm;
      this.zero = anchor - tick / this.#rate();
    }
    this.bpm = bpm;
  }

  #rate() { return (this.bpm * this.beat) / 60; }

  #fill() {
    const o = this.o;
    while (this.playing) {
      const list = this.list === 'pre' ? this.pre : this.ev, len = this.list === 'pre' ? this.preLen : this.len;
      if (this.i >= list.length) {
        const end = this.zero + len / this.#rate();
        if (end > ctx.currentTime + 0.25) return;
        if (this.list === 'ev') {
          const n = ++this.pass;
          if (!o.loop) { this.#queue.push({ at: end, fn: () => { this.stop(); o.onPass?.(n); o.onEnd?.(); } }); this.i = Infinity; clearInterval(this.#timer); return; }
          this.#queue.push({ at: end, fn: () => o.onPass?.(n) });
        }
        this.list = this.list === 'ev' && o.countEvery ? 'pre' : 'ev';
        this.zero = end;
        this.cursor = end;
        this.i = 0;
        continue;
      }
      const e = list[this.i], now = ctx.currentTime;
      let at = this.zero + e.t / this.#rate();
      if (at > now + 0.25) return;
      // The page was held up for longer than the look-ahead: the rest of the music moves up, sound and cursor alike.
      // Otherwise everything overdue would sound at once, now.
      if (at < now) { this.zero += now + 0.03 - at; at = now + 0.03; }
      this.cursor = at;
      this.i++;
      if (e.click) {
        if (e.force || o.click()) this.#tick(click(at, e.accent));
        if (e.count) this.#queue.push({ at, fn: () => o.onCount?.(e.count) });
        continue;
      }
      if (e.rest != null) { this.#queue.push({ at, move: true, fn: () => o.onRest?.(e.m, e.rest) }); continue; }
      this.#sound(e.s, at, e.plan);
      this.#queue.push({ at, move: true, fn: () => o.onSlice?.(e.m, e.s, e.k) });
    }
  }

  #sound(s, at, plan) {
    for (const x of strikes(s, { voices: this.o.voices, shift: this.o.shift, rate: this.#rate(), plan })) this.#keep(pluck(x.midi, at + x.dt, x.secs, x.level, x.fall));
  }

  #keep(src) { if (src) { this.#live.add(src); src.onended = () => this.#live.delete(src); } }
  #tick(c) { for (const x of this.#clicks) if (x.end < ctx.currentTime) this.#clicks.delete(x); this.#clicks.add(c); }

  stop() {
    this.playing = false;
    clearInterval(this.#timer);
    cancelAnimationFrame(this.#raf);
    this.#queue = [];
    this.cursor = null;
    for (const s of this.#live) try { s.stop(ctx.currentTime + 0.05); } catch {}
    this.#live.clear();
    for (const c of this.#clicks) { try { c.o.stop(ctx.currentTime); } catch {} try { c.g.disconnect(); } catch {} } // clicks already queued ahead
    this.#clicks.clear();
  }
}

// What one slice sounds like: [{midi, dt (s), secs, level, fall}]. shift = capo; rate = ticks per second;
// plan = this measure's entry from tiePlan (else the ties as written, from joinTies).
// One pitch struck by several voices at once (a shared notehead) is one string: plucked once, ringing as long as the
// longest of them, as loud as the loudest. A muted voice's note doesn't count.
export function strikes(s, { voices, shift = 0, rate, plan }) {
  const out = [], by = new Map();
  for (const ev of s.evs) {
    if (voices && !voices(ev.vi)) continue;
    ev.graces.forEach((g, i) => g.notes.forEach((n) => out.push({ midi: n.midi + shift, dt: -0.07 * (ev.graces.length - i), secs: 0.1, level: 0.35, fall: 0.09 })));
    for (const n of ev.notes) {
      const ticks = plan?.has(n) ? plan.get(n) : n.heldOver ? 0 : n.ring || n.dur;
      if (!ticks) continue;
      const ring = ticks / rate, x = { midi: n.midi + shift, dt: 0, secs: n.cut ? ring : Math.max(0.25, ring), level: (ev.vi ? 0.5 : 0.62) * (n.slurred ? 0.4 : 1), fall: n.cut ? 0.012 : 0.09 };
      const y = by.get(n.midi);
      if (!y) { by.set(n.midi, x); out.push(x); continue; }
      if (x.secs > y.secs) Object.assign(y, { secs: x.secs, fall: x.fall });
      y.level = Math.max(y.level, x.level);
    }
  }
  return out;
}

// Ties: the second note is held, not struck again; the first one rings through both. tieFrom: the measure the tie comes from.
export function joinTies(measures) {
  const open = new Map();
  for (const m of measures) for (const s of m.slices) for (const ev of s.evs) for (const n of ev.notes) {
    n.ring = n.dur; n.heldOver = false; n.tieFrom = null;
    const k = ev.vi + ':' + n.midi, head = open.get(k), t = m.at + ev.t;
    if (head && Math.abs(head.end - t) < 3) { n.heldOver = true; n.tieFrom = head.id; head.n.ring += n.dur; if (ev.tie) Object.assign(head, { end: t + ev.ticks, id: m.id }); else open.delete(k); }
    else if (ev.tie) open.set(k, { n, end: t + ev.ticks, id: m.id });
  }
  return measures;
}

// Held over from a tie that starts inside ms? Stepping through a section that starts on the second half of a tie strikes it.
export const held = (n, ms) => !!n.heldOver && ms.some((m) => m.id === n.tieFrom);

// The ties in the order the measures are played (a section, or the whole piece unrolled): for each played measure a Map
// note -> ticks it rings, 0 when it is held over and not struck. A section that starts on the second half of a tie
// strikes it; a tie into a 1st ending holds into the 2nd ending too, and one back to the repeat start holds there.
export function tiePlan(order) {
  const open = new Map(), out = [];
  let at = 0;
  for (const m of order) {
    const plan = new Map();
    for (const s of m.slices) for (const ev of s.evs) for (const n of ev.notes) {
      const k = ev.vi + ':' + n.midi, head = open.get(k), t = at + ev.t;
      if (head && Math.abs(head.end - t) < 3) { plan.set(n, 0); head.x.ring += n.dur; if (ev.tie) head.end = t + ev.ticks; else open.delete(k); continue; }
      const x = { n, ring: n.dur };
      plan.set(n, x);
      if (ev.tie) open.set(k, { x, end: t + ev.ticks }); else open.delete(k);
    }
    out.push(plan);
    at += m.len;
  }
  for (const plan of out) for (const [n, x] of plan) if (x) plan.set(n, n.cut ? Math.min(x.ring, n.ring) : x.ring); // a slur stops it early
  return out;
}

// Slurs (^): the next note in that voice is sounded by the left hand, so it is softer and stops the one before. Run after joinTies.
export function markSlurs(measures) {
  const last = new Map(); // vi -> {ev, src: [{n, t}]}, src being the notes actually struck
  for (const m of measures) for (const v of m.voices) for (const ev of v.events) {
    if (ev.rest) { last.delete(v.vi); continue; }
    const t = m.at + ev.t, prev = last.get(v.vi);
    const src = ev.notes.map((n) => (n.heldOver && prev?.src.find((p) => p.n.midi === n.midi)) || { n, t });
    for (const n of ev.notes) { n.slurred = false; n.cut = false; }
    if (prev?.ev.slur) {
      for (const p of prev.src) { p.n.ring = Math.min(p.n.ring ?? p.n.dur, t - p.t); p.n.cut = true; }
      for (const n of ev.notes) if (!n.heldOver) n.slurred = true;
    }
    last.set(v.vi, { ev, src });
  }
  return measures;
}
