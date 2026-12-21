// Fake Claude host for local work: storage in memory, canned readings. Set window.failAt = n to make the nth line hit a rate limit.
// Opt-in knobs for tests (all off by default, so plain /?mock behaves as before):
//   window.failAt = n, window.failCode = 'invalid_json'   the nth reading call throws {code: failCode} (default rate_limited)
//   window.fails = {n: code}                               several reading calls fail, each with its own code
//   window.maxImages = n                                 set before the page loads: how many images a call may carry (default 5)
//   window.replies = [line, ...]                           replies[i] (if set) replaces the canned reading for call i; may be garbage
//   window.readDelay = ms                                  time a reading call takes (default 150)
//   window.coachFail = code, window.coachDelay = ms        the coach call throws {code}, or takes longer (default 80)
//   window.saveFail = code                                 every storage write throws {code} until cleared
//   window.saveDelay = ms                                  each storage write takes this long before it lands (a slow network)
//   window.shuffle = true                                  every other snapshot hands out each document with its keys in reverse order
//   window.remote.set(docId, doc), .delete(docId)          another device writes or deletes a document
//   window.writes                                          every write and delete the page made: [docId, doc or null], in order
//   /?mock&assets                                          an assets capability that keeps uploads in memory (window.assets)
//   window.uploadFail = n                                  with &assets, the next n uploads throw {code: 'unavailable'} (Infinity: all)
//   window.mockSeed = [[docId, doc], ...]                  set before the page loads (addInitScript): storage starts with these docs
//   window.mockCache = [[docId, doc], ...]                 set before the page loads: the first snapshot comes from the cache
//                                                          (fromCache: true) with these docs, the server's follows
//   /?mock&persist                                         storage is backed by sessionStorage, so it survives a reload
//   /?mock&nohost=sample                                   that capability is unavailable (comma-separated: sample, db, user)
(() => {
  const q = new URLSearchParams(location.search), persist = q.has('persist'), off = (q.get('nohost') || '').split(',');
  const docs = new Map(), subs = [], wait = (ms) => new Promise((r) => setTimeout(r, ms)), copy = (x) => JSON.parse(JSON.stringify(x));
  if (persist) try { for (const [id, d] of JSON.parse(sessionStorage.getItem('mock.docs') || '[]')) docs.set(id, d); } catch {}
  for (const [id, d] of window.mockSeed || []) if (!docs.has(id)) docs.set(id, copy(d));
  const keep = () => { if (persist) sessionStorage.setItem('mock.docs', JSON.stringify([...docs])); };
  const flip = (x) => (Array.isArray(x) ? x.map(flip) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).reverse().map(([k, v]) => [k, flip(v)])) : x);
  let fires = 0;
  const snap = () => { const odd = window.shuffle && fires++ % 2; return { docs: [...docs].map(([id, d]) => ({ id, exists: true, data: () => (odd ? flip(d) : d) })), metadata: { fromCache: false } }; };
  const fire = () => subs.forEach((f) => f(snap()));
  const failSave = () => { if (window.saveFail) throw { code: window.saveFail }; };
  const collection = () => ({
    onSnapshot(f) {
      if (window.mockCache) { const c = window.mockCache.map(([id, d]) => ({ id, exists: true, data: () => copy(d) })); setTimeout(() => f({ docs: c, metadata: { fromCache: true } }), 0); }
      subs.push(f); setTimeout(() => f(snap()), 60); return () => {};
    },
    doc: (id) => ({
      set: async (d) => { failSave(); d = copy(d); if (window.saveDelay) await wait(window.saveDelay); docs.set(id, d); window.writes.push([id, copy(d)]); keep(); fire(); },
      delete: async () => { failSave(); docs.delete(id); window.writes.push([id, null]); keep(); fire(); },
    }),
  });
  window.remote = { set: (id, d) => { docs.set(id, copy(d)); keep(); fire(); }, delete: (id) => { docs.delete(id); keep(); fire(); } };
  const blobs = new Map();
  window.assets = blobs;
  const assets = {
    upload: async (blob) => { if (window.uploadFail > 0) { window.uploadFail--; throw { code: 'unavailable' }; } const id = 'a' + blobs.size; blobs.set(id, blob); return { id }; },
    delete: async (id) => { blobs.delete(id); },
  };
  const LINES = [
    { key: 1, time: '3/4', title: 'Test minuet', composer: 'Someone', tempo: 100, measures: [{ v: ['D6:4 G5:8 A5:8 B5:8 C6:8', 'G4:2.'] }, { v: ['D6:4 G5:4 G5:4', 'B4:2.'] }, { v: ['E6:4 C6:8 D6:8 E6:8 F6:8', 'C5:2 A4:4'] }, { v: ['G6:4 G5:4 G5:4', 'B4:2 r:4'] }] },
    // measure 3 is deliberately a beat short in the bass
    { key: 1, time: null, measures: [{ v: ['C6:4 D6:8 C6:8 B5:8 A5:8', 'A4:2.'] }, { v: ['B5:4 C6:8 B5:8 A5:8 G5:8', 'G4:2.'], unsure: true }, { v: ['F5:4 G5:8 A5:8 B5:8 G5:8', 'D5:4 B4:4'] }, { v: ['~B5:16 A5:2.', 'D4:4 D5:4 C#5:4'], bar: '||' }] },
  ];
  let n = 0;
  window.docs = docs;
  window.writes = [];
  window.calls = [];
  const aborted = (signal) => new Promise((_, no) => signal?.addEventListener('abort', () => no({ code: 'cancelled' })));
  const sample = async (prompt, o) => {
    window.calls.push({ prompt });
    o?.onText?.({ text: 'Shift' });
    await Promise.race([wait(window.coachDelay ?? 80), aborted(o?.signal)]);
    if (window.coachFail) throw { code: window.coachFail };
    return { text: 'Shift on the open B in measure 2.' };
  };
  sample.json = async (prompt, o) => {
    const i = n++;
    window.calls.push({ prompt, images: o.images.length });
    await wait(window.readDelay ?? 150);
    if (window.failAt === i) throw { code: window.failCode || 'rate_limited' };
    if (window.fails?.[i]) throw { code: window.fails[i] };
    if (window.replies && i in window.replies) return copy(window.replies[i]);
    return copy(LINES[Math.min(i, 1)]);
  };
  sample.limits = async () => ({ maxPromptBytes: 262144, images: { maxCount: window.maxImages ?? 5, maxInputBytes: 2e7, mediaTypes: ['image/jpeg'] } });
  const caps = { sample, db: { collection }, user: { id: async () => 'u1' }, ...(q.has('assets') && { assets }) };
  for (const k of off) delete caps[k];
  window.claude = { use: async (name) => caps[name] ?? null };
})();
