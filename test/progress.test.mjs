// progress.js: keeping progress, joins and coach notes on the same music when measures move, and merging two devices' progress.
import test from 'node:test';
import assert from 'node:assert/strict';
import { insertAt, deleteAt, remap, snap, unsnap, align, mergeProg, canon, relay, stamp, times } from '../site/progress.js';

const at = (s, t = 1) => ({ s, at: t });
const PROG = { kind: 'prog', id: 'p', m: { '0.0': at(5), '0.1': at(4), '0.2': at(3), '1.0': at(2), '1.1': at(1) }, j: { '0.2': 1, '1.0': 1 }, jp: { '0.2': 80 } };
const NOTES = { '0.0-0.1': ['a'], '0.2-1.0': ['b'], '1.0-1.1': ['c'], all: ['d'] };

test('a measure added in a line moves the later measures of that line only', () => {
  const r = remap(PROG, NOTES, 0, insertAt(1));
  assert.deepEqual(r.m, { '0.0': at(5), '0.2': at(4), '0.3': at(3), '1.0': at(2), '1.1': at(1) });
  assert.deepEqual(r.j, { '0.3': 1, '1.0': 1 });
  assert.deepEqual(r.jp, { '0.3': 80 });
  assert.deepEqual(r.notes, { '0.0-0.2': ['a'], '0.3-1.0': ['b'], '1.0-1.1': ['c'], all: ['d'] });
  assert.deepEqual(PROG.m['0.1'], at(4), 'the input is left alone');
});

test('a deleted measure loses its own progress, later ones move back, notes that start or end on it are dropped', () => {
  const r = remap(PROG, NOTES, 0, deleteAt(1));
  assert.deepEqual(r.m, { '0.0': at(5), '0.1': at(3), '1.0': at(2), '1.1': at(1) });
  assert.deepEqual(r.j, { '0.1': 1, '1.0': 1 });
  assert.deepEqual(r.notes, { '0.1-1.0': ['b'], '1.0-1.1': ['c'], all: ['d'] });
  const r1 = remap(PROG, NOTES, 1, deleteAt(0));
  assert.deepEqual(r1.m, { '0.0': at(5), '0.1': at(4), '0.2': at(3), '1.0': at(1) });
  assert.deepEqual(r1.notes, { '0.0-0.1': ['a'], all: ['d'] });
  assert.equal(remap({ m: {}, j: {} }, undefined, 0, deleteAt(0)).jp, undefined, 'no jp field is made up');
});

test('snap and unsnap put back exactly what was keyed to one line', () => {
  const s = snap(PROG, NOTES, 0), moved = remap(PROG, NOTES, 0, deleteAt(0));
  const back = unsnap({ ...PROG, ...moved }, moved.notes, 0, s);
  assert.equal(canon(back.m), canon(PROG.m));
  assert.equal(canon(back.j), canon(PROG.j));
  assert.equal(canon(back.jp), canon(PROG.jp));
  assert.equal(canon(back.notes), canon(NOTES));
});

test('align: a re-read with measures added or dropped in one place is matched up; anything else is not', () => {
  const ms = (...t) => t.map((x) => ({ v: [x] }));
  const f = align(ms('a', 'b', 'c', 'd'), ms('a', 'b', 'x', 'c', 'd'));
  assert.deepEqual([0, 1, 2, 3].map(f), [0, 1, 3, 4]);
  const g = align(ms('a', 'b', 'c', 'd'), ms('a', 'd'));
  assert.deepEqual([0, 1, 2, 3].map(g), [0, -1, -1, 1]);
  const h = align(ms('a', 'b'), ms('a', 'b', 'c'));
  assert.deepEqual([0, 1].map(h), [0, 1]);
  assert.equal(align(ms('a', 'b', 'c'), ms('x', 'b', 'y', 'z')), null);
  assert.equal(align(ms('a', 'b', 'c'), ms('a', 'x', 'y', 'c', 'z')), null);
});

test('mergeProg: each measure keeps its newest pass, from either device, in either order', () => {
  const phone = { kind: 'prog', id: 'p', m: { '0.0': at(5, 10), '0.1': at(2, 30) }, j: { '0.0': 1 }, last: 30 };
  const mac = { kind: 'prog', id: 'p', m: { '0.1': at(4, 20), '1.0': at(1, 40) }, j: {}, jp: { '1.0': 70 }, last: 40 };
  const a = mergeProg(phone, mac), b = mergeProg(mac, phone);
  assert.equal(canon(a), canon(b));
  assert.deepEqual(a.m, { '0.0': at(5, 10), '0.1': at(2, 30), '1.0': at(1, 40) });
  assert.deepEqual(a.j, { '0.0': 1 });
  assert.deepEqual(a.jp, { '1.0': 70 });
  assert.equal(a.last, 40);
  assert.equal(canon(mergeProg(a, a)), canon(a));
  assert.equal(canon(mergeProg(a, phone)), canon(a), 'merging an older copy again changes nothing');
});

test('mergeProg: a reset on one device wins over older progress on the other, not over newer', () => {
  const old = { kind: 'prog', id: 'p', m: { '0.0': at(5, 10), '0.1': at(3, 60) }, j: { '0.0': 1 }, last: 60 };
  const reset = { kind: 'prog', id: 'p', m: {}, j: {}, reset: 50, last: 50 };
  const r = mergeProg(old, reset);
  assert.deepEqual(r.m, { '0.1': at(3, 60) });
  assert.deepEqual(r.j, { '0.0': 1 }, 'the other copy was saved after the reset');
  const r2 = mergeProg({ ...old, last: 40, m: { '0.0': at(5, 10) } }, reset);
  assert.deepEqual(r2.m, {});
  assert.deepEqual(r2.j, {});
  assert.equal(r2.reset, 50);
});

// the doc as it is after a line's keys were moved here (app.js shiftMarks)
const moved = (prog, li, fn, now) => ({ ...prog, ...remap(prog, {}, li, fn), lay: relay(prog, li, now) });
const pure = ({ notes, ...d }) => d;

test('mergeProg: a measure added on one device is not undone by the old copy of the line', () => {
  const old = { kind: 'prog', id: 'p', m: { '0.0': at(5, 10), '0.1': at(3, 20), '0.2': at(1, 30), '1.0': at(2, 5) }, j: {}, last: 30 };
  const added = pure(moved(old, 0, insertAt(1), 100));
  assert.deepEqual(added.m, { '0.0': at(5, 10), '0.2': at(3, 20), '0.3': at(1, 30), '1.0': at(2, 5) });
  for (const r of [mergeProg(added, old), mergeProg(old, added)]) assert.deepEqual(r.m, added.m, 'the old copy of line 0 does not come back');
  // the other device practised line 1 meanwhile on the old copy: that line has the same layout on both, so it is merged as before
  const other = { ...old, m: { ...old.m, '1.0': at(3, 40) }, last: 40 };
  assert.deepEqual(mergeProg(added, other).m, { ...added.m, '1.0': at(3, 40) });
  // a deleted measure does not come back
  const del = pure(moved(old, 0, deleteAt(1), 100));
  assert.deepEqual(mergeProg(old, del).m, { '0.0': at(5, 10), '0.1': at(1, 30), '1.0': at(2, 5) });
  // joins of the line move with it, and a stale join on the vacated key is dropped
  const withJoin = { ...old, j: { '0.1': 1 }, jp: { '0.2': 80 }, ja: { '0.1': 20, '0.2': 25 } };
  const dj = pure(moved(withJoin, 0, deleteAt(0), 100));
  const r = mergeProg(withJoin, dj);
  assert.deepEqual([r.j, r.jp, r.ja], [{ '0.0': 1 }, { '0.1': 80 }, { '0.0': 20, '0.1': 25 }]);
  // undo moves the keys back with a newer epoch still, so it wins over the moved copy
  const back = { ...dj, ...unsnap(dj, {}, 0, snap(withJoin, {}, 0)), lay: relay(dj, 0, 50) };
  assert.ok(back.lay[0] > dj.lay[0], 'an epoch only goes up, even with a clock that is behind');
  assert.deepEqual(pure(mergeProg(dj, back)).m, withJoin.m);
});

test('mergeProg: equal times are broken on the entry itself, so merging a merged copy again changes nothing', () => {
  const a = { kind: 'prog', id: 'p', m: { '0.0': at(3, 10), '0.1': at(3, 10) }, j: {}, last: 10 };
  const b = { kind: 'prog', id: 'p', m: { '0.1': at(0, 10) }, j: {}, jp: { '0.1': 70 }, last: 10 };
  const ab = mergeProg(a, b);
  assert.equal(canon(mergeProg(a, ab)), canon(ab));
  assert.equal(canon(mergeProg(b, ab)), canon(ab));
  assert.equal(canon(mergeProg(b, a)), canon(ab));
});

test('stamp: a mark made after a reset seen here is newer than the reset, even on a clock that is behind', () => {
  assert.equal(stamp({ reset: 5000 }, 1000), 5001);
  assert.equal(stamp({}, 1000), 1000);
  const reset = { kind: 'prog', id: 'p', m: {}, j: {}, reset: 5000, last: 5000 };
  const late = { ...reset, m: { '0.0': at(1, stamp(reset, 1000)) }, last: stamp(reset, 1000) };
  assert.deepEqual(mergeProg(reset, late).m, late.m);
});

test('stamp: a new mark is newer than the doc\'s last and the entries it replaces, so a clock behind can\'t lose it', () => {
  assert.equal(stamp({ last: 9000 }, 1000), 9001);
  assert.equal(stamp({}, 1000, [7000, undefined, 3000]), 7001);
  assert.equal(stamp({ last: 10 }, 1000, [10]), 1000);
  // the other device marked p:90 at 9000; this one, its clock at 1000, marks p:100 over it
  const there = { kind: 'prog', id: 'p', m: { '0.0': { s: 4, p: 90, at: 9000 } }, j: {}, last: 9000 };
  const t = stamp(there, 1000, [there.m['0.0'].at]), here = { ...there, m: { '0.0': { s: 4, p: 100, at: t } }, last: t };
  assert.equal(mergeProg(there, here).m['0.0'].p, 100);
  assert.equal(mergeProg(here, there).m['0.0'].p, 100);
  // a reset is newer than every measure and join time in the doc, so it drops them all
  const odd = { kind: 'prog', id: 'p', m: { '0.0': { s: 5, at: 9500 } }, j: { '0.1': 1 }, ja: { '0.1': 9800 }, last: 10 };
  const r = stamp(odd, 1000, times(odd)), wiped = { kind: 'prog', id: 'p', m: {}, j: {}, reset: r, last: r };
  assert.equal(r, 9801);
  assert.deepEqual([mergeProg(odd, wiped).m, mergeProg(odd, wiped).j], [{}, {}]);
});

// a small seeded generator of prog docs: marks, joins with and without times, resets, layout epochs, all over a few lines
function rng(seed) { let x = seed >>> 0; return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
function gen(r) {
  const n = (k) => Math.floor(r() * k), maybe = (p) => r() < p, key = () => `${n(3)}.${n(4)}`, t = () => n(8) * 10;
  const d = { kind: 'prog', id: 'p', m: {}, j: {} };
  for (let i = n(6); i--;) d.m[key()] = { s: n(6), ...(maybe(0.9) && { at: t() }), ...(maybe(0.3) && { p: 40 + n(7) * 10 }) };
  for (let i = n(3); i--;) d.j[key()] = 1;
  if (maybe(0.5)) { d.jp = {}; for (let i = n(3); i--;) d.jp[key()] = 40 + n(7) * 10; }
  if (maybe(0.5)) { d.ja = {}; for (const k of [...Object.keys(d.j), ...Object.keys(d.jp || {})]) if (maybe(0.7)) d.ja[k] = t(); }
  if (maybe(0.4)) { d.lay = {}; for (let li = 0; li < 3; li++) if (maybe(0.5)) d.lay[li] = n(3) * 50; }
  if (maybe(0.7)) d.last = t();
  if (maybe(0.3)) d.reset = t();
  if (maybe(0.5)) d.rev = n(100);
  return d;
}

test('mergeProg is commutative, associative and idempotent over generated docs', () => {
  const r = rng(7);
  for (let i = 0; i < 3000; i++) {
    const [a, b, c] = [gen(r), gen(r), gen(r)], ab = mergeProg(a, b), msg = JSON.stringify({ a, b, c });
    assert.equal(canon(ab), canon(mergeProg(b, a)), 'commutative ' + msg);
    assert.equal(canon(mergeProg(a, ab)), canon(ab), 'idempotent ' + msg);
    assert.equal(canon(mergeProg(ab, ab)), canon(ab), 'idempotent on itself ' + msg);
    assert.equal(canon(mergeProg(ab, c)), canon(mergeProg(a, mergeProg(b, c))), 'associative ' + msg);
  }
});

test('canon ignores key order', () => {
  assert.equal(canon({ a: 1, b: { c: [1, { d: 2, e: 3 }], f: null } }), canon({ b: { f: null, c: [1, { e: 3, d: 2 }] }, a: 1 }));
  assert.notEqual(canon({ a: [1, 2] }), canon({ a: [2, 1] }));
});
