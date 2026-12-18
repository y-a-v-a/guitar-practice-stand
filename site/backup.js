// Everything that comes in from outside is cleaned here: Claude's reading of one line (tidy) and backup files
// (tidyPiece, tidyProg, readBackup). Only known fields with sane types and sizes are kept; nothing here throws. Pure, no DOM.
import { TUNINGS } from './music.js';

// The most a stored piece keeps, at least what the app itself makes: a reading or an import has up to 20 measures a line and the
// editor stops at MEASURES; up to 4 pages of up to LINES_PAGE lines, or 200 imported measures; inputs as long as the editor's
// maxlength (voice text, title, coach question); coach answers as clipped on save. A backup over these is said before restoring.
export const MEASURES = 64, LINES_PAGE = 40;
export const CAP = { lines: 200, measures: 200, voices: 4, voice: 4000, title: 80, q: 500, a: 2500, notes: 2000, asked: 6, page: 9, keys: 40000 };

export const APP = 'guitar-practice-stand';
// Asset ids are the host's and opaque: any 1-300 characters without control characters or spaces, and nothing that would step out
// of /_blob/ in a URL (a leading slash or backslash, a "." or ".." segment).
// The same rules hold for the id with its %xx escapes decoded, since a URL parser reads %2e as "." and some read %2f and %5c as separators.
const pathOk = (a) => !/[\s\x00-\x1f\x7f]/.test(a) && !/^[/\\]/.test(a) && !/(^|[/\\])\.\.?([/\\]|$)/.test(a);
export const assetOk = (a) => typeof a === 'string' && a.length >= 1 && a.length <= 300 && pathOk(a) && pathOk(a.replace(/%([\da-f]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))));
// its URL; ? # and \ can't be part of a working id as it is written today, so encoding them changes no id that works
export const blobSrc = (a) => (assetOk(a) ? '/_blob/' + a.replace(/[?#\\]/g, encodeURIComponent) : '');
const KEY = (k) => (Number.isInteger(k) && Math.abs(k) <= 7 ? k : undefined);
const TIME = (t) => { const m = typeof t === 'string' && /^(\d{1,2})\/(1|2|4|8|16)$/.exec(t); return m && +m[1] >= 1 && +m[1] <= 32 ? t : undefined; };
const BAR = (b) => typeof b === 'string' && /^(\|:|:\||\|\||\|\]|:\|:|\|:\|)$/.test(b);
const ID = /^\d+\.\d+$/, SPAN = /^(\d+\.\d+-\d+\.\d+|all)$/;
const obj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x, n) => (typeof x === 'string' ? x.trim().slice(0, n) : '');
const num = (x, lo, hi) => (typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi ? x : undefined);
const int = (x, lo, hi) => (Number.isInteger(x) && x >= lo && x <= hi ? x : undefined);

// one measure; keep: an emptied voice keeps its place while a later one has notes (as stored), else empty voices go (as read).
// cut(what): told what of it is left out for being too long.
const nop = () => {};
function measure(m, keep, cut = nop) {
  const src = Array.isArray(m?.v) ? m.v : keep && typeof m?.v === 'string' ? [m.v] : [], n = keep ? CAP.voice : 900;
  const all = (keep ? src.map((s) => (typeof s === 'string' ? s.trim() : '')) : src.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim()));
  while (keep && all.length && !all.at(-1)) all.pop();
  if (all.length > CAP.voices) cut(`voices after the ${CAP.voices}th`);
  if (all.slice(0, CAP.voices).some((s) => s.length > n)) cut(`voice text over ${n} characters`);
  const v = all.slice(0, CAP.voices).map((s) => s.slice(0, n));
  while (keep && v.length && !v.at(-1)) v.pop();
  const q = { v };
  if (KEY(m?.key) !== undefined) q.key = m.key;
  if (TIME(m?.time)) q.time = m.time;
  if (BAR(m?.bar)) q.bar = m.bar;
  if (m?.end === 1 || m?.end === 2) q.end = m.end;
  if (typeof m?.pos === 'string' && m.pos.trim()) q.pos = m.pos.trim().slice(0, 14);
  if (m?.unsure === true) q.unsure = true;
  return q;
}
// a reading has at most 20 measures; a stored line can be longer after "Add measure after"
function measures(a, keep, cut = nop) {
  const n = keep ? CAP.measures : 20;
  if (!Array.isArray(a)) return [];
  if (a.length > n) cut(`the measures after the ${n}th`);
  return a.slice(0, n).map((m, i) => measure(m, keep, (w) => cut(`measure ${i + 1}: ${w}`)));
}

// a line as Claude read it
export function tidy(r) {
  const out = { key: KEY(r?.key) ?? 0, time: TIME(r?.time), measures: measures(r?.measures) };
  return out;
}

// What Claude read, kept on the line as it came back so corrections can be counted (accuracy.js): key, meter, the voices,
// barlines and in-line key or meter changes, and the prompt version it was read with.
export function firstReading(line, pv) {
  const r0 = { key: line.key, measures: line.measures.map((m) => { const q = { v: [...m.v] }; for (const f of ['key', 'time', 'bar']) if (m[f] != null) q[f] = m[f]; return q; }) };
  if (line.time) r0.time = line.time;
  if (pv) r0.pv = pv;
  return r0;
}
function tidyR0(r) {
  if (!obj(r) || !Array.isArray(r.measures)) return undefined;
  const out = { key: KEY(r.key) ?? 0, measures: measures(r.measures, true).map(({ v, key, time, bar }) => ({ v, ...(key != null && { key }), ...(time && { time }), ...(bar && { bar }) })) };
  if (TIME(r.time)) out.time = r.time;
  if (str(r.pv, 20)) out.pv = str(r.pv, 20);
  return out;
}

function tidyLine(l, cut = nop) {
  if (!obj(l)) return null;
  const out = { state: ['wait', 'done', 'fail'].includes(l.state) ? l.state : Array.isArray(l.measures) ? 'done' : 'wait' };
  if (int(l.page, 0, CAP.page) !== undefined) out.page = l.page;
  else if (l.page != null) cut('its page number');
  for (const f of ['w', 'h']) if (int(l[f], 1, 1e5)) out[f] = l[f];
  if (assetOk(l.asset)) out.asset = l.asset;
  if (Array.isArray(l.measures)) {
    out.key = KEY(l.key) ?? 0;
    if (TIME(l.time)) out.time = l.time;
    out.measures = measures(l.measures, true, cut);
  }
  const r0 = tidyR0(l.r0);
  if (r0) out.r0 = r0;
  return out;
}

// A piece from a backup file, or null when it can't be used. The built-in example is never taken in. cut: an array that is told,
// in words, what is left out for being longer than the caps above.
export function tidyPiece(p, cut = []) {
  if (!obj(p) || p.kind !== 'piece' || typeof p.id !== 'string' || !/^[a-z0-9]{1,24}$/.test(p.id) || p.id === 'example') return null;
  const say = (w) => { if (!cut.includes(w)) cut.push(w); }, long = (x, n) => typeof x === 'string' && x.trim().length > n;
  if (Array.isArray(p.lines) && p.lines.length > CAP.lines) say(`the lines after the ${CAP.lines}th`);
  const lines = (Array.isArray(p.lines) ? p.lines.slice(0, CAP.lines) : []).map((l, i) => tidyLine(l, (w) => say(`line ${i + 1}: ${w}`))).filter(Boolean);
  if (!lines.length) return null;
  if (long(p.title, CAP.title) || long(p.composer, CAP.title)) say(`the end of a title or composer over ${CAP.title} characters`);
  const out = {
    kind: 'piece', id: p.id, title: str(p.title, CAP.title), composer: str(p.composer, CAP.title), tempo: Math.round(num(p.tempo, 20, 240) ?? 72),
    tuning: typeof p.tuning === 'string' && Object.hasOwn(TUNINGS, p.tuning) ? p.tuning : 'std', size: [0, 1, 2, 4, 8].includes(p.size) ? p.size : 0, order: p.order === 'hard' ? 'hard' : 'start',
    created: num(p.created, 0, 1e14) ?? 0, lines,
  };
  if (int(p.capo, 1, 9)) out.capo = p.capo;
  if (num(p.rev, 0, 1e14)) out.rev = p.rev;
  if (obj(p.notes)) {
    const notes = {}, all = Object.entries(p.notes).filter(([k, v]) => SPAN.test(k) && Array.isArray(v));
    if (all.length > CAP.notes) say(`coach notes after the ${CAP.notes}th section`);
    for (const [k, v] of all.slice(0, CAP.notes)) {
      const ok = v.filter((x) => obj(x) && str(x.q, CAP.q) && typeof x.a === 'string');
      if (ok.length > CAP.asked) say(`coach answers after the ${CAP.asked}th of a section`);
      if (ok.some((x) => long(x.q, CAP.q))) say(`the end of a coach question over ${CAP.q} characters`);
      if (ok.some((x) => x.a.length > CAP.a)) say(`the end of a coach answer over ${CAP.a} characters`);
      const a = ok.slice(0, CAP.asked).map((x) => ({ q: str(x.q, CAP.q), a: x.a.slice(0, CAP.a) }));
      if (a.length) notes[k] = a;
    }
    if (Object.keys(notes).length) out.notes = notes;
  }
  return out;
}

// Progress for piece `id` from a backup file: measure keys like "0.3" only (line numbers for the layout epochs), numbers only.
export function tidyProg(g, id) {
  const out = { kind: 'prog', id, m: {}, j: {} };
  if (!obj(g)) return out;
  const keys = (o) => (obj(o) ? Object.entries(o).filter(([k]) => ID.test(k)).slice(0, CAP.keys) : []);
  for (const [k, v] of keys(g.m)) {
    if (!obj(v)) continue;
    const r = {};
    if (int(v.s, 0, 5) !== undefined) r.s = v.s;
    if (num(v.p, 0, 200) !== undefined) r.p = v.p;
    if (num(v.i, 0, 1000) !== undefined) r.i = v.i;
    if (typeof v.d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.d)) r.d = v.d;
    if (num(v.at, 0, 1e14) !== undefined) r.at = v.at;
    out.m[k] = r;
  }
  for (const [k, v] of keys(g.j)) if (v) out.j[k] = 1;
  if (obj(g.jp)) { out.jp = {}; for (const [k, v] of keys(g.jp)) if (num(v, 0, 200) !== undefined) out.jp[k] = v; }
  if (obj(g.ja)) { const ja = Object.fromEntries(keys(g.ja).filter(([, v]) => num(v, 0, 1e14) !== undefined)); if (Object.keys(ja).length) out.ja = ja; }
  if (obj(g.lay)) { const lay = Object.fromEntries(Object.entries(g.lay).filter(([k, v]) => /^\d{1,3}$/.test(k) && num(v, 0, 1e14) !== undefined).slice(0, 200)); if (Object.keys(lay).length) out.lay = lay; }
  for (const f of ['last', 'reset', 'rev']) if (num(g[f], 0, 1e14) !== undefined) out[f] = g[f];
  return out;
}

// The backup file: every piece but the example, with its progress. Photo strips stay in the artifact's assets; their ids are kept.
export function makeBackup(pieces, progs, made = new Date()) {
  const list = [...pieces].filter((p) => p && !p.example && p.id !== 'example'), ids = new Set(list.map((p) => p.id));
  return { app: APP, version: 1, made: made.toISOString(), pieces: list, progs: [...progs].filter((g) => g && ids.has(g.id)) };
}

// text (or an already parsed object) -> {pieces, progs: Map id -> prog, skipped, cuts: [{id, title, what: [...]}]} or {error}
export function readBackup(text) {
  try { return read(text); } catch { return { error: 'That is not a backup from this app.' }; }
}
function read(text) {
  let d = text;
  if (typeof text === 'string') {
    if (text.length > 3e7) return { error: 'That file is too big to be a backup from this app.' };
    try { d = JSON.parse(text); } catch { return { error: 'That is not a backup from this app.' }; }
  }
  if (!obj(d) || d.app !== APP || !Array.isArray(d.pieces)) return { error: 'That is not a backup from this app.' };
  if (typeof d.version === 'number' && d.version > 1) return { error: 'That backup was made by a newer version of this app.' };
  if (d.pieces.length > 1000) return { error: 'That backup has more pieces than this app can take in at once.' };
  const pieces = [], seen = new Set(), cuts = [];
  for (const raw of d.pieces) {
    const what = [], p = tidyPiece(raw, what);
    if (!p || seen.has(p.id)) continue;
    seen.add(p.id); pieces.push(p);
    if (what.length) cuts.push({ id: p.id, title: p.title, what });
  }
  const progs = new Map();
  for (const g of Array.isArray(d.progs) ? d.progs.slice(0, 2000) : []) if (obj(g) && seen.has(g.id) && !progs.has(g.id)) progs.set(g.id, tidyProg(g, g.id));
  return { pieces, progs, skipped: d.pieces.length - pieces.length, cuts };
}
