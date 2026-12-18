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

// everything keyed to line li moved by fn: { m, j, jp?, notes }
export function remap(prog, notes, li, fn) {
  const out = { m: moveKeys(prog?.m, li, fn), j: moveKeys(prog?.j, li, fn), notes: moveNotes(notes, li, fn) };
  if (prog?.jp) out.jp = moveKeys(prog.jp, li, fn);
  return out;
}

// what is keyed to line li, to put back on undo
export function snap(prog, notes, li) {
  const pick = (o, f) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => f(k, li)));
  return { m: pick(prog?.m, inLine), j: pick(prog?.j, inLine), jp: pick(prog?.jp, inLine), notes: pick(notes, touches) };
}
export function unsnap(prog, notes, li, s) {
  const drop = (o, f) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !f(k, li)));
  const out = { m: { ...drop(prog?.m, inLine), ...s.m }, j: { ...drop(prog?.j, inLine), ...s.j }, notes: { ...drop(notes, touches), ...s.notes } };
  if (prog?.jp || Object.keys(s.jp).length) out.jp = { ...drop(prog?.jp, inLine), ...s.jp };
  return out;
}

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

// Two copies of one prog doc (two devices): each measure keeps its newest `at`, joins come from both (the later `last` wins a clash),
// and a reset (its time in `reset`) drops what was older. Same result in either order, and merge(x, x) is x.
export function mergeProg(a, b) {
  const [old, neu] = (a.last || 0) !== (b.last || 0) ? ((a.last || 0) < (b.last || 0) ? [a, b] : [b, a]) : canon(a) <= canon(b) ? [a, b] : [b, a];
  const reset = Math.max(a.reset || 0, b.reset || 0), live = (at) => !reset || (at || 0) > reset, ok = (d) => !reset || (d.last || 0) >= reset;
  const m = {};
  for (const d of [old, neu]) for (const [k, v] of Object.entries(d.m || {})) if (v && live(v.at) && (!m[k] || (v.at || 0) >= (m[k].at || 0))) m[k] = v;
  const join = (f) => ({ ...(ok(old) ? old[f] : {}), ...(ok(neu) ? neu[f] : {}) });
  const out = { ...old, ...neu, m, j: join('j') };
  if (old.jp || neu.jp) out.jp = join('jp');
  for (const f of ['last', 'reset', 'rev']) if (a[f] != null || b[f] != null) out[f] = Math.max(a[f] || 0, b[f] || 0);
  return out;
}
