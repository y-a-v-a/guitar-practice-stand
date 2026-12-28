// A fake Web Audio context and animation-frame clock for driving site/audio.js in node.
// Time only moves when the test calls clock.advance(seconds): the audio clock, setInterval (via node:test mock timers)
// and requestAnimationFrame all step together in 1/60 s frames.
import { mock } from 'node:test';

export function installFakeAudio() {
  const clock = { now: 0, frames: [], plucks: [], clicks: [], stops: [], buffers: new Map(), latency: 0, stamp: null };
  class Param {
    constructor(v = 0) { this.value = v; this.events = []; }
    setTargetAtTime(v, t, c) { this.events.push(['target', v, t, c]); }
    setValueAtTime(v, t) { this.events.push(['set', v, t]); }
    exponentialRampToValueAtTime(v, t) { this.events.push(['exp', v, t]); }
  }
  class Node {
    constructor(ctx) { this.ctx = ctx; this.out = []; }
    connect(n) { this.out.push(n); return n; }
    disconnect() {}
  }
  class Ctx {
    constructor() { this.sampleRate = 8000; this.state = 'running'; this.destination = new Node(this); clock.ctx = this; }
    get currentTime() { return clock.now; }
    get outputLatency() { return clock.latency; }
    getOutputTimestamp() { return clock.stamp ? clock.stamp(clock.now) : { contextTime: 0, performanceTime: 0 }; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    createBiquadFilter() { return Object.assign(new Node(this), { type: '', frequency: new Param(), gain: new Param(), Q: new Param() }); }
    createGain() { return Object.assign(new Node(this), { gain: new Param(1) }); }
    createDynamicsCompressor() { return Object.assign(new Node(this), Object.fromEntries(['threshold', 'knee', 'ratio', 'attack', 'release'].map((k) => [k, new Param()]))); }
    createBuffer(ch, n, sr) { const data = new Float32Array(n); const b = { numberOfChannels: ch, length: n, sampleRate: sr, getChannelData: () => data }; clock.lastBuffer = b; return b; }
    createBufferSource() {
      const s = new Node(this);
      s.start = (t) => { s.at = t; s.made = clock.now; s.midi = clock.buffers.get(s.buffer); s.level = s.out[0]?.gain?.value; clock.plucks.push(s); };
      s.stop = (t) => { s.stopAt = Math.min(s.stopAt ?? Infinity, t); clock.stops.push({ s, t, now: clock.now }); };
      return s;
    }
    createOscillator() {
      const o = new Node(this);
      o.frequency = new Param();
      o.start = (t) => { o.rec = { at: t, accent: o.frequency.value > 1500 }; clock.clicks.push(o.rec); };
      o.stop = (t) => { if (o.rec) o.rec.stopAt = Math.min(o.rec.stopAt ?? Infinity, t); };
      return o;
    }
  }
  globalThis.window ??= globalThis;
  globalThis.window.AudioContext = Ctx;
  let id = 0;
  globalThis.requestAnimationFrame = (fn) => { clock.frames.push({ id: ++id, fn }); return id; };
  globalThis.cancelAnimationFrame = (n) => { clock.frames = clock.frames.filter((f) => f.id !== n); };
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });

  clock.advance = (secs, step = 1 / 60) => {
    const end = clock.now + secs;
    while (clock.now < end - 1e-9) {
      const dt = Math.min(step, end - clock.now);
      clock.now += dt;
      mock.timers.tick(dt * 1000);
      const due = clock.frames;
      clock.frames = [];
      for (const f of due) f.fn(clock.now * 1000);
    }
  };
  // the page is held up: audio time goes by, no timer or frame runs
  clock.stall = (secs) => { clock.now += secs; };
  clock.reset = () => { clock.plucks = []; clock.clicks = []; clock.stops = []; };
  return clock;
}

// After the first wake(), learn which buffer belongs to which pitch, so a plucked source can be named by its midi number.
export function learnPitches(A, clock, lo = 30, hi = 100) {
  for (let m = lo; m <= hi; m++) {
    clock.lastBuffer = null;
    A.pluck(m, 0, 0.1);
    if (clock.lastBuffer) clock.buffers.set(clock.lastBuffer, m);
  }
  for (const s of clock.plucks) s.midi = clock.buffers.get(s.buffer);
  clock.reset();
}
