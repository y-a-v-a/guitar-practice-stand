// progress.js: keeping progress, joins and coach notes on the same music when measures move, and merging two devices' progress.
import test from 'node:test';
import assert from 'node:assert/strict';
import { insertAt, deleteAt, remap, snap, unsnap, align, mergeProg, canon } from '../site/progress.js';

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

test('canon ignores key order', () => {
  assert.equal(canon({ a: 1, b: { c: [1, { d: 2, e: 3 }], f: null } }), canon({ b: { f: null, c: [1, { e: 3, d: 2 }] }, a: 1 }));
  assert.notEqual(canon({ a: [1, 2] }), canon({ a: [2, 1] }));
});
