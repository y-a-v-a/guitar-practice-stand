// Progress (prog.m), joins (prog.j, prog.jp) and coach notes (piece.notes, "id-id") are keyed by measure id, "line.index".
// Ids stay positional because saved data depends on them; these keep the keys on the same music when measures move. Pure, no DOM.

const ID = /^(\d+)\.(\d+)$/, SPAN = /^(\d+\.\d+)-(\d+\.\d+)$/;
const move = (id, li, fn) => { const m = ID.exec(id); if (!m || +m[1] !== li) return id; const i = fn(+m[2]); return i < 0 ? null : li + '.' + i; };
const inLine = (id, li) => ID.exec(id)?.[1] === String(li);
const touches = (k, li) => { const p = SPAN.exec(k); return !!p && (inLine(p[1], li) || inLine(p[2], li)); };

// fn(index) gives the new index of a measure of line li, or -1 when it is gone
export const insertAt = (at, n = 1) => (i) => (i >= at ? i + n : i);
export const deleteAt = (at) => (i) => (i === at ? -1 : i > at ? i - 1 : i);

export function moveKeys(obj, li, fn) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) { const to = move(k, li, fn); if (to) out[to] = v; }
  return out;
}
// a note whose first or last measure is gone is dropped
export function moveNotes(notes, li, fn) {
  const out = {};
  for (const [k, v] of Object.entries(notes || {})) {
    const p = SPAN.exec(k);
    if (!p) { out[k] = v; continue; }
    const a = move(p[1], li, fn), b = move(p[2], li, fn);
    if (a && b) out[a + '-' + b] = v;
  }
  return out;
}

// everything keyed to line li moved by fn: { m, j, jp?, ja?, notes }
export function remap(prog, notes, li, fn) {
  const out = { m: moveKeys(prog?.m, li, fn), j: moveKeys(prog?.j, li, fn), notes: moveNotes(notes, li, fn) };
  for (const f of ['jp', 'ja']) if (prog?.[f]) out[f] = moveKeys(prog[f], li, fn);
  return out;
}

// what is keyed to line li, to put back on undo
export function snap(prog, notes, li) {
  const pick = (o, f) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => f(k, li)));
  return { m: pick(prog?.m, inLine), j: pick(prog?.j, inLine), jp: pick(prog?.jp, inLine), ja: pick(prog?.ja, inLine), notes: pick(notes, touches) };
}
export function unsnap(prog, notes, li, s) {
  const drop = (o, f) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !f(k, li)));
  const out = { m: { ...drop(prog?.m, inLine), ...s.m }, j: { ...drop(prog?.j, inLine), ...s.j }, notes: { ...drop(notes, touches), ...s.notes } };
  for (const f of ['jp', 'ja']) if (prog?.[f] || Object.keys(s[f] || {}).length) out[f] = { ...drop(prog?.[f], inLine), ...s[f] };
  return out;
}
// The layout epochs with line li's bumped: its keys were moved, so on merge they win over copies keyed to the old layout.
export const relay = (prog, li, now = Date.now()) => ({ ...prog?.lay, [li]: Math.max(now, (prog?.lay?.[li] || 0) + 1) });
// A time for a new mark, join or reset: newer than the reset, the doc's `last` and every time in `over` (the entries it replaces),
// even when this device's clock is behind, so it can't tie with or lose to them in mergeProg.
export const stamp = (prog, now = Date.now(), over = []) => over.reduce((a, t) => Math.max(a, (typeof t === 'number' ? t : 0) + 1), Math.max(now, (prog?.reset || 0) + 1, (prog?.last || 0) + 1));
// every time in a prog doc a reset has to be newer than: its measures' and joins' times
export const times = (prog) => [...Object.values(prog?.m || {}).map((v) => v?.at), ...Object.values(prog?.ja || {})];

// A line read again: if the new measures are the old ones with some added or removed in one place, the rest is matched up.
// Otherwise there is no reliable mapping and this gives null.
export function align(was, now) {
  const eq = (a, b) => JSON.stringify(a?.v || []) === JSON.stringify(b?.v || []), n = Math.min(was.length, now.length);
  let p = 0, s = 0;
  while (p < n && eq(was[p], now[p])) p++;
  while (s < n - p && eq(was[was.length - 1 - s], now[now.length - 1 - s])) s++;
  if (p + s < n) return null;
  const d = now.length - was.length;
  return (i) => (i < p ? i : i >= was.length - s ? i + d : -1);
}

// key-order-insensitive JSON, for comparing documents
export const canon = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v));

// Two copies of one prog doc (two devices). Per line (the li of "li.mi"): when the layout epochs (lay[li], bumped by every move of
// that line's keys) differ, all of the line's keys in m, j and jp come from the copy with the newer epoch. Otherwise each measure keeps
// its newest `at` and each join (j and jp together) its newest time (ja[k], else the doc's `last` for docs saved before ja existed);
// equal times go to the larger canonical entry. A reset (its time in `reset`) drops entries not newer than it. This is a join of
// semilattices: same result in any order and grouping, and merging a merged copy again changes nothing.
const lineOf = (k) => ID.exec(k)?.[1];
const first = (x, y) => (x.t !== y.t ? x.t > y.t : canon(x.v) >= canon(y.v));
export function mergeProg(a, b) {
  const reset = Math.max(a.reset || 0, b.reset || 0), lay = {};
  for (const d of [a, b]) for (const [li, t] of Object.entries(d.lay || {})) if (typeof t === 'number' && t > (lay[li] || 0)) lay[li] = t;
  const mine = (d, k) => { const li = lineOf(k); return li == null || (d.lay?.[li] || 0) >= (lay[li] || 0); }; // d holds the newest layout of k's line
  const live = (t) => !reset || t > reset, m = {}, jn = {};
  for (const d of [a, b]) {
    for (const [k, v] of Object.entries(d.m || {})) {
      const e = { t: v?.at || 0, v };
      if (v && mine(d, k) && live(e.t) && (!m[k] || first(e, m[k]))) m[k] = e;
    }
    for (const k of new Set([...Object.keys(d.j || {}), ...Object.keys(d.jp || {})])) {
      const e = { t: d.ja?.[k] ?? d.last ?? 0, v: [d.j?.[k] ? 1 : 0, d.jp?.[k] ?? null] };
      if (mine(d, k) && live(e.t) && (!jn[k] || first(e, jn[k]))) jn[k] = e;
    }
  }
  const out = { ...a, ...b, m: Object.fromEntries(Object.entries(m).map(([k, e]) => [k, e.v])), j: {} };
  for (const f of ['jp', 'ja', 'lay']) delete out[f];
  if (a.jp || b.jp) out.jp = {};
  const ja = {};
  for (const [k, { t, v: [j, jp] }] of Object.entries(jn)) {
    if (j) out.j[k] = 1;
    if (jp != null) (out.jp ||= {})[k] = jp;
    if (j || jp != null) ja[k] = t;
  }
  if (Object.keys(ja).length) out.ja = ja;
  if (Object.keys(lay).length) out.lay = lay;
  for (const f of ['last', 'reset', 'rev']) if (a[f] != null || b[f] != null) out[f] = Math.max(a[f] || 0, b[f] || 0);
  return out;
}

// A backup's progress put back by hand (restore, Replace) over the progress here. Its marks and joins count even when a reset here
// is newer: those are stamped just after it, and the backup's own reset is left out, so the progress of both is kept. Lines in
// `moved` (their measure count differs between the backup and here) take the backup's keys only, under a new layout epoch.
export function restoreProg(here, from, moved = [], now = Date.now()) {
  const R = here.reset || 0, up = (t) => (R && !((t || 0) > R) ? R + 1 : t);
  const b = { ...from, m: {}, lay: { ...here.lay } };
  delete b.reset;
  for (const [k, v] of Object.entries(from.m || {})) b.m[k] = v && up(v.at) !== v.at ? { ...v, at: up(v.at) } : v;
  if (R) { b.ja = { ...from.ja }; for (const k of new Set([...Object.keys(from.j || {}), ...Object.keys(from.jp || {})])) b.ja[k] = up(from.ja?.[k] ?? from.last); }
  for (const li of moved) b.lay[li] = Math.max(now, (here.lay?.[li] || 0) + 1, (from.lay?.[li] || 0) + 1);
  if (!Object.keys(b.lay).length) delete b.lay;
  return mergeProg(here, b);
}

// Pieces deleted on any device: one doc { kind: 'gone', id: 'gone', ids: { pieceId: time } }. Merged as a union with the later time;
// only the newest 200 are kept, none more than 90 days older than the newest, so every device prunes alike.
export const GONE = 'gone';
export function mergeGone(a, b) {
  const all = {};
  for (const d of [a, b]) for (const [k, t] of Object.entries(d?.ids || {})) if (typeof t === 'number' && t > (all[k] ?? -Infinity)) all[k] = t;
  const top = Math.max(0, ...Object.values(all));
  const ids = Object.fromEntries(Object.entries(all).filter(([, t]) => t > top - 90 * 864e5).sort(([x, s], [y, t]) => t - s || (x < y ? -1 : 1)).slice(0, 200));
  const out = { kind: 'gone', id: GONE, ids };
  if (a?.rev != null || b?.rev != null) out.rev = Math.max(a?.rev || 0, b?.rev || 0);
  return out;
}
