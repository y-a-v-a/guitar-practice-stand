// Fake Claude host for local work: storage in memory, canned readings. Set window.failAt = n to make the nth line hit a rate limit.
(() => {
  const docs = new Map(), subs = [], wait = (ms) => new Promise((r) => setTimeout(r, ms)), copy = (x) => JSON.parse(JSON.stringify(x));
  const snap = () => ({ docs: [...docs].map(([id, d]) => ({ id, exists: true, data: () => d })), metadata: { fromCache: false } });
  const fire = () => subs.forEach((f) => f(snap()));
  const collection = () => ({
    onSnapshot(f) { subs.push(f); setTimeout(() => f(snap()), 60); return () => {}; },
    doc: (id) => ({ set: async (d) => { docs.set(id, copy(d)); fire(); }, delete: async () => { docs.delete(id); fire(); } }),
  });
  const LINES = [
    { key: 1, time: '3/4', title: 'Test minuet', composer: 'Someone', tempo: 100, measures: [{ v: ['D6:4 G5:8 A5:8 B5:8 C6:8', 'G4:2.'] }, { v: ['D6:4 G5:4 G5:4', 'B4:2.'] }, { v: ['E6:4 C6:8 D6:8 E6:8 F6:8', 'C5:2 A4:4'] }, { v: ['G6:4 G5:4 G5:4', 'B4:2 r:4'] }] },
    // measure 3 is deliberately a beat short in the bass
    { key: 1, time: null, measures: [{ v: ['C6:4 D6:8 C6:8 B5:8 A5:8', 'A4:2.'] }, { v: ['B5:4 C6:8 B5:8 A5:8 G5:8', 'G4:2.'], unsure: true }, { v: ['F5:4 G5:8 A5:8 B5:8 G5:8', 'D5:4 B4:4'] }, { v: ['~B5:16 A5:2.', 'D4:4 D5:4 C#5:4'], bar: '||' }] },
  ];
  let n = 0;
  window.docs = docs;
  window.calls = [];
  const sample = async (prompt, o) => { window.calls.push({ prompt }); o?.onText?.({ text: 'Shift' }); await wait(80); return { text: 'Shift on the open B in measure 2.' }; };
  sample.json = async (prompt, o) => {
    const i = n++;
    window.calls.push({ prompt, images: o.images.length });
    await wait(150);
    if (window.failAt === i) throw { code: 'rate_limited' };
    return copy(LINES[Math.min(i, 1)]);
  };
  sample.limits = async () => ({ maxPromptBytes: 262144, images: { maxCount: 5, maxInputBytes: 2e7, mediaTypes: ['image/jpeg'] } });
  const caps = { sample, db: { collection }, user: { id: async () => 'u1' } };
  window.claude = { use: async (name) => caps[name] ?? null };
})();
