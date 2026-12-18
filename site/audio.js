// Plucked-string synth (Karplus-Strong) and a loop scheduler on the audio clock.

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

export function pluck(midi, at, secs = 1.5, level = 0.5) {
  if (!wake()) return;
  const t = Math.max(ctx.currentTime, at ?? 0), s = ctx.createBufferSource(), g = ctx.createGain();
  s.buffer = string(midi);
  g.gain.value = level;
  g.gain.setTargetAtTime(0, t + secs, 0.09);
  s.connect(g).connect(bus);
  s.start(t);
  s.stop(t + secs + 0.8);
  return s;
}

function click(at, accent) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = accent ? 1760 : 1175;
  g.gain.setValueAtTime(accent ? 0.9 : 0.5, at);
  g.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
  o.connect(g).connect(clickBus);
  o.start(at);
  o.stop(at + 0.06);
}

export class Player {
  #timer = 0; #raf = 0; #queue = []; #live = new Set();
  playing = false;
  bpm = 60;

  // o: {ms (measures), bpm, loop, count, countEvery, click, voices(vi)->bool, onSlice, onPass, onEnd, onCount}
  start(o) {
    this.stop();
    if (!wake()) return false;
    this.o = o;
    this.bpm = o.bpm;
    this.beat = o.ms[0].met.beat;
    const base = o.ms[0].at, ev = [];
    for (const m of o.ms) {
      for (const s of m.slices) ev.push({ t: m.at - base + s.t, s, m });
      for (let b = 0; b < m.len - 1; b += m.met.beat) ev.push({ t: m.at - base + b, click: true, accent: b === 0 && !m.pickup });
    }
    ev.sort((a, b) => a.t - b.t);
    this.len = o.ms.reduce((a, m) => a + m.len, 0);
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
      const now = ctx.currentTime - (ctx.outputLatency || 0);
      while (this.#queue.length && this.#queue[0].at <= now) this.#queue.shift().fn();
      this.#raf = requestAnimationFrame(draw);
    };
    this.#raf = requestAnimationFrame(draw);
    return true;
  }

  setTempo(bpm) {
    if (this.playing) { // keep the musical position, change the rate
      const now = this.cursor ?? this.zero, tick = (now - this.zero) * this.#rate();
      this.bpm = bpm;
      this.zero = now - tick / this.#rate();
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
      const e = list[this.i], at = this.zero + e.t / this.#rate();
      if (at > ctx.currentTime + 0.25) return;
      this.cursor = at;
      this.i++;
      if (e.click) {
        if (e.force || o.click()) click(at, e.accent);
        if (e.count) this.#queue.push({ at, fn: () => o.onCount?.(e.count) });
        continue;
      }
      this.#sound(e.s, at);
      this.#queue.push({ at, fn: () => o.onSlice?.(e.m, e.s) });
    }
  }

  #sound(s, at) {
    const done = new Set(), o = this.o;
    for (const ev of s.evs) {
      if (o.voices && !o.voices(ev.vi)) continue;
      ev.graces.forEach((g, i) => g.notes.forEach((n) => this.#keep(pluck(n.midi, at - 0.07 * (ev.graces.length - i), 0.1, 0.35))));
      for (const n of ev.notes) {
        if (done.has(n.midi) || n.heldOver) continue;
        done.add(n.midi);
        this.#keep(pluck(n.midi, at, Math.max(0.25, (n.ring || n.dur) / this.#rate()), ev.vi ? 0.5 : 0.62));
      }
    }
  }

  #keep(src) { if (src) { this.#live.add(src); src.onended = () => this.#live.delete(src); } }

  stop() {
    this.playing = false;
    clearInterval(this.#timer);
    cancelAnimationFrame(this.#raf);
    this.#queue = [];
    this.cursor = null;
    for (const s of this.#live) try { s.stop(ctx.currentTime + 0.05); } catch {}
    this.#live.clear();
  }
}

// Ties: the second note is held, not struck again; the first one rings through both.
export function joinTies(measures) {
  const open = new Map();
  for (const m of measures) for (const s of m.slices) for (const ev of s.evs) for (const n of ev.notes) {
    n.ring = n.dur; n.heldOver = false;
    const k = ev.vi + ':' + n.midi, head = open.get(k), t = m.at + ev.t;
    if (head && Math.abs(head.end - t) < 3) { n.heldOver = true; head.n.ring += n.dur; if (ev.tie) head.end = t + ev.ticks; else open.delete(k); }
    else if (ev.tie) open.set(k, { n, end: t + ev.ticks });
  }
  return measures;
}
