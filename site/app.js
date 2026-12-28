import * as M from './music.js';
import * as S from './score.js';
import * as A from './audio.js';
import * as P from './scan.js';
import * as X from './musicxml.js';
import * as G from './progress.js';
import * as B from './backup.js';
import * as R from './accuracy.js';
import { PROMPT, HEADER, PROMPT_VERSION, coachPrompt } from './prompts.js';
const { mergeProg, mergeGone, canon } = G;

/* ---------- small helpers ---------- */

const $ = (id) => document.getElementById(id);
const h = (tag, at, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(at || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((x) => x != null && x !== false));
  return e;
};
const btn = (text, onclick, cls, at) => h('button', { type: 'button', class: cls, onclick, ...at }, text);
const seg = (opts, val, pick, label) => h('div', { class: 'seg', role: 'group', 'aria-label': label }, opts.map(([v, t]) => h('button', { type: 'button', 'aria-pressed': String(v === val), onclick: (e) => { for (const b of e.currentTarget.parentNode.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); pick(v); } }, t)));
const local = { get(k, d) { try { return JSON.parse(localStorage.getItem('stand.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('stand.' + k, JSON.stringify(v)); return true; } catch { return false; } } };
const day = (plus = 0) => { const d = new Date(); d.setDate(d.getDate() + plus); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayName = (s) => { const [y, m, d] = s.split('-').map(Number), n = Math.round((new Date(y, m - 1, d) - new Date(new Date().setHours(0, 0, 0, 0))) / 864e5); return n <= 0 ? 'today' : n === 1 ? 'tomorrow' : n < 7 ? new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long' }) : 'in ' + n + ' days'; };
const cap1 = (s) => s[0].toUpperCase() + s.slice(1);
const clone = (x) => JSON.parse(JSON.stringify(x));

/* ---------- example: opening of the anonymous Romance ---------- */

const arp = (mel, b, g, bass) => ({ v: [mel.split(' ').map((n) => `${n}!a:8t ${b}!m:8t ${g}!i:8t`).join(' '), bass + '!p:2.'] });
const EXAMPLE = {
  kind: 'piece', id: 'example', example: true, title: 'Romance, opening', composer: 'Anonymous, 19th century', tempo: 84, tuning: 'std', size: 2, order: 'start', created: 0,
  lines: [
    { state: 'done', key: 1, time: '3/4', measures: [arp('B5 B5 B5', 'B4', 'G4', 'E3'), arp('B5 A5 G5', 'B4', 'G4', 'E3'), arp('G5 F5 E5', 'B4', 'G4', 'E3'), arp('E5 G5 B5', 'B4', 'G4', 'E3')] },
    { state: 'done', key: 1, measures: [arp('E6 E6 E6', 'B4', 'G4', 'E3'), arp('E6 D6 C6', 'B4', 'G4', 'E3'), { ...arp('C6 B5 A5', 'E5', 'C5', 'A3'), pos: 'CV' }, { ...arp('A5 B5 C6', 'E5', 'C5', 'A3'), bar: '||' }] },
  ],
};

/* ---------- storage: private to each viewer, browser-only as a fallback ---------- */

const pieces = new Map([['example', EXAMPLE]]), progs = new Map(), blobs = new Map();
const cap = { sample: null, assets: null, images: 0, col: null, asked: false, uid: null };
// pend: written but not yet acknowledged. gone: pieces deleted here or on another device, never saved again; with a database they
// are also in the tombstone doc (tomb, progress.js mergeGone), so they stay deleted after a reload. fresh: made here and not yet seen
// in a snapshot; acked: written at least once.
const pend = new Map(), chain = new Map(), gone = new Set(), fresh = new Set(), acked = new Set();
const tomb = { kind: 'gone', id: G.GONE, ids: {} };
let loading = true, journal = local.get('journal', null), bad = false;
const keyOf = (doc) => (doc.kind === 'gone' ? G.GONE : (doc.kind === 'piece' ? 'piece-' : 'prog-') + doc.id);
// equal but for rev: nothing to show or to send back
const same = (x, y) => canon({ ...x, rev: 0 }) === canon({ ...y, rev: 0 });
// a document changed elsewhere is copied into the object already in use, so no view keeps a stale copy and writes it back
const put = (obj, next) => { for (const k of Object.keys(obj)) if (!(k in next)) delete obj[k]; return Object.assign(obj, next); };

function save(doc) {
  if (doc.kind !== 'gone' && gone.has(doc.id)) return;
  doc.rev = Math.max(Date.now(), (doc.rev || 0) + 1); // optional; a doc without it is older than any with it
  if (doc.kind !== 'gone') (doc.kind === 'piece' ? pieces : progs).set(doc.id, doc);
  const key = keyOf(doc);
  if (!cap.col) {
    if (loading) return void pend.set(key, { doc });
    if (doc.kind === 'gone') return; // one browser, nothing to tell
    if (local.set('docs', { ...local.get('docs', {}), [key]: doc })) ok();
    else saved('This browser’s storage is full or blocked, so changes are not being kept. Delete a piece to make room.', true);
    return;
  }
  clearTimeout(pend.get(key)?.timer);
  pend.set(key, { doc, timer: setTimeout(() => flush(key), 600) });
}
function flush(key) {
  const p0 = pend.get(key);
  if (!p0 || !cap.col) return;
  clearTimeout(p0.timer);
  const run = async () => {
    const p = pend.get(key);
    if (!p) return;
    const body = clone(p.doc);
    try {
      await cap.col.doc(key).set(body);
      if (pend.get(key) === p) pend.delete(key);
      if (body.kind === 'piece') acked.add(body.id);
      unjournal(key, body.rev);
      ok();
    } catch (e) {
      if (e?.code === 'unavailable' && !p.again) { p.again = true; p.timer = setTimeout(() => flush(key), 1500 + Math.random() * 1500); return; }
      if (pend.get(key) === p) pend.delete(key);
      saved(e?.code === 'quota_exceeded' ? 'Storage is full, so the last change was not saved. Delete a piece to make room.' : 'The last change could not be saved.', true);
    }
  };
  const prev = chain.get(key), job = prev ? prev.then(run) : run(); // starts at once when nothing is in flight, so it can still go out while the page closes
  chain.set(key, job);
  job.then(() => { if (chain.get(key) === job) chain.delete(key); });
}
// The page is hidden or closing: write everything now, and keep a copy in this browser in case the write doesn't finish.
// journal.fresh: its pieces that were never written, the only ones replay may make anew.
function flushAll() {
  if (cap.uid && pend.size) {
    const was = journal?.uid === cap.uid ? journal : null, docs = { ...was?.docs, ...Object.fromEntries([...pend].map(([k, p]) => [k, p.doc])) };
    const novel = [...new Set([...(was?.fresh || []), ...fresh])].filter((id) => !acked.has(id) && docs['piece-' + id]);
    journal = { uid: cap.uid, docs, ...(novel.length && { fresh: novel }) };
    if (!local.set('journal', journal)) saved('This browser’s storage is full or blocked, so a change made just now may be lost if the page closes before it is saved.', true);
  }
  for (const k of [...pend.keys()]) flush(k);
}
addEventListener('pagehide', flushAll);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { flushAll(); untune(); } });
function unjournal(key, rev) {
  if (!journal?.docs?.[key] || (journal.docs[key].rev || 0) > rev) return;
  delete journal.docs[key];
  if (journal.fresh) journal.fresh = journal.fresh.filter((id) => journal.docs['piece-' + id]);
  if (!Object.keys(journal.docs).length) journal = null;
  local.set('journal', journal);
}
// after the first snapshot from the server: a journaled piece wins if its rev is newer, a journaled prog is merged. A piece the
// server doesn't have was deleted elsewhere, unless it was never written at all; a prog comes back only with its piece.
function replay(changed) {
  const j = journal?.uid === cap.uid ? journal : null, all = Object.entries(j?.docs || {}), novel = new Set(j?.fresh || []);
  const tj = j?.docs?.[G.GONE];
  if (tj) { unjournal(G.GONE, Infinity); const next = mergeGone(tomb, tj); if (canon(next) !== canon(tomb)) { put(tomb, next); for (const id of Object.keys(tomb.ids)) if (id !== 'example') drop(id); save(tomb); } }
  for (const [k, d] of [...all.filter(([, d]) => d?.kind === 'piece'), ...all.filter(([, d]) => d?.kind !== 'piece')]) {
    const map = d?.kind === 'piece' ? pieces : d?.kind === 'prog' ? progs : null, cur = map?.get(d.id);
    if (!map || gone.has(d.id) || (!cur && (map === pieces ? !novel.has(d.id) : !pieces.has(d.id)))) { unjournal(k, Infinity); continue; }
    if (!cur && map === pieces) fresh.add(d.id);
    const next = !cur ? d : d.kind === 'prog' ? mergeProg(cur, d) : (d.rev || 0) > (cur.rev || 0) ? d : cur;
    if (cur && canon(next) === canon(cur) && !fresh.has(d.id)) { unjournal(k, Infinity); continue; } // still fresh: only in a cached snapshot, not on the server
    if (cur) put(cur, next); else map.set(d.id, next);
    save(map.get(d.id));
    changed?.add(d.id);
  }
}
const saved = (t, err) => { $('saved').textContent = t; bad = !!err; };
const ok = () => { if (bad) saved(cap.col ? '' : 'Progress is kept in this browser only.'); };
const progOf = (p) => { if (!progs.has(p.id)) progs.set(p.id, { kind: 'prog', id: p.id, m: {}, j: {} }); return progs.get(p.id); };
// forget a piece here: stop reading it, never save it again, drop what was waiting to be written
function drop(id) {
  gone.add(id);
  const r = reading.get(id);
  if (r) { r.halt = 'deleted'; r.ctl.abort(); reading.delete(id); }
  if (ui.id === id) asking?.abort();
  pieces.delete(id); progs.delete(id); fresh.delete(id);
  for (const k of loose) if (k.startsWith(id + '.')) loose.delete(k);
  for (const k of ['piece-' + id, 'prog-' + id]) { clearTimeout(pend.get(k)?.timer); pend.delete(k); unjournal(k, Infinity); }
}
// delete a stored document once any write of it in flight has landed
const wiped = new Set(); // deletes in flight
const wipe = (col, k) => { wiped.add(k); return (chain.get(k) || Promise.resolve()).then(() => col.doc(k).delete()).finally(() => wiped.delete(k)); };

async function connect() {
  const use = (n) => window.claude?.use ? window.claude.use(n).catch(() => null) : Promise.resolve(null);
  use('sample').then(async (s) => {
    cap.sample = s; cap.asked = true;
    cap.images = s ? (await s.limits().catch(() => null))?.images?.maxCount || 0 : 0;
    const off = !cap.images;
    $('noread').hidden = !off;
    if (off) $('noread').textContent = 'Reading a photo needs Claude, which isn’t available in this view. Open the page in Claude while signed in. The example below works anywhere.';
    if (ui.view === 'check') redraw();
  });
  use('assets').then((a) => { cap.assets = a; });
  const [db, user] = await Promise.all([use('db'), use('user')]);
  const uid = db && user ? await user.id().catch(() => null) : null;
  if (!uid) return offline();
  cap.uid = uid;
  // pieces journaled before they were ever written: a cached snapshot may show them, the server's won't, and that is no delete
  if (journal?.uid === uid) for (const id of journal.fresh || []) fresh.add(id);
  const col = db.collection('data/users/' + uid);
  let first = true, replayed = false;
  const slow = setTimeout(() => { if (first) saved('Still loading your saved pieces.'); }, 10000);
  col.onSnapshot((snap) => {
    const changed = new Set(), seen = new Set(), tg = snap.docs.find((d) => d.id === G.GONE);
    if (tg) { // pieces deleted on any device go first, even when they have a write waiting or a line being read
      const body = clone(tg.data()), next = mergeGone(tomb, body);
      put(tomb, next);
      if (!same(next, body) && !pend.has(G.GONE)) save(tomb);
    }
    for (const id of Object.keys(tomb.ids)) if (id !== 'example' && !gone.has(id)) { if (pieces.has(id)) changed.add(id); drop(id); }
    for (const d of snap.docs) {
      seen.add(d.id);
      if (d.id === G.GONE) continue;
      const body = clone(d.data()), map = body?.kind === 'piece' ? pieces : body?.kind === 'prog' ? progs : null;
      if (map && tomb.ids[body.id] && !wiped.has(d.id)) wipe(col, d.id).catch(() => {}); // written back by a late save
      if (!map || gone.has(body.id)) continue;
      const cur = map.get(body.id);
      if (map === progs && cur) { // progress from two devices is merged measure by measure
        const next = mergeProg(cur, body);
        if (!same(next, cur)) changed.add(body.id);
        put(cur, next);
        if (!same(next, body) && !pend.has(d.id)) save(cur); // this copy knows more: send it back
        continue;
      }
      if (map === pieces && !snap.metadata.fromCache) fresh.delete(body.id); // on the server now
      if (pend.has(d.id) || (map === pieces && reading.get(body.id)?.busy.size) || (cur && canon(cur) === canon(body))) continue;
      if (cur) put(cur, body); else map.set(body.id, body);
      changed.add(body.id);
    }
    if (!snap.metadata.fromCache) {
      clearTimeout(slow);
      for (const id of [...pieces.keys()]) if (id !== 'example' && !seen.has('piece-' + id) && !pend.has('piece-' + id) && !reading.get(id)?.busy.size && !fresh.has(id)) { drop(id); changed.add(id); }
    }
    if (first && (!snap.metadata.fromCache || snap.docs.length)) {
      first = false; loading = false; cap.col = col;
      if (!snap.metadata.fromCache) { replayed = true; replay(); }
      for (const [, p] of [...pend]) save(p.doc);
      saved('');
      route();
    } else {
      if (!replayed && !snap.metadata.fromCache) { replayed = true; replay(changed); }
      if (changed.size) refresh(changed);
    }
  }, () => { clearTimeout(slow); if (first) { first = false; offline(); } else saved('Saving has stopped. Reload the page to continue.'); });
}
function offline() {
  if (!loading) return;
  loading = false;
  for (const [k, d] of Object.entries(local.get('docs', {}))) if (!pend.has(k) && (d?.kind === 'piece' || d?.kind === 'prog')) (d.kind === 'piece' ? pieces : progs).set(d.id, d);
  for (const [, p] of pend) save(p.doc);
  pend.clear();
  saved('Progress is kept in this browser only.');
  route();
}
// documents changed on another device: show them, without losing what is being typed, played or asked
function refresh(ids) {
  if (ui.view === 'scan') return;
  if (ui.id && ids.has(ui.id) && !pieces.has(ui.id)) { go('home'); saved('That piece was deleted on another device.'); return; }
  if (ui.view === 'home' || ids.has(ui.id)) redraw();
}
let later = 0, hush = false;
function redraw() {
  clearTimeout(later);
  const f = document.activeElement;
  if (player.playing || asking || (f?.matches('input,textarea,select') && $('main').contains(f))) { later = setTimeout(redraw, 700); return; }
  const y = scrollY;
  hush = true; // a selected note isn't plucked again
  try { render(); } finally { hush = false; }
  scrollTo(0, y);
}

/* ---------- derived: measures, tab, sections, progress ---------- */

const memo = new Map();
function look(piece) {
  const capo = M.capoOf(piece), key = JSON.stringify([piece.lines.map((l) => (l.measures ? [l.key, l.time, l.measures] : 0)), piece.tuning, piece.size, capo]);
  const old = memo.get(piece.id);
  if (old?.key === key) return old;
  const ms = A.markSlurs(A.joinTies(M.assignTab(M.resolve(piece.lines, piece.tuning, capo), piece.tuning, capo)));
  const val = { key, ms, secs: M.sections(ms, piece.size) };
  memo.set(piece.id, val);
  return val;
}
const rec = (prog, sec) => prog.m[sec.ms.find((m) => !m.pickup)?.id ?? sec.id] || {};
const stage = (prog, sec) => Math.min(...sec.ms.map((m) => prog.m[m.id]?.s || 0));
const mark = (piece, sec, patch) => {
  const prog = progOf(piece), at = G.stamp(prog, Date.now(), sec.ms.map((m) => prog.m[m.id]?.at));
  for (const m of sec.ms) prog.m[m.id] = { ...prog.m[m.id], ...patch, at };
  prog.last = at;
  save(prog);
};
// a join done or practised: its time goes in ja, so the merge can tell which device's copy is newer
const joinMark = (prog, id, patch) => { const at = G.stamp(prog, Date.now(), [prog.ja?.[id]]); Object.assign(prog, patch); prog.ja = { ...prog.ja, [id]: at }; prog.last = at; save(prog); };
const STEPS = ['Listen', 'Find', 'Voices', 'Slow', 'Tempo'];
function status(prog, sec) {
  const s = stage(prog, sec), r = rec(prog, sec);
  if (!s) return 'Not started';
  if (s >= 5) return `Learned, refresh ${dayName(r.d || day())}`;
  return s === 4 ? `At ${r.p || 60}% of tempo` : `Next step: ${STEPS[s === 2 && !sec.multi ? 3 : s].toLowerCase()}`;
}
function tasks(piece) {
  const { secs } = look(piece), prog = progOf(piece), t = [], today = day();
  const st = secs.map((s) => stage(prog, s));
  secs.map((s, i) => ({ s, i })).filter(({ s, i }) => st[i] >= 5 && (rec(prog, s).d || today) <= today).sort((a, b) => (rec(prog, a.s).d || '').localeCompare(rec(prog, b.s).d || '')).slice(0, 2)
    .forEach(({ s, i }) => t.push({ kind: 'sec', i, name: `Refresh ${s.name.toLowerCase()}`, sub: 'Play it once at full tempo' }));
  secs.map((s, i) => ({ s, i })).filter(({ i }) => st[i] > 0 && st[i] < 5).sort((a, b) => (rec(prog, b.s).at || 0) - (rec(prog, a.s).at || 0)).slice(0, 2)
    .forEach(({ s, i }) => t.push({ kind: 'sec', i, name: `Continue ${s.name.toLowerCase()}`, sub: status(prog, s) }));
  const j = secs.findIndex((s, i) => i && st[i] >= 4 && st[i - 1] >= 4 && !prog.j[s.id]);
  if (j > 0) t.push({ kind: 'join', i: j, name: `Join ${M.spanName([...secs[j - 1].ms, ...secs[j].ms]).toLowerCase()}`, sub: 'Play across the join without stopping' });
  const left = secs.map((s, i) => ({ s, i })).filter(({ i }) => !st[i]);
  if (piece.order === 'hard') left.sort((a, b) => b.s.hard - a.s.hard);
  if (left[0]) t.push({ kind: 'sec', i: left[0].i, name: `Start ${left[0].s.name.toLowerCase()}`, sub: cap1(left[0].s.why.join(', ')) });
  if (!t.length && secs.length) t.push({ kind: 'run', i: 0, name: 'Play the whole piece', sub: 'Every section is learned and joined' });
  return t.slice(0, 4);
}

/* ---------- routing ---------- */

const ui = { view: 'home', id: null, pr: null, scan: null, sel: null, undo: [], tune: false, sound: false };
const player = new A.Player();
const go = (view, id) => { const to = view === 'home' ? 'library' : view === 'scan' ? 'scan' : `${view}-${id}`; if (location.hash === '#' + to) route(); else location.hash = to; };
function route() {
  const m = /^#(piece|practice|check)-([a-z0-9]+)$/.exec(location.hash);
  player.stop(); clearTimeout(later); untune(); ui.tune = ui.sound = false;
  if (m && pieces.has(m[2])) { ui.view = m[1]; ui.id = m[2]; }
  else if (location.hash === '#scan' && ui.scan) ui.view = 'scan';
  else { ui.view = 'home'; ui.id = null; }
  if (ui.view === 'practice' && (!ui.pr || ui.pr.id !== ui.id)) { const t = tasks(pieces.get(ui.id))[0]; if (t) ui.pr = { id: ui.id, kind: t.kind, i: t.i }; else ui.view = 'piece'; }
  if (ui.view !== 'check') ui.sel = null;
  render();
  scrollTo(0, 0);
}
addEventListener('hashchange', route);
$('back').onclick = () => (ui.view === 'practice' || ui.view === 'check' ? go('piece', ui.id) : go('home'));

let cleanup = () => {};
function render() {
  cleanup(); cleanup = () => {}; // a tuning note goes on: it is stopped by leaving the view or by a tap, not by a redraw
  if (ui.view !== 'home' && ui.view !== 'scan' && !pieces.has(ui.id)) { ui.view = 'home'; ui.id = null; history.replaceState(null, '', '#library'); } // deleted meanwhile
  const home = ui.view === 'home', p = pieces.get(ui.id);
  $('home').hidden = !home; $('main').hidden = home; $('back').hidden = home;
  $('where').textContent = home ? '' : ui.view === 'scan' ? 'New piece' : p.title || 'Untitled piece';
  document.body.dataset.v = ui.view;
  $('main').replaceChildren();
  ({ home: vHome, scan: vScan, piece: vPiece, check: vCheck, practice: vPractice })[ui.view](p);
}

/* ---------- home ---------- */

function art() {
  const g = S.svg('svg', { class: 'g', viewBox: '0 0 1100 520' }), y = 260, cx = 560;
  g.append(S.svg('path', { d: 'M-900 290 420 322 560 440 880 372 1040 560H-900Z', fill: 'var(--fdim)' }));
  const r = S.rosette(Array.from({ length: 44 }, () => ({ stage: 5, joined: true, name: '' })));
  for (const [k, v] of Object.entries({ x: cx - 205, y: y - 205, width: 410, height: 410 })) r.setAttribute(k, v);
  g.append(r, S.svg('path', { d: `M-900 ${y - 66}H${cx - 88}Q${cx - 98} ${y} ${cx - 88} ${y + 66}H-900Z`, fill: 'light-dark(#1d1815,#171310)' }));
  for (let i = 0; i < 14; i++) { const x = cx - 130 - i * (30 + i * 2.6); g.append(S.svg('line', { x1: x, x2: x, y1: y - 66, y2: y + 66, stroke: '#d8c7a6', 'stroke-width': 3 })); }
  g.append(S.svg('rect', { x: 905, y: y - 118, width: 62, height: 236, rx: 5, fill: 'light-dark(#1d1815,#171310)' }), S.svg('rect', { x: 918, y: y - 70, width: 9, height: 140, fill: '#fff6e6' }));
  for (let i = 0; i < 6; i++) { const s = y - 50 + i * 20; g.append(S.svg('line', { x1: -900, x2: 950, y1: s + 5, y2: s + 5, stroke: '#1d1815', opacity: 0.25, 'stroke-width': 3 }), S.svg('line', { x1: -900, x2: 950, y1: s, y2: s, stroke: i < 3 ? '#fffaf0' : '#e3ddd2', 'stroke-width': 1.6 + i * 0.5 })); }
  return g;
}
$('art').append(art());

function vHome() {
  ui.imported = null;
  const list = [...pieces.values()].sort((a, b) => (progs.get(b.id)?.last || b.created) - (progs.get(a.id)?.last || a.created) || a.id.localeCompare(b.id));
  const mine = list.filter((p) => !p.example);
  $('list').replaceChildren(
    ...(loading ? [h('p', { class: 'mut', style: 'padding-block:14px' }, 'Loading your pieces…')] : !mine.length ? [h('p', { class: 'mut', style: 'padding-block:14px' }, 'None yet. Photograph a score, or try the example first.')] : []),
    ...[...mine, ...list.filter((p) => p.example)].map((p) => {
      const { secs } = look(p), prog = progs.get(p.id) || { m: {}, j: {} }, n = secs.filter((s) => stage(prog, s) >= 5).length, wait = p.lines.filter((l) => l.state !== 'done').length;
      return h('button', { class: 'piece', type: 'button', onclick: () => go(secs.length ? 'piece' : 'check', p.id) },
        ros(p, prog), h('span', {}, h('b', {}, p.title || 'Untitled piece'), h('span', { class: 'mut' }, [p.example ? 'Example' : '', p.composer].filter(Boolean).join(', ')), h('span', { class: 'small', style: 'display:block' }, wait ? `${wait} of ${p.lines.length} lines still to read` : `${n} of ${secs.length} sections learned`)));
    }));
}
const ros = (p, prog, o) => S.rosette((look(p).secs.length ? look(p).secs : [{ name: '', id: '' }]).map((s, i) => ({ name: s.name, stage: s.ms ? stage(prog, s) : 0, joined: !!prog.j[s.id], current: o?.cur === i })), o);

/* ---------- photos ---------- */

$('shoot').onclick = () => $('cam').click();
$('choose').onclick = () => $('pick').click();
for (const id of ['cam', 'pick']) $(id).onchange = async (e) => {
  const files = [...e.target.files].slice(0, 4);
  e.target.value = '';
  if (!files.length) return;
  ui.scan ||= { pages: [] };
  ui.scan.busy = true;
  go('scan');
  for (const f of files) {
    if (ui.scan.pages.length >= 4) break;
    try { ui.scan.pages.push(await prep(await P.loadPage(f))); } catch (err) { console.warn(err); ui.scan.err = 'That image could not be opened. Try a JPEG or PNG.'; }
    if (ui.view === 'scan') render();
  }
  ui.scan.busy = false;
  if (ui.view === 'scan') render();
};
async function prep(canvas) {
  await new Promise((r) => setTimeout(r, 30));
  const f = P.findLines(canvas), t = await P.thumb(f.page);
  return { page: f.page, x0: f.x0, x1: f.x1, bands: f.bands, thumb: t.blob, url: URL.createObjectURL(t.blob) };
}

function vScan() {
  const sc = ui.scan, n = () => sc.pages.reduce((a, p) => a + p.bands.length, 0);
  const goBtn = btn('', start, 'go');
  const count = () => { goBtn.textContent = n() === 1 ? 'Read 1 line' : `Read ${n()} lines`; goBtn.disabled = !n() || sc.busy; };
  const wrap = h('section', { class: 'wrap' },
    h('h1', {}, 'Check the lines'),
    h('p', { style: 'margin-top:10px;max-width:60ch' }, 'Each box should hold one line of music, with its ledger lines and fingering numbers inside. Drag the handles to adjust.'),
    sc.err && h('p', { class: 'flag', style: 'margin-top:8px' }, sc.err),
    sc.pages.map((p, pi) => pageView(p, pi)),
    sc.busy && h('p', { class: 'mut', style: 'padding-block:20px' }, 'Straightening the photo and finding the staves…'),
    h('div', { class: 'row', style: 'margin-top:12px' }, goBtn, sc.pages.length < 4 && btn('Photograph next page', () => $('cam').click()), sc.pages.length < 4 && btn('Add images', () => $('pick').click())),
    h('p', { class: 'mut small', id: 'cutting', role: 'status', style: 'margin-top:10px' }, cap.images ? 'Reading uses your Claude plan, about one request per line.' : ''));
  sc.err = '';
  $('main').append(wrap);
  count();

  function pageView(p, pi) {
    const box = h('div', { class: 'page' }, h('img', { src: p.url, alt: `Page ${pi + 1}` }));
    let add = null; // at most B.LINES_PAGE lines a page, so a piece stays within what a backup keeps
    const draw = () => {
      if (add) add.disabled = p.bands.length >= B.LINES_PAGE;
      box.querySelectorAll('.band').forEach((b) => b.remove());
      p.bands.sort((a, b) => a.y0 - b.y0).forEach((b, i) => {
        const e = h('div', { class: 'band' }, h('b', {}, i + 1), btn('Remove', () => { p.bands.splice(p.bands.indexOf(b), 1); draw(); count(); }), h('i', { class: 'a' }), h('i', { class: 'z' }));
        const put = () => { e.style.top = b.y0 * 100 + '%'; e.style.height = (b.y1 - b.y0) * 100 + '%'; e.style.left = p.x0 * 100 + '%'; e.style.right = (1 - p.x1) * 100 + '%'; };
        e.querySelectorAll('i').forEach((k) => {
          k.onpointerdown = (ev) => { k.setPointerCapture(ev.pointerId); ev.preventDefault(); };
          k.onpointermove = (ev) => {
            if (!k.hasPointerCapture(ev.pointerId)) return;
            const r = box.getBoundingClientRect(), y = Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height));
            if (k.className === 'a') b.y0 = Math.min(y, b.y1 - 0.03); else b.y1 = Math.max(y, b.y0 + 0.03);
            put();
          };
        });
        put();
        box.append(e);
      });
    };
    draw();
    return h('div', { style: 'margin-top:16px' },
      h('div', { class: 'row' }, h('h3', { class: 'grow' }, `Page ${pi + 1}`),
        (add = btn('Add a line', () => {
          if (p.bands.length >= B.LINES_PAGE) return;
          const edges = [0, ...p.bands.flatMap((b) => [b.y0, b.y1]), 1];
          let best = [0.4, 0.55], size = -1;
          for (let i = 0; i < edges.length; i += 2) if (edges[i + 1] - edges[i] > size) { size = edges[i + 1] - edges[i]; best = [edges[i], edges[i + 1]]; }
          const mid = (best[0] + best[1]) / 2, half = Math.max(0.04, Math.min(0.08, size / 2));
          p.bands.push({ y0: Math.max(0, mid - half), y1: Math.min(1, mid + half) }); draw(); count();
        }, '', { disabled: p.bands.length >= B.LINES_PAGE })),
        btn('Rotate', async (e) => { e.target.disabled = true; sc.pages[pi] = await prep(P.turn(p.page, 90)); render(); }),
        btn('Delete', () => { sc.pages.splice(pi, 1); sc.pages.length ? render() : (ui.scan = null, go('home')); })),
      !p.bands.length && h('p', { class: 'flag' }, 'No staves found here. Add the lines by hand, or retake the photo flat and in even light.'), box);
  }

  async function start() {
    goBtn.disabled = true; sc.busy = true;
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 5), lines = [], total = n();
    const say = (t) => { const c = $('cutting'); if (c) c.textContent = t; };
    try {
      for (const [pi, p] of sc.pages.entries()) for (const b of p.bands) {
        say(`Cutting out line ${lines.length + 1} of ${total}…`);
        const s = await P.cut(p.page, p.x0, p.x1, b.y0, b.y1, b.a), l = { state: 'wait', page: pi, w: s.w, h: s.h };
        blobs.set(id + '.' + lines.length, s.blob);
        if (cap.assets) { const a = (await upload(s.blob)) || (await upload(s.blob)); if (a) l.asset = a; else loose.add(id + '.' + lines.length); }
        lines.push(l);
      }
    } catch (e) { // a band too big for this phone's memory, or a photo that can't be encoded
      console.warn('cut', e);
      for (let i = 0; i <= lines.length; i++) { blobs.delete(id + '.' + i); loose.delete(id + '.' + i); }
      if (cap.assets) for (const l of lines) if (l.asset) cap.assets.delete(l.asset).catch(() => {});
      sc.busy = false;
      sc.err = `Line ${lines.length + 1} could not be cut out of the photo. Make its box smaller or remove it, then read again.`;
      if (ui.view === 'scan') render();
      return;
    }
    if (loose.size) kick();
    const piece = { kind: 'piece', id, title: '', composer: '', tempo: 72, tuning: 'std', size: 0, order: 'start', created: Date.now(), lines };
    tops.set(id, sc.pages[0].thumb);
    sc.pages.forEach((p) => { URL.revokeObjectURL(p.url); p.page.width = 1; });
    ui.scan = null;
    fresh.add(id);
    save(piece);
    history.replaceState(null, '', '#library');
    go('check', id);
    read(piece);
  }
}

// Photo strips are uploaded so a line can be read and compared after a reload. One that didn't upload lives only in `blobs`,
// so it is said on the check view and tried again in the background while the page is open.
const loose = new Set(); // 'pieceId.lineIndex'
const upload = async (blob) => { try { return (await cap.assets.upload(blob))?.id || null; } catch (e) { console.warn('upload', e?.code); return null; } };
let retryT = 0, retries = 0;
const kick = (ms = 15000) => { if (!retryT) retryT = setTimeout(retry, ms); };
async function retry() {
  retryT = 0;
  for (const k of [...loose]) {
    const [id, li] = k.split('.'), piece = pieces.get(id), blob = blobs.get(k);
    if (!piece || !blob || !piece.lines[li] || gone.has(id)) { loose.delete(k); continue; }
    const a = await upload(blob);
    if (!a || !loose.has(k)) continue;
    loose.delete(k);
    piece.lines[li].asset = a;
    save(piece);
    lineChanged(piece, -1);
  }
  if (loose.size) kick(Math.min(120000, 15000 * 2 ** Math.min(3, ++retries)));
  else retries = 0;
}

/* ---------- MusicXML ---------- */

$('import').onclick = () => $('xmlin').click();
if (matchMedia('(pointer:coarse)').matches) $('xmlin').removeAttribute('accept'); // phones grey out file types they don't know
$('xmlin').onchange = async (e) => {
  const f = e.target.files[0], say = (t) => { $('xmlmsg').hidden = !t; $('xmlmsg').textContent = t; };
  e.target.value = '';
  if (!f) return;
  say('');
  if (f.size >= 8e6) return say('That file is too large to import: a MusicXML score is well under 8 MB.');
  let r = null;
  try { r = X.fromMusicXML(await X.readScore(await f.arrayBuffer())); } catch (err) { console.warn('import', err); if (err?.code === 'mxl') return say(err.message); }
  if (!r?.lines.length) return say(`${r?.warnings[0] || 'That file could not be opened.'} Choose a MusicXML file: .musicxml, .xml or .mxl.`);
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const piece = { kind: 'piece', id, title: r.title || f.name.replace(/\.(musicxml|xml|mxl)$/i, '').slice(0, 80), composer: r.composer, tempo: r.tempo, tuning: r.tuning, size: 0, order: 'start', created: Date.now(), lines: r.lines, ...(M.capoOf(r) && { capo: M.capoOf(r) }) };
  fresh.add(id);
  save(piece);
  ui.imported = { id, warnings: r.warnings };
  go('piece', id);
};
const fileName = (s, ext) => (s || 'Untitled piece').replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 60) + ext;
function xmlOut(piece) {
  const [dl, copy, out] = offer('MusicXML', fileName(piece.title, '.musicxml'), 'application/vnd.recordare.musicxml+xml', () => X.toMusicXML(piece), 'xmlout');
  return h('div', { style: 'margin-top:26px' }, h('div', { class: 'row' }, dl, copy), out);
}
// Download and Copy buttons for a text file, and the box that says what happened. Downloads may be blocked in the artifact's
// frame and copying may be refused, so the last resort is the text itself, selected in a box (id) to copy by hand.
function offer(what, name, type, make, id) {
  const out = h('div', { class: 'small', role: 'status', style: 'margin-top:8px' });
  const show = (text) => { const t = h('textarea', { id, rows: 6, readonly: true, spellcheck: 'false', 'aria-label': what }); t.value = text; out.replaceChildren(h('p', {}, `Copying isn’t allowed here. Select the text below, copy it and save it as ${name}.`), t); t.select(); };
  return [
    btn(`Download ${what}`, () => {
      const url = URL.createObjectURL(new Blob([make()], { type })), a = h('a', { href: url, download: name, hidden: true });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
      out.replaceChildren(h('p', { class: 'mut' }, `If no file was saved, use Copy ${what}.`));
    }),
    btn(`Copy ${what}`, async () => { const text = make(); try { await navigator.clipboard.writeText(text); out.replaceChildren(h('p', { class: 'mut' }, `Copied. Paste it into a file named ${name}.`)); } catch { show(text); } }),
    out,
  ];
}

/* ---------- backup and restore ---------- */

// Everything lives in this artifact's storage (or this browser's), so it can be taken out as one file and put back.
// Photo strips are not in the file: their asset ids are, and they show again only in this same artifact.
const keepBox = h('div', { id: 'keepbox' });
$('keep').append(h('div', { class: 'row', style: 'gap:6px 20px' }, btn('Back up everything', backUp, 'txt small'), btn('Restore from a backup', restoreForm, 'txt small')), keepBox);
if (matchMedia('(pointer:coarse)').matches) $('bakin').removeAttribute('accept');
const keepSay = (...kids) => keepBox.replaceChildren(h('div', { class: 'note', style: 'margin-top:10px' }, ...kids));
const pl = (n, one, more = one + 's') => `${n} ${n === 1 ? one : more}`;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function backUp() {
  if (loading) return keepSay(h('p', {}, 'Your pieces are still loading. Try again in a moment.'));
  const file = () => B.makeBackup(pieces.values(), progs.values()), n = file().pieces.length;
  if (!n) return keepSay(h('p', {}, 'There is nothing to back up yet. The example is always here.'));
  const [dl, copy, out] = offer('backup', `guitar-stand-backup-${day()}.json`, 'application/json', () => JSON.stringify(file()), 'bakout');
  keepSay(h('p', {}, `${pl(n, 'piece')} with ${n === 1 ? 'its' : 'their'} progress and coach notes, in one file. The photos are not in it: they come back only when the backup is restored in this same page.`),
    h('div', { class: 'row', style: 'margin-top:10px' }, dl, copy), out);
}
function restoreForm() {
  const paste = h('textarea', { id: 'bakpaste', rows: 3, spellcheck: 'false', placeholder: 'Or paste the text of a backup here', 'aria-label': 'Backup text' });
  keepSay(h('p', {}, 'Choose a backup file made with “Back up everything”. Nothing is changed until you choose how to restore it.'),
    h('div', { class: 'row', style: 'margin-top:10px' }, btn('Choose backup file', () => $('bakin').click()), btn('Cancel', () => keepBox.replaceChildren(), 'plain')),
    h('div', { style: 'margin-top:10px' }, paste), h('div', { class: 'row', style: 'margin-top:8px' }, btn('Read pasted text', () => restoreAsk(paste.value))),
    h('p', { class: 'flag', id: 'bakmsg', role: 'alert', style: 'margin-top:8px', hidden: true }));
}
$('bakin').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  if (f.size > 3e7) return restoreAsk('');
  let text = '';
  try { text = await f.text(); } catch (err) { console.warn('backup', err); }
  restoreAsk(text);
};
function restoreAsk(text) {
  const b = text.trim() ? B.readBackup(text) : { error: 'That is not a backup from this app.' };
  if (!keepBox.querySelector('#bakpaste')) restoreForm();
  const msg = $('bakmsg'), fail = (t) => { msg.hidden = false; msg.textContent = t; };
  if (b.error) return fail(b.error);
  if (!b.pieces.length) return fail(b.skipped ? 'None of the pieces in that backup could be used.' : 'That backup has no pieces in it.');
  if (loading) return fail('Your pieces are still loading. Try again in a moment.');
  const n = b.pieces.length, here = b.pieces.filter((p) => pieces.has(p.id)).length;
  keepSay(h('p', { role: 'status' }, `${pl(n, 'piece')}: ${n - here} new, ${here} already here.${b.skipped ? ` ${pl(b.skipped, 'other piece')} could not be used.` : ''}`),
    // more than this app keeps: said before anything is written, so the player can keep the copy here instead
    b.cuts.length > 0 && h('div', { id: 'bakcut', style: 'margin-top:6px' }, h('p', { class: 'flag' }, `Too long for this app, so this would be cut short:`),
      b.cuts.slice(0, 5).map((c) => h('p', { class: 'flag small' }, `${c.title || 'Untitled piece'}: ${c.what.slice(0, 4).join('; ')}${c.what.length > 4 ? `; and ${pl(c.what.length - 4, 'more place')}` : ''}.`)),
      b.cuts.length > 5 && h('p', { class: 'flag small' }, `And ${pl(b.cuts.length - 5, 'more piece')}.`)),
    h('p', { class: 'small mut', style: 'margin-top:4px' }, 'Photos come back only if the backup was made in this same page.'),
    h('div', { class: 'row', style: 'margin-top:10px' },
      here ? [btn('Add as copies', () => restore(b, true)), btn('Replace the ones already here', () => restore(b, false))] : btn(n === 1 ? 'Add it' : `Add all ${n}`, () => restore(b, true)),
      btn('Cancel', () => keepBox.replaceChildren(), 'plain')),
    here ? h('p', { class: 'small mut', style: 'margin-top:6px' }, 'Copies leave the pieces here as they are. Replacing takes the backup’s notes and settings, and keeps the progress of both, also from before a reset here. On a line whose number of measures differs, the backup’s progress is used.') : '');
}
// a title not used by any piece yet: "X (copy)", then "X (copy 2)"
const copyTitle = (t) => { const base = (t || 'Untitled piece').slice(0, 68), used = new Set([...pieces.values()].map((p) => p.title)); let n = 1, s = base + ' (copy)'; while (used.has(s)) s = `${base} (copy ${++n})`; return s; };
// Copies: a piece already here comes in beside it under a new id. Else it is overwritten and the progress of both is kept
// (progress.js restoreProg); a deleted id stays deleted (tombstones), so such a piece comes back under a new id.
function restore(b, copies) {
  let added = 0, replaced = 0;
  for (const src of b.pieces) {
    const cur = pieces.get(src.id), prog = b.progs.get(src.id);
    if (cur && !copies && !reading.get(src.id)?.busy.size) {
      const n = (l) => l?.measures?.length ?? -1, lines = Math.max(cur.lines.length, src.lines.length);
      const shifted = [...Array(lines).keys()].filter((i) => n(cur.lines[i]) !== n(src.lines[i]));
      put(cur, { ...src, rev: cur.rev }); save(cur);
      ui.undo = ui.undo.filter((u) => u.id !== src.id); moved.forEach((_, k) => k.startsWith(src.id + '.') && moved.delete(k));
      const g = progs.get(src.id);
      if (g) save(put(g, G.restoreProg(g, prog || { kind: 'prog', id: src.id, m: {}, j: {} }, shifted))); else if (prog) save(prog);
      replaced++;
      continue;
    }
    const id = cur || gone.has(src.id) ? newId() : src.id;
    fresh.add(id);
    save({ ...src, id, ...(id !== src.id && cur && { title: copyTitle(src.title) }) });
    if (prog) save({ ...prog, id });
    added++;
  }
  keepSay(h('p', { role: 'status' }, [added && `${pl(added, 'piece')} added`, replaced && `${pl(replaced, 'piece')} replaced`].filter(Boolean).join(', ') + '.'));
  if (ui.view === 'home') vHome();
}

/* ---------- reading with Claude ---------- */

const reading = new Map(), tops = new Map();
const COPY = {
  not_granted: 'Claude wasn’t allowed to read the photo. Reload the page to be asked again.', sampling_disabled: 'Claude isn’t available for this account here.', images_unavailable: 'This view can’t send photos to Claude. Open the page in Claude on the web or in the app.',
  rate_limited: 'Claude’s limit was reached. Wait a while, then continue reading.', session_expired: 'You were signed out. Sign in and continue.', invalid_json: 'The answer for this line was incomplete. Read it again.', empty_completion: 'Nothing came back for this line. Read it again.',
  refused: 'Claude declined to read this line.', image_rejected: 'This strip could not be sent.',
};
const why = (e) => (e?.code || console.warn('read', e), COPY[e?.code] || 'The connection dropped while reading. Read it again.');
const stripSrc = (piece, li) => { const b = blobs.get(piece.id + '.' + li); if (b) return (b.url ||= URL.createObjectURL(b)); return B.blobSrc(piece.lines[li].asset); };

async function read(piece, only, hint) {
  if (!cap.images) return;
  const run = reading.get(piece.id) || { busy: new Set(), ctl: new AbortController(), halt: '' };
  run.halt = '';
  reading.set(piece.id, run);
  // a line whose strip is neither on this page nor stored (it didn't upload before a reload) can't be read: skipped, the check view says why
  const todo = only != null ? [only] : piece.lines.map((l, i) => (l.state !== 'done' && !run.busy.has(i) && stripSrc(piece, i) ? i : -1)).filter((i) => i >= 0);
  const work = async () => {
    while (todo.length && !run.halt && !gone.has(piece.id)) {
      const li = todo.shift();
      run.busy.add(li); lineChanged(piece, li);
      try { await readLine(piece, li, run.ctl.signal, hint); }
      catch (e) {
        if (e?.code !== 'cancelled' && !gone.has(piece.id)) {
          if (piece.lines[li].state !== 'done') piece.lines[li].state = 'fail';
          run.err ||= {}; run.err[li] = why(e);
          if (!['invalid_json', 'empty_completion', 'refused', 'image_rejected', 'upstream_error'].includes(e?.code)) run.halt = why(e);
        }
      }
      run.busy.delete(li);
      if (gone.has(piece.id)) return; // deleted while this line was read
      save(piece);
      lineChanged(piece, li);
    }
  };
  if (only == null && todo[0] === 0) { const rest = todo.splice(1); await work(); todo.push(...rest); } // the first line carries the meter
  await Promise.all([work(), work()]);
  if (!run.busy.size) { if (!run.halt && !run.err) reading.delete(piece.id); run.idle = true; } else run.idle = false;
  lineChanged(piece, -1);
}

async function readLine(piece, li, signal, hint) {
  const src = stripSrc(piece, li);
  if (!src) throw { code: 'image_rejected' };
  const room = cap.images, first = li === 0 && !piece.title && tops.has(piece.id);
  const split = room - 1 - first >= 3 ? 3 : room >= 3 ? 2 : 0; // three larger parts where they fit, with the first page beside them for the title
  const [whole, ...parts] = [...(await P.closeUps(src, 1)), ...(split ? await P.closeUps(src, split) : [])];
  if (gone.has(piece.id) || signal?.aborted) throw { code: 'cancelled' }; // deleted while the strip loaded: no call spent
  const images = [whole, ...parts], withTop = first && room > images.length;
  if (withTop) images.push(tops.get(piece.id));
  const before = piece.lines.slice(0, li).findLast?.((l) => l.measures), time = before ? M.resolve([...piece.lines.slice(0, li)], piece.tuning).at(-1)?.time : null;
  const r = await cap.sample.json(PROMPT({ parts: parts.length, time, hint }) + (withTop ? HEADER(images.length) : ''), { images, modelTier: 'complex', signal, cache: false });
  if (gone.has(piece.id)) throw { code: 'cancelled' };
  const line = B.tidy(r);
  if (!line.measures.length) throw { code: 'empty_completion' };
  const was = piece.lines[li].measures;
  if (was) {
    const prog = progOf(piece);
    remember({ id: piece.id, li, lines: [[li, clone(piece.lines[li])]], marks: G.snap(prog, piece.notes, li) });
    moved.delete(piece.id + '.' + li);
    if (was.length !== line.measures.length) { // ids are positions: line up what can be lined up, else say so
      const fn = G.align(was, line.measures), mine = Object.keys(G.snap(prog, piece.notes, li).m).length;
      if (fn) shiftMarks(piece, li, fn, was.length);
      else if (mine) moved.set(piece.id + '.' + li, [was.length, line.measures.length]);
    }
  }
  Object.assign(piece.lines[li], line, { state: 'done', r0: B.firstReading(line, PROMPT_VERSION) }); // r0: as read, to count corrections
  if (!line.time) delete piece.lines[li].time;
  const run = reading.get(piece.id);
  if (run?.err) { delete run.err[li]; if (!Object.keys(run.err).length) run.err = null; }
  if (withTop) {
    const s = (x, n) => (typeof x === 'string' ? x.trim().slice(0, n) : '');
    piece.title ||= s(r.title, 80);
    piece.composer ||= s(r.composer, 80);
    if (r.tempo >= 20 && r.tempo <= 240) piece.tempo = Math.round(r.tempo);
    if (M.TUNINGS[r.tuning]) piece.tuning = r.tuning;
    if (Number.isInteger(r.capo) && r.capo >= 1 && r.capo <= 9) piece.capo = r.capo;
  }
}

// undo entries: { id, li, lines: [[index, line before]], marks?: progress of line li before (progress.js snap) }
const remember = (u) => { ui.undo.push(u); if (ui.undo.length > 60) ui.undo.shift(); };
// lines whose re-reading changed the measure count with no reliable mapping: 'pieceId.li' -> [before, after]
const moved = new Map();
// Move the progress, joins and coach notes of line li by fn (see progress.js); n: the line's measure count before. Unless no measure
// moved, the line gets a new layout epoch, so a copy of its progress keyed to the old layout (another device, a late snapshot, the
// journal) can't merge back in. The notes are on the piece, which the caller saves.
function shiftMarks(piece, li, fn, n) {
  if (![...Array(n).keys()].some((i) => fn(i) !== i)) return;
  const prog = progOf(piece), r = G.remap(prog, piece.notes, li, fn);
  if (piece.notes) piece.notes = r.notes;
  Object.assign(prog, { m: r.m, j: r.j, lay: G.relay(prog, li) }, r.jp && { jp: r.jp }, r.ja && { ja: r.ja });
  save(prog);
}
// rests that fill one measure of this meter
function fill(time) {
  let left = M.meter(time).len;
  const out = [];
  for (const [b, dot] of [[1, 1], [1, 0], [2, 1], [2, 0], [4, 1], [4, 0], [8, 1], [8, 0], [16, 0], [32, 0]]) {
    const t = ((M.Q * 4) / b) * (dot ? 1.5 : 1);
    while (left >= t - 1) { out.push(`r:${b}${dot ? '.' : ''}`); left -= t; }
  }
  return out.join(' ') || 'r:1';
}

/* ---------- check the reading ---------- */

let lineChanged = () => {};

function vCheck(piece) {
  const top = h('div', {}), host = h('div', {}), edit = h('div', { id: 'edit', hidden: true }), cells = [], sheets = [];
  const title = h('input', { id: 'f-title', value: piece.title, placeholder: 'Title', maxlength: String(B.CAP.title), onchange: (e) => { piece.title = e.target.value.trim(); $('where').textContent = piece.title || 'Untitled piece'; save(piece); } });
  const comp = h('input', { id: 'f-comp', value: piece.composer, maxlength: String(B.CAP.title), onchange: (e) => { piece.composer = e.target.value.trim(); save(piece); } });
  const photo = piece.lines.some((_, li) => stripSrc(piece, li));
  $('main').append(h('section', { class: 'wrap' }, h('h1', {}, photo ? 'Compare with the photo' : 'Check the notes'),
    h('p', { style: 'margin:10px 0 14px;max-width:62ch' }, photo ? 'Claude reads most notes well but not all of them, above all in dense chords. Play a line or compare it with the strip above it, and tap any note to correct it.' : 'Play a line to hear it, and tap any note to correct it.'),
    h('div', { class: 'set' }, h('label', {}, 'Title', title), h('label', {}, 'Composer', comp)), top, host), edit);

  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { const li = cells.indexOf(e.target); if (li >= 0 && !e.target.drawn) { e.target.drawn = true; sheet(li); } } }), { rootMargin: '500px' });
  let live = -1;
  cleanup = () => { io.disconnect(); lineChanged = () => {}; };

  const head = () => {
    const run = reading.get(piece.id), done = piece.lines.filter((l) => l.state === 'done').length, all = piece.lines.length, busy = run?.busy.size;
    const flags = look(piece).ms.filter((m) => m.issues.length || m.unsure).length;
    const lost = piece.lines.flatMap((l, i) => (loose.has(piece.id + '.' + i) ? [i + 1] : [])), unread = lost.filter((n) => piece.lines[n - 1].state !== 'done');
    const names = (a) => (a.length === 1 ? 'line ' + a[0] : 'lines ' + a.slice(0, -1).join(', ') + ' and ' + a.at(-1));
    top.replaceChildren(h('div', { class: 'note', style: 'margin-top:14px' },
      h('p', { role: 'status' }, busy ? `${done} of ${all} lines read. A line takes up to two minutes. Keep this page open; you can already practice the lines that are done.` : done < all ? `${done} of ${all} lines read.` : flags ? `All ${all} lines read. ${flags} ${flags === 1 ? 'measure needs' : 'measures need'} a look.` : `All ${all} lines read, and every measure adds up.`),
      run?.halt && h('p', { class: 'flag' }, run.halt), !cap.images && cap.asked && done < all && h('p', { class: 'flag' }, COPY.images_unavailable),
      lost.length > 0 && h('p', { class: 'flag', id: 'nophoto' }, `The photo of ${names(lost)} could not be stored, so it is only on this page. ${unread.length ? `Keep this page open until ${names(unread)} ${unread.length === 1 ? 'is' : 'are'} read, or photograph the page again.` : 'After a reload it can’t be compared.'} Still trying to store it.`),
      h('div', { class: 'row', style: 'margin-top:10px' }, done > 0 && btn('Start practicing', () => go('piece', piece.id), 'go'), !busy && piece.lines.some((l, i) => l.state !== 'done' && stripSrc(piece, i)) && cap.images > 0 && btn('Continue reading', () => { const r = reading.get(piece.id); if (r) r.err = null; read(piece); })),
      accuracy(piece)));
  };
  const sheet = (li) => {
    const box = cells[li].querySelector('.sheet');
    if (box) sheets[li] = S.drawScore(box, look(piece).ms.filter((m) => m.li === li), { mode: 'both', plain: true, sel: ui.sel, onNote: (n, m) => pick({ li, mi: m.mi, vi: n.vi, ti: n.ti, ni: n.ni }, n), onMeasure: (m) => pick({ li, mi: m.mi }) });
  };
  const cell = (li) => {
    const l = piece.lines[li], run = reading.get(piece.id), busy = run?.busy.has(li), ms = look(piece).ms.filter((m) => m.li === li), src = stripSrc(piece, li), e = cells[li];
    const scroll = e.querySelector('.strip')?.scrollLeft || 0;
    e.replaceChildren(
      h('div', { class: 'row' }, h('h3', { class: 'grow' }, `Line ${li + 1}`, ms.length ? h('span', { class: 'mut', style: 'font:400 15px Figtree,sans-serif' }, `  ${M.spanName(ms).toLowerCase()}`) : ''),
        ms.length > 0 && btn(live === li ? 'Stop' : 'Play', () => play(li)), cap.images > 0 && src && !busy && l.state !== 'wait' && btn('Read again', () => again(li))),
      src ? h('div', { class: 'strip', style: 'margin-top:8px' }, h('img', { src, alt: `Photo of line ${li + 1}`, onerror: (ev) => ev.target.parentNode.remove() })) : '',
      busy ? h('p', { class: 'mut', style: 'margin-top:10px', role: 'status' }, 'Reading this line…') : run?.err?.[li] ? h('p', { class: 'flag', style: 'margin-top:10px' }, run.err[li]) : !src && l.state !== 'done' && l.page != null ? h('p', { class: 'flag', style: 'margin-top:10px' }, 'The photo of this line wasn’t stored, so it can’t be read. Photograph the page again.') : l.state === 'wait' ? h('p', { class: 'mut', style: 'margin-top:10px' }, 'Waiting its turn.') : l.state === 'fail' ? h('p', { class: 'flag', style: 'margin-top:10px' }, 'This line wasn’t read.') : '',
      moved.has(piece.id + '.' + li) ? h('p', { class: 'flag', style: 'margin-top:10px' }, `This reading has ${moved.get(piece.id + '.' + li)[1]} measures where the last one had ${moved.get(piece.id + '.' + li)[0]}. Practice progress stays with the measure numbers, so on this line it may now be on other music: have a look at its sections, or undo the reading.`) : '',
      l.measures && !l.measures.length ? h('div', { class: 'row', style: 'margin-top:10px' }, h('span', { class: 'mut grow' }, 'This line has no measures.'), btn('Add measure', () => addFirst(li))) : '',
      ms.length ? h('div', { class: 'sheet', style: 'margin-top:6px' }) : '',
      ...ms.filter((m) => m.issues.length || m.unsure).map((m) => h('p', { class: 'flag' }, btn(`Measure ${m.no || 'pickup'}`, () => pick({ li, mi: m.mi }), 'txt'), ': ' + [...m.issues, ...(m.unsure ? ['hard to read in the photo'] : [])].join('; '))));
    const st = e.querySelector('.strip');
    if (st) st.scrollLeft = scroll;
    if (e.drawn) sheet(li);
  };
  const again = (li) => {
    const bad = look(piece).ms.filter((m) => m.li === li && m.issues.length).map((m) => `measure ${m.mi + 1} of the line: ${m.issues.join(', ')}`);
    const r = reading.get(piece.id); if (r?.err) delete r.err[li];
    read(piece, li, bad.length ? bad.join('; ') : '');
  };
  const play = (li) => {
    const was = live, ms = look(piece).ms.filter((m) => m.li === li);
    player.stop();
    live = -1;
    if (was >= 0) { sheets[was]?.cursor(); cells[was].querySelector('.row button').textContent = 'Play'; }
    if (was === li) return;
    live = li;
    cells[li].querySelector('.row button').textContent = 'Stop';
    player.start({ ms, bpm: piece.tempo * 0.75, shift: M.capoOf(piece), loop: false, count: false, click: () => false, onSlice: (m, s) => sheets[li]?.cursor(m, s), onRest: (m, t) => sheets[li]?.rest(m, t), onEnd: () => play(li) });
  };
  lineChanged = (p, li) => { if (p !== piece) return; if (li >= 0) { title.value ||= piece.title; comp.value ||= piece.composer; $('where').textContent = piece.title || 'Untitled piece'; piece.lines.forEach((_, i) => i >= li && (i === li || piece.lines[i].measures) && cell(i)); } head(); };

  piece.lines.forEach((l, li) => { const e = h('div', { class: 'ln' }); cells.push(e); host.append(e); cell(li); io.observe(e); });
  head();
  if (ui.jump != null) { const li = ui.jump; ui.jump = null; requestAnimationFrame(() => cells[li]?.scrollIntoView({ block: 'start' })); }

  /* correcting */
  function pick(sel) {
    const old = ui.sel;
    ui.sel = sel;
    if (old && old.li !== sel?.li) sheet(old.li);
    if (sel) {
      sheet(sel.li);
      const st = cells[sel.li].querySelector('.strip'), n = piece.lines[sel.li].measures.length;
      if (st) st.scrollTo({ left: ((sel.mi + 0.5) / n) * st.scrollWidth - st.clientWidth / 2, behavior: 'smooth' });
    }
    panel();
  }
  const meas = () => piece.lines[ui.sel.li].measures[ui.sel.mi];
  // o.to: the last line the edit touches; o.marks: it moves measures, so undo puts the line's progress back too
  const commit = (fn, o = {}) => {
    const { li } = ui.sel;
    remember({ id: piece.id, li, lines: piece.lines.slice(li, (o.to ?? li) + 1).map((l, k) => [li + k, clone(l)]), marks: o.marks ? G.snap(progOf(piece), piece.notes, li) : null });
    fn();
    save(piece);
    piece.lines.forEach((l, i) => i >= li && l.measures && (i === li || cells[i].drawn) && cell(i));
    head(); panel();
  };
  const addFirst = (li) => {
    const old = ui.sel, time = piece.lines[li].time || look(piece).ms.filter((x) => x.li < li).at(-1)?.time || '4/4';
    ui.sel = { li, mi: 0 };
    commit(() => piece.lines[li].measures.push({ v: [fill(time)] }));
    if (old && old.li !== li) sheet(old.li);
  };
  const token = (fn) => commit(() => {
    const { vi, ti, ni } = ui.sel, v = M.splitVoice(meas().v[vi]), t = M.parseToken(v[ti]), r = fn(t, t.notes[ni], v);
    if (r !== false) v[ti] = M.formatToken(t);
    meas().v[vi] = v.join(' ');
    delete meas().unsure;
  });
  const undo = () => {
    const i = ui.undo.findLastIndex((u) => u.id === piece.id);
    if (i < 0) return;
    const [u] = ui.undo.splice(i, 1), old = ui.sel;
    for (const [k, l] of u.lines) piece.lines[k] = l;
    if (u.marks) { // the line's measures move back: a new layout epoch, as in shiftMarks
      const prog = progOf(piece), r = G.unsnap(prog, piece.notes, u.li, u.marks);
      Object.assign(prog, { m: r.m, j: r.j, lay: G.relay(prog, u.li) }, r.jp && { jp: r.jp }, r.ja && { ja: r.ja });
      if (piece.notes) piece.notes = r.notes;
      save(prog);
    }
    moved.delete(piece.id + '.' + u.li);
    save(piece);
    piece.lines.forEach((l, k) => k >= u.li && l.measures && cell(k));
    // the panel stays open on the same line, so undo can be tapped again
    const n = piece.lines[u.li].measures?.length || 0;
    ui.sel = old?.li === u.li && old.mi < n ? old : { li: u.li, mi: Math.max(0, Math.min(old?.li === u.li ? old.mi : 0, n - 1)) };
    head(); pick(ui.sel);
  };
  function panel() {
    const s = ui.sel;
    edit.hidden = !s;
    if (!s) return edit.replaceChildren();
    const m = look(piece).ms.find((x) => x.li === s.li && x.mi === s.mi), can = ui.undo.some((u) => u.id === piece.id);
    const bar = (name) => h('div', { class: 'row' }, h('b', { class: 'grow' }, name), can && btn('Undo', undo), btn('Done', () => { const li = ui.sel.li; ui.sel = null; sheet(li); panel(); }, 'go'));
    if (!m) {
      if (!can || !piece.lines[s.li]) { ui.sel = null; return panel(); }
      return edit.replaceChildren(h('div', { class: 'in' }, bar(`Line ${s.li + 1}`)));
    }
    const ev = s.ti != null && m.voices.find((v) => v.vi === s.vi)?.events.find((e) => e.ti === s.ti), n = ev && ev.notes[s.ni];
    if (!n) {
      const v = [...meas().v, ''].slice(0, 4);
      edit.replaceChildren(h('div', { class: 'in' }, bar(`Measure ${m.no || 'pickup'}`),
        // an emptied voice keeps its place while a later one has notes, so the bass doesn't move up into voice 1
        ...v.map((t, i) => h('input', { id: 'v' + i, value: t, maxlength: String(B.CAP.voice), spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', 'aria-label': `Voice ${i + 1}`, placeholder: i ? 'Another voice, such as E3:2.' : 'E5:8 D5:8 C5+G4:4', onchange: (e) => commit(() => { const a = [...meas().v]; while (a.length < i) a.push(''); a[i] = e.target.value.trim(); while (a.length && !a.at(-1)) a.pop(); meas().v = a; delete meas().unsure; }) })),
        h('p', { class: 'small mut' }, 'Pitch:length, as in E5:8 or F#4:4. for dotted. + stacks a chord, r:4 is a rest, t after the length is a triplet, _ ties, @3 sets the string.'),
        h('div', { class: 'scroll' },
          h('select', { id: 'f-time', 'aria-label': 'Meter from here', style: 'width:auto', onchange: (e) => commit(() => { meas().time = e.target.value; if (s.mi === 0) piece.lines[s.li].time = e.target.value; }) }, [...new Set([m.time, '2/4', '3/4', '4/4', '2/2', '3/8', '6/8', '9/8', '12/8', '3/2', '5/4'])].map((t) => h('option', { value: t, selected: t === m.time }, t))),
          h('select', { id: 'f-key', 'aria-label': 'Key signature from here', style: 'width:auto', onchange: (e) => commit(() => { const k = +e.target.value; piece.lines.forEach((l, i) => { if (i > s.li && l.key === m.key) l.key = k; }); if (s.mi === 0) { piece.lines[s.li].key = k; delete meas().key; } else meas().key = k; }, { to: piece.lines.length - 1 }) }, Array.from({ length: 15 }, (_, i) => i - 7).map((k) => h('option', { value: String(k), selected: k === m.key }, k ? `${Math.abs(k)} ${k > 0 ? '♯' : '♭'}` : 'No ♯ or ♭'))),
          btn('Add measure after', () => commit(() => { piece.lines[s.li].measures.splice(s.mi + 1, 0, { v: [fill(m.time)] }); shiftMarks(piece, s.li, G.insertAt(s.mi + 1), piece.lines[s.li].measures.length - 1); }, { marks: true }), '', { disabled: piece.lines[s.li].measures.length >= B.MEASURES, title: piece.lines[s.li].measures.length >= B.MEASURES ? `A line holds at most ${B.MEASURES} measures` : null }),
          btn('Delete measure', () => commit(() => { piece.lines[s.li].measures.splice(s.mi, 1); shiftMarks(piece, s.li, G.deleteAt(s.mi), piece.lines[s.li].measures.length + 1); }, { marks: true })))));
      return;
    }
    const step = (d) => token((t, q) => { const i = 'CDEFGAB'.indexOf(q.step) + d; q.oct += Math.floor(i / 7); q.step = 'CDEFGAB'[(i + 7) % 7]; q.acc = ''; q.string = 0; q.finger = null; });
    const capo = M.capoOf(piece), open = M.TUNINGS[piece.tuning].midi, strings = open.map((o, i) => ({ i: i + 1, f: n.midi - o })).filter((x) => x.f >= 0 && x.f <= M.FRETS - capo);
    const tog = (label, on, fn, al) => btn(label, fn, 'tog', { 'aria-pressed': String(on), 'aria-label': al });
    edit.replaceChildren(h('div', { class: 'in' }, bar(`Measure ${m.no || 'pickup'}, ${M.pitchName(n.midi)} on string ${n.str}`),
      h('div', { class: 'scroll' }, h('span', {}, 'Pitch'), btn('↑', () => step(1), '', { 'aria-label': 'One step up' }), btn('↓', () => step(-1), '', { 'aria-label': 'One step down' }),
        ['#', 'b', 'n'].map((a) => tog({ '#': '♯', b: '♭', n: '♮' }[a], n.acc === a, () => token((t, q) => { q.acc = q.acc === a ? '' : a; q.string = 0; }), { '#': 'Sharp', b: 'Flat', n: 'Natural' }[a])),
        h('span', {}, 'String'), strings.map((x) => tog(`${x.i} (${x.f ? 'fret ' + x.f : 'open'})`, n.str === x.i, () => token((t, q) => { q.string = x.i; })))),
      h('div', { class: 'scroll' }, h('span', {}, 'Length'), [[1, 'whole'], [2, 'half'], [4, 'quarter'], [8, '8th'], [16, '16th'], [32, '32nd']].map(([b, t]) => tog(t, ev.base === b, () => token((q) => { q.base = b; }))),
        tog('dot', ev.dots > 0, () => token((t) => { t.dots = t.dots ? 0 : 1; })), tog('triplet', !!ev.tup, () => token((t) => { t.tup = t.tup ? '' : 't'; })), tog('tie', ev.tie, () => token((t) => { t.tie = !t.tie; }))),
      h('div', { class: 'scroll' },
        btn('Add note above', () => token((t, q) => { const i = 'CDEFGAB'.indexOf(q.step) + 2; t.notes.push({ step: 'CDEFGAB'[i % 7], acc: '', oct: q.oct + Math.floor(i / 7), string: 0, finger: null, rh: '' }); ui.sel = { ...s, ni: t.notes.length - 1 }; })),
        btn('Add after', () => token((t, q, v) => { v.splice(s.ti + 1, 0, M.formatToken({ ...t, tie: false, slur: false, notes: [{ ...q, string: 0, finger: null }] })); ui.sel = { ...s, ti: s.ti + 1, ni: 0 }; return false; })),
        btn('Delete note', () => token((t) => { t.notes.splice(s.ni, 1); if (!t.notes.length) t.rest = true; ui.sel = { li: s.li, mi: s.mi }; })),
        btn('Edit measure as text', () => pick({ li: s.li, mi: s.mi })))));
    if (!hush) A.pluck(n.midi + capo, null, 1);
  }
  if (ui.sel) pick(ui.sel);
}

// How many notes Claude read right, as far as the owner's corrections show: lines keep what was read in r0 (accuracy.js).
function accuracy(piece) {
  if (!piece.lines.some((l) => l.r0 && l.measures)) return '';
  const rep = R.report(piece), t = rep.total, box = h('div', { hidden: !ui.acc });
  const sentence = (c) => [`${c.right} of ${c.notes} ${c.notes === 1 ? 'note was' : 'notes were'} read right${c.pct == null ? '' : ` (${c.pct}%)`}`,
    ...[[c.pitch, 'wrong pitch', 'wrong pitches'], [c.length, 'wrong length or tie', 'wrong lengths or ties'], [c.missing, 'note missed', 'notes missed'], [c.extra, 'extra note', 'extra notes'], [c.added, 'measure missed', 'measures missed'], [c.removed, 'extra measure', 'extra measures']]
      .filter(([n]) => n).map(([n, one, more]) => `${n} ${n === 1 ? one : more}`)].join(', ');
  const [dl, copy, out] = offer('reading report', fileName(`reading ${piece.title || 'untitled'} ${day()}`, '.json'), 'application/json', () => JSON.stringify(R.report(piece), null, 1), 'repout');
  box.append(h('p', { class: 'small', style: 'margin-top:8px' }, 'This counts only what you corrected: a misread note you haven’t found yet still counts as right.'),
    ...rep.lines.filter((l) => R.fixed(l.counts)).map((l) => h('p', { class: 'small' }, `Line ${l.line}: ${sentence(l.counts)}.`)),
    rep.lines.every((l) => R.fixed(l.counts)) ? '' : h('p', { class: 'small' }, R.fixed(t) ? 'The other lines are as Claude read them.' : 'Nothing is corrected yet.'),
    h('p', { class: 'small mut', style: 'margin-top:6px' }, 'The report has what Claude read and what you made of it, line by line, to help tune the reading.'), h('div', { class: 'row', style: 'margin-top:6px' }, dl, copy), out);
  const tog = btn('Reading accuracy', () => { ui.acc = !ui.acc; box.hidden = !ui.acc; tog.setAttribute('aria-expanded', String(ui.acc)); }, 'txt small', { 'aria-expanded': String(!!ui.acc) });
  return h('div', { id: 'acc', style: 'margin-top:10px' }, R.fixed(t) && h('p', { class: 'small' }, `Your corrections so far: ${sentence(t)}.`), tog, box);
}

/* ---------- a piece ---------- */

const open = (id, t) => { ui.pr = { id, kind: t.kind, i: t.i, step: t.step }; go('practice', id); };

function vPiece(piece) {
  const { secs, ms } = look(piece), prog = progOf(piece), t = tasks(piece), first = t[0];
  if (!secs.length) return go('check', piece.id);
  const chev = () => S.svg('svg', { width: 12, height: 20, viewBox: '0 0 12 20', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, S.svg('path', { d: 'm2 3 7 7-7 7' }));
  const item = (name, sub, fn) => h('button', { class: 'task', type: 'button', onclick: fn }, h('span', {}, h('b', {}, name), h('span', { class: 'small' }, sub)), chev());
  const left = piece.lines.filter((l) => l.state !== 'done').length, flags = ms.filter((m) => m.issues.length || m.unsure).length;
  const beat = ms[0].met, unit = beat.compound ? 'dotted beats' : { 2: 'half notes', 4: 'quarter notes', 8: 'eighth notes' }[beat.d] || 'beats';
  $('main').append(
    h('section', { class: 'field' }, h('div', { class: 'wrap' },
      h('div', { class: 'rosbox' }, ros(piece, prog, { onPick: (i) => open(piece.id, { kind: 'sec', i }), cur: first.kind === 'run' ? -1 : first.i }),
        h('div', { class: 'mid' }, h('span', {}, first.kind === 'join' ? 'Join two sections' : first.kind === 'run' ? 'Whole piece' : secs[first.i].name), btn('Practice', () => open(piece.id, first)))),
      h('div', { style: 'width:100%' }, h('h1', {}, piece.title || 'Untitled piece'), piece.composer && h('p', { style: 'margin-top:6px' }, piece.composer),
        h('h2', { style: 'margin:20px 0 2px' }, 'Do this today'), t.map((x) => item(x.name, x.sub, () => open(piece.id, x)))))),
    h('section', { class: 'wrap' },
      ui.imported?.id === piece.id && ui.imported.warnings.length > 0 && h('div', { class: 'note', style: 'margin-bottom:20px' }, h('p', {}, 'Imported from MusicXML, with these changes:'), ui.imported.warnings.map((w) => h('p', { class: 'flag' }, w))),
      (left > 0 || flags > 0) && h('div', { class: 'note', style: 'margin-bottom:20px' }, h('p', {}, left ? `${left} of ${piece.lines.length} lines are not read yet.` : `${flags} ${flags === 1 ? 'measure looks' : 'measures look'} misread.`), btn(left ? 'Go to the reading' : 'Check them against the photo', () => go('check', piece.id), 'txt')),
      h('h2', {}, 'All sections'), secs.map((s, i) => item(s.name, `${status(prog, s)}. ${cap1(s.why.join(', '))}.`, () => open(piece.id, { kind: 'sec', i }))),
      h('div', { class: 'row', style: 'margin-block:16px 30px' }, btn('Play the whole piece', () => open(piece.id, { kind: 'run', i: 0 })), btn('Check or correct notes', () => go('check', piece.id))),
      h('h2', { style: 'margin-bottom:12px' }, 'Setup'),
      h('div', { class: 'set' },
        h('label', {}, `Goal tempo in ${unit}`, h('input', { id: 's-tempo', type: 'number', inputmode: 'numeric', min: '20', max: '240', value: String(piece.tempo), onchange: (e) => { const v = Math.round(+e.target.value); if (v >= 20 && v <= 240) { piece.tempo = v; save(piece); } else e.target.value = piece.tempo; } })),
        sel('Tuning', 's-tune', Object.entries(M.TUNINGS).map(([k, v]) => [k, v.name]), piece.tuning, (v) => { piece.tuning = v; }),
        sel('Capo', 's-capo', Array.from({ length: 10 }, (_, i) => [String(i), i ? `Fret ${i}` : 'None']), String(M.capoOf(piece)), (v) => { if (+v) piece.capo = +v; else delete piece.capo; }),
        sel('Section length', 's-size', [['0', 'Automatic'], ['1', '1 measure'], ['2', '2 measures'], ['4', '4 measures'], ['8', '8 measures']], String(piece.size), (v) => { piece.size = +v; }),
        sel('Learning order', 's-order', [['start', 'From the start'], ['hard', 'Hardest first']], piece.order, (v) => { piece.order = v; })),
      h('div', { style: 'margin-top:18px' }, h('p', { style: 'font-size:14px;font-weight:600' }, 'Tuning notes'), tuner(piece)),
      xmlOut(piece),
      h('div', { class: 'row', style: 'margin-top:26px' }, confirmBtn('Reset progress', 'Reset all progress?', () => { const g = progOf(piece), now = G.stamp(g, Date.now(), G.times(g)); save(put(g, { kind: 'prog', id: piece.id, m: {}, j: {}, reset: now, last: now, ...(g.lay && { lay: g.lay }) })); render(); }), !piece.example && confirmBtn('Delete piece', 'Delete for good?', () => remove(piece)))));
  function sel(name, id, opts, val, set) { return h('label', {}, name, h('select', { id, onchange: (e) => { set(e.target.value); save(piece); untune(); const y = scrollY; render(); scrollTo(0, y); } }, opts.map(([v, t]) => h('option', { value: v, selected: v === val }, t)))); }
}
// Six buttons, string 6 to 1: each plays its open string again and again until tapped again (audio.js tuneNote). No microphone
// in the artifact frame, so this is for tuning by ear. before(): called when a string starts, to stop other sound.
function tuner(piece, before, brief) {
  const capo = M.capoOf(piece), box = h('div', { class: 'tune' });
  const row = h('div', { class: 'strs' }, M.openStrings(piece.tuning).map((s) => btn(`${s.str} · ${s.name}`, (e) => {
    const b = e.currentTarget, on = b.getAttribute('aria-pressed') !== 'true';
    untune();
    A.wake(); // inside the tap: iOS only starts sound from a user gesture
    if (on) { before?.(); if (A.tuneNote(s.midi)) b.setAttribute('aria-pressed', 'true'); }
  }, 'tog', { 'aria-pressed': String(A.tuneMidi() === s.midi), 'aria-label': `String ${s.str}, ${s.name}` })));
  const say = [!brief && 'Tap a string to hear it every few seconds and tune to it by ear. Tap it again to stop.', capo && `These are the open strings without the capo: tune first, then put the capo on at fret ${capo}.`].filter(Boolean).join(' ');
  box.append(row, say && h('p', { class: 'small mut', style: 'margin-top:6px' }, say));
  return box;
}
function untune() {
  A.stopTune();
  for (const b of document.querySelectorAll('.tune button[aria-pressed=true]')) b.setAttribute('aria-pressed', 'false');
}
function confirmBtn(text, ask, fn) {
  let armed = 0;
  return btn(text, (e) => { if (armed) return fn(); armed = 1; e.target.textContent = ask; e.target.style.color = 'var(--red)'; setTimeout(() => { armed = 0; e.target.textContent = text; e.target.style.color = ''; }, 4000); });
}
async function remove(piece) {
  drop(piece.id);
  if (cap.col) { put(tomb, mergeGone(tomb, { ids: { [piece.id]: Date.now() } })); save(tomb); flush(G.GONE); } // at once, so no device brings it back
  for (const k of ['piece-' + piece.id, 'prog-' + piece.id]) {
    if (cap.col) wipe(cap.col, k).catch(() => saved('The piece could not be deleted. Try again.'));
    else { const d = local.get('docs', {}); delete d[k]; local.set('docs', d); }
  }
  const used = new Set([...pieces.values()].flatMap((p) => p.lines.map((l) => l.asset))); // a copy restored from a backup shares the photos
  if (cap.assets) for (const l of piece.lines) if (l.asset && !used.has(l.asset)) cap.assets.delete(l.asset).catch(() => {});
  go('home');
}

/* ---------- practice ---------- */

const prefs = { mode: 'both', click: true, count: true, board: true, sound: 'concert', ...local.get('prefs', {}) };
const keep = () => local.set('prefs', prefs);
prefs.sound = A.setSound(prefs.sound);
(window.requestIdleCallback || setTimeout)(() => A.load()); // the recorded guitar, before the first note is asked for

const SOUNDS = {
  concert: ['Concert', 'A classical guitar, recorded.'],
  warm: ['Warm', 'The same guitar, played softly over the fingerboard.'],
  bright: ['Bright', 'The same guitar, played with the nail near the bridge.'],
  synth: ['Synth', 'A computed string, no recording.'],
};
// The four sounds to choose from, kept on this device. A tap plays a chord in it, or changes the sound of what is playing.
function soundPicker() {
  const say = h('p', { class: 'small mut', 'aria-live': 'polite', style: 'margin-top:6px' }, SOUNDS[prefs.sound][1]);
  const pick = async (v) => {
    prefs.sound = A.setSound(v); keep();
    untune();
    A.wake(); // inside the tap: iOS only starts sound from a user gesture
    say.textContent = SOUNDS[v][1];
    const ok = v === 'synth' || (await A.load());
    if (prefs.sound !== v || !say.isConnected) return; // another one was tapped, or the panel is closed
    if (!ok) say.textContent = 'The recorded guitar could not be loaded, so you hear Synth. Tap again to retry.';
    if (!player.playing) A.trySound();
  };
  return h('div', { class: 'sounds' }, seg(Object.entries(SOUNDS).map(([v, [name]]) => [v, name]), prefs.sound, pick, 'Sound'), say);
}

function vPractice(piece) {
  const { secs, ms: all } = look(piece), prog = progOf(piece), pr = ui.pr;
  pr.i = Math.min(pr.i, secs.length - 1);
  const sec = secs[pr.i], isSec = pr.kind === 'sec', isJoin = pr.kind === 'join' && pr.i > 0, run = !isSec && !isJoin;
  const ms = isSec ? sec.ms : isJoin ? [...secs[pr.i - 1].ms, ...sec.ms] : all, capo = M.capoOf(piece);
  const order = run ? M.unroll(ms) : ms; // the whole piece plays its repeats, sections and joins stay as written; `at` is the place in this order
  const flat = order.flatMap((m) => m.slices.map((s) => ({ m, s })));
  const st = isSec ? stage(prog, sec) : 4, skip = (k) => (k === 2 && !sec.multi ? 3 : k);
  let step = isSec ? skip(pr.step ?? Math.min(st, 4)) : isJoin ? 4 : 0;
  let pct = isJoin ? prog.jp?.[sec.id] || 70 : run ? 100 : 0, clean = 0, at = -1, part = 'all', msg = '', score, fin = false, glided = -1;
  const top = Math.min(...ms.flatMap((m) => m.voices.map((v) => v.vi))), quiet = (vi) => (part === 'mel' ? vi !== top : part === 'bass' ? vi === top : false);

  const say = h('p', { class: 'say', 'aria-live': 'polite' }), steps = h('div', { class: 'steps' }), sheet = h('div', { class: 'sheet' }), act = h('div', { class: 'row' }), board = h('div', { id: 'board', hidden: !prefs.board });
  const strip = h('div', {}), tune = h('div', {}), sounds = h('div', {}), range = S.fretRange(ms);
  const playB = btn('', toggle, 'go play'), tempo = h('div', { id: 'tempo', 'aria-live': 'off' });
  const clickB = btn('Click', () => { prefs.click = !prefs.click; keep(); clickB.setAttribute('aria-pressed', prefs.click); }, 'tog', { 'aria-pressed': String(prefs.click) });
  const countB = btn('Count-in', () => { prefs.count = !prefs.count; keep(); countB.setAttribute('aria-pressed', prefs.count); if (player.playing) { toggle(); toggle(); } }, 'tog', { 'aria-pressed': String(prefs.count) });
  const bar = h('div', { id: 'bar' }, h('div', { class: 'in' }, board, act, h('div', { class: 'row' }, playB, btn('−', () => speed(-5), 'pm', { 'aria-label': 'Slower' }), tempo, btn('+', () => speed(5), 'pm', { 'aria-label': 'Faster' }), clickB, countB)));
  const move = (d) => { const i = pr.i + d; if (secs[i]) { player.stop(); untune(); ui.tune = false; ui.pr = { id: piece.id, kind: 'sec', i }; render(); scrollTo(0, 0); } };
  const photo = [...new Set(ms.map((m) => m.li))].filter((li) => stripSrc(piece, li));
  // the tuning strings, open while ui.tune is set: a redraw (a change from another device) keeps them open and the note sounding
  const tunePanel = () => tune.replaceChildren(...(ui.tune ? [h('div', { style: 'margin-bottom:10px' }, tuner(piece, () => { if (player.playing) toggle(); }, true))] : []));
  tunePanel();
  const soundPanel = () => sounds.replaceChildren(...(ui.sound ? [h('div', { style: 'margin-bottom:10px' }, soundPicker())] : []));
  soundPanel();

  $('main').append(h('section', { class: 'wrap', style: 'padding-block:12px 20px' },
    h('div', { class: 'row', style: 'flex-wrap:nowrap' }, h('h2', { class: 'grow' }, isSec ? sec.name : isJoin ? 'Join ' + M.spanName(ms).toLowerCase() : 'Whole piece'),
      isSec && btn('‹', () => move(-1), 'pm', { 'aria-label': 'Previous section', disabled: pr.i === 0 }), isSec && btn('›', () => move(1), 'pm', { 'aria-label': 'Next section', disabled: pr.i === secs.length - 1 })),
    isSec && steps, say,
    h('div', { class: 'row', id: 'views', style: 'margin-block:10px 6px' }, seg([['both', 'Both'], ['staff', 'Staff'], ['tab', 'Tab']], prefs.mode, (v) => { prefs.mode = v; keep(); draw(); }, 'Show'),
      photo.length > 0 && btn('Photo', (e) => { const on = !strip.childElementCount; e.target.setAttribute('aria-pressed', on); strip.replaceChildren(...(on ? photo.map((li) => h('div', { class: 'strip', style: 'margin-bottom:8px' }, h('img', { src: stripSrc(piece, li), alt: 'Photo of the score' }))) : [])); }, 'tog', { 'aria-pressed': 'false' }),
      btn('Fretboard', (e) => { prefs.board = !prefs.board; keep(); board.hidden = !prefs.board; e.target.setAttribute('aria-pressed', prefs.board); show(); }, 'tog', { 'aria-pressed': String(prefs.board) }),
      btn('Tune', (e) => { ui.tune = !tune.childElementCount; e.target.setAttribute('aria-pressed', ui.tune); untune(); tunePanel(); }, 'tog', { 'aria-pressed': String(!!ui.tune) }),
      btn('Sound', (e) => { ui.sound = !ui.sound; e.target.setAttribute('aria-pressed', ui.sound); untune(); soundPanel(); }, 'tog', { 'aria-pressed': String(!!ui.sound) })),
    tune, sounds, strip, sheet,
    h('p', { style: 'margin-top:6px' }, btn('Something wrong? Correct a note', () => { ui.jump = ms[0].li; go('check', piece.id); }, 'txt small')),
    coach(piece, sec, ms, () => Math.round((piece.tempo * pct) / 100))), bar);

  const TEXT = [
    'Play it at full tempo and follow the score. Listen for where the melody goes and which notes keep ringing.',
    `Place one note at a time, without rhythm. Filled dots are now, dashed ones are next.${isSec && sec.why[0] !== 'stays in one position' ? ' Look out for: ' + sec.why.join(', ') + '.' : ''}`,
    'Loop the melody alone, then the bass alone. Then play one while you hear the other.',
    'Loop at half tempo with the click. Three clean passes in a row and you move on.',
    isJoin ? 'Play both sections without stopping at the join. Clean passes bring it up to tempo.' : st >= 5 ? 'One clean pass at full tempo keeps it fresh. After a slip, it comes back sooner.' : 'Every clean pass adds 10%. After a slip, take 10% off and try again.',
  ];
  const BASE = [100, 50, 60, 50, 0];

  function setStep(k, note = '') {
    player.stop();
    step = skip(k); clean = 0; at = -1; part = 'all'; msg = note; fin = false;
    if (isSec) pct = step === 4 ? (st >= 5 ? 100 : rec(prog, sec).p || 60) : BASE[step];
    pr.step = step;
    paint(); draw(); show();
  }
  function finish(k) { // step k done
    if (isSec && stage(prog, sec) < k + 1) mark(piece, sec, { s: k + 1 });
    if (k === 1 && !sec.multi && stage(prog, sec) < 3) mark(piece, sec, { s: 3 });
    setStep(k + 1);
    scrollTo({ top: 0, behavior: 'smooth' });
  }
  function rate(ok) {
    if (step === 3) {
      clean = ok ? clean + 1 : 0;
      msg = ok ? '' : pct > 40 ? 'Slow it down until it stops slipping, then count to three again.' : 'Isolate the two notes around the slip, then loop again.';
      if (clean >= 3) return finish(3);
      return paint();
    }
    const was = pct;
    if (ok && pct >= 100) return done();
    pct = Math.max(40, Math.min(100, pct + (ok ? 10 : -10)));
    if (isJoin) joinMark(prog, sec.id, { jp: { ...prog.jp, [sec.id]: pct } });
    else if (isSec) mark(piece, sec, stage(prog, sec) >= 5 && !ok ? { s: 4, p: pct, i: 1 } : { p: pct });
    player.setTempo((piece.tempo * pct) / 100);
    msg = ok ? (pct === 100 ? 'Full tempo. One clean pass and it is learned.' : '') : was === pct ? 'Go back to the slow step for a few passes.' : '';
    paint();
  }
  function done() {
    player.stop(); fin = true; // nothing is rated now until a step is chosen again
    if (isJoin) joinMark(prog, sec.id, { j: { ...prog.j, [sec.id]: 1 } });
    else { const i = st >= 5 ? Math.min(60, Math.round((rec(prog, sec).i || 1) * 2.2)) : 1; mark(piece, sec, { s: 5, p: 100, i, d: day(i) }); }
    const next = tasks(piece).find((t) => !(t.kind === pr.kind && t.i === pr.i));
    say.textContent = isJoin ? 'Joined. These sections now count as one stretch.' : `Learned. It comes back for a refresh ${dayName(rec(prog, sec).d)}.`;
    if (isSec) marks();
    act.replaceChildren(h('button', { type: 'button', class: 'grow', onclick: () => go('piece', piece.id) }, 'Back to the piece'), next ? h('button', { type: 'button', class: 'go grow', onclick: () => { untune(); ui.tune = false; ui.pr = { id: piece.id, kind: next.kind, i: next.i }; render(); scrollTo(0, 0); } }, next.name) : '');
  }
  function marks() {
    const s = stage(prog, sec);
    steps.replaceChildren(...STEPS.map((n, k) => (k === 2 && !sec.multi ? null : h('button', { type: 'button', class: s > k ? 'did' : '', 'aria-current': k === step ? 'step' : null, onclick: () => setStep(k) }, n))).filter(Boolean));
  }
  function paint() {
    say.textContent = msg || (run ? `Play through, or use it as an accompanist.${order.length > ms.length ? ' Repeats are played twice, with their endings.' : ''}` : TEXT[step]);
    if (isSec) marks();
    tempo.replaceChildren(h('b', {}, `${Math.round((piece.tempo * pct) / 100)}`), `${pct}%`);
    playB.setAttribute('aria-label', player.playing ? 'Stop' : 'Play');
    playB.replaceChildren(S.svg('svg', { width: 22, height: 22, viewBox: '0 0 22 22', fill: 'currentColor' }, S.svg('path', { d: player.playing ? 'M4 4h14v14H4z' : 'M5 2.5 19 11 5 19.5z' })));
    const wide = (t, f, c = '', at) => btn(t, f, c + ' grow', at);
    const a = [];
    if (isSec && step === 0) a.push(wide('I know how it goes', () => finish(0)));
    if (isSec && step === 1) a.push(btn('Back', () => walk(-1), '', { disabled: at <= 0 }), at >= flat.length - 1 ? wide('All notes found', () => finish(1), 'go') : wide(at < 0 ? 'First note' : `Next note (${at + 1} of ${flat.length})`, () => walk(1), 'go'));
    if (isSec && step === 2) a.push(seg([['mel', 'Melody'], ['bass', 'Bass'], ['all', 'Both']], part, (v) => { part = v; draw(); paint(); if (at >= 0) show(); }, 'Voices'), wide('Both are secure', () => finish(2)));
    if (step === 3) a.push(h('span', { class: 'dots', role: 'img', 'aria-label': `${clean} of 3 clean passes` }, [0, 1, 2].map((i) => h('i', { class: i < clean ? 'f' : '' }))));
    if (step >= 3) a.push(wide('Slip', () => rate(false)), wide('Clean', () => rate(true), 'go'));
    act.replaceChildren(...a);
    act.hidden = !a.length;
  }
  function draw() { score = S.drawScore(sheet, ms, { mode: prefs.mode, quiet }); score.row = follow; if (at >= 0) score.cursor(flat[at].m, flat[at].s); }
  // Keeps the row with the cursor in sight, and the next one too where both fit, so the cursor doesn't have to wait for the page
  // at the end of a row. The page glides once per row; while playing, a row out of sight (back to the start of a loop) is jumped to.
  function follow(row, y, height, rows) {
    const a = sheet.getBoundingClientRect().top + y, b = a + height, floor = getComputedStyle(bar).position === 'sticky' ? bar.getBoundingClientRect().top : innerHeight;
    const lost = a < 4 || b > floor;
    if (!lost && (row === glided || row === rows - 1 || b + height <= floor)) return;
    glided = row;
    scrollBy({ top: a - Math.max(6, Math.min(60, floor - 2 * height - 4)), behavior: lost && player.playing ? 'instant' : 'smooth' });
  }
  function show() {
    if (!prefs.board) return;
    const c = flat[at], n = flat[at + 1] || (player.playing ? flat[0] : null), f = (s) => s && { ...s, notes: s.notes.filter((q) => !quiet(q.vi)) };
    S.drawBoard(board, range, f(c?.s), at < 0 ? f(flat[0]?.s) : f(n?.s), capo);
  }
  function walk(d) {
    player.stop();
    at = Math.max(0, Math.min(flat.length - 1, at + d));
    const { m, s } = flat[at];
    for (const n of s.notes) if (!A.held(n, ms)) A.pluck(n.midi + capo, null, 1.4, 0.5);
    score.cursor(m, s); show(); paint();
  }
  function speed(d) { pct = Math.max(25, Math.min(130, pct + d)); player.setTempo((piece.tempo * pct) / 100); if (isSec && step === 4 && st < 5) mark(piece, sec, { p: Math.min(100, pct) }); paint(); }
  const counted = () => { if (tempo.textContent.endsWith('in')) tempo.replaceChildren(h('b', {}, `${Math.round((piece.tempo * pct) / 100)}`), `${pct}%`); }; // the count-in is over
  function toggle() {
    if (player.playing) { player.stop(); paint(); return; }
    untune();
    const loop = step >= 2 && !run;
    const ok = player.start({
      ms: order, bpm: (piece.tempo * pct) / 100, shift: capo, loop, count: prefs.count, countEvery: prefs.count && loop, click: () => prefs.click, voices: (vi) => !quiet(vi),
      onCount: (n) => { tempo.replaceChildren(h('b', {}, n), 'count-in'); },
      onSlice: (m, s, k) => { at = k; score.cursor(m, s); show(); counted(); },
      onRest: (m, t) => { score.rest(m, t); counted(); },
      onEnd: () => { at = -1; score.cursor(); show(); paint(); },
    });
    if (!ok) say.textContent = 'This browser can’t play sound here.';
    paint();
  }

  const key = (e) => { // also what Bluetooth page-turn pedals send
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.metaKey || e.ctrlKey) return;
    const fwd = ['ArrowRight', 'PageDown'].includes(e.key), rev = ['ArrowLeft', 'PageUp'].includes(e.key);
    if (e.key === ' ') { if (e.target.matches('button:focus-visible')) return; e.preventDefault(); toggle(); }
    else if (fwd || rev) {
      if (step === 1 && isSec) { e.preventDefault(); at >= flat.length - 1 && fwd ? finish(1) : walk(fwd ? 1 : -1); }
      else if (step >= 3 && !fin && act.childElementCount) { e.preventDefault(); rate(fwd); }
    }
  };
  let w = sheet.clientWidth;
  const ro = new ResizeObserver(() => { if (Math.abs(sheet.clientWidth - w) > 4) { w = sheet.clientWidth; draw(); show(); } });
  ro.observe(sheet);
  addEventListener('keydown', key);
  cleanup = () => { player.stop(); asking?.abort(); removeEventListener('keydown', key); ro.disconnect(); };
  isSec ? setStep(step) : (paint(), draw(), show());
}

/* ---------- coach ---------- */

let asking = null; // the coach request in flight

function coach(piece, sec, ms, bpm) {
  if (cap.asked && !cap.sample) return '';
  const out = h('div', {}), box = h('textarea', { id: 'ask', rows: 2, maxlength: String(B.CAP.q), placeholder: 'How do I prepare the shift in this measure?', 'aria-label': 'Your question' }), id = sec ? ms[0].id + '-' + ms.at(-1).id : 'all';
  const show = (a) => h('div', { class: 'ans' }, h('b', {}, a.q), h('span', {}, a.a));
  const past = () => (piece.notes?.[id] || []);
  past().forEach((a) => out.append(show(a)));
  const ask = async (q) => {
    if (!q.trim() || asking) return;
    if (!cap.sample) { out.prepend(h('p', { class: 'flag' }, 'Claude isn’t ready yet. Try again in a moment.')); return; }
    const ctl = asking = new AbortController(); // aborted when the view goes away or the piece is deleted
    const text = h('span', {}, 'Thinking…'), stop = btn('Stop', () => ctl.abort(), 'txt small'), e = h('div', { class: 'ans' }, h('b', {}, q), text, ' ', stop);
    out.prepend(e);
    try {
      const { text: a } = await cap.sample(coachPrompt({ piece, ms, bpm: bpm(), q, past: past().slice(0, 3), tuning: M.TUNINGS[piece.tuning].name, capo: M.capoOf(piece) }), { signal: ctl.signal, cache: false, onText: ({ text: t }) => { text.textContent = t; } });
      if (ctl.signal.aborted || gone.has(piece.id)) throw { code: 'cancelled' };
      text.textContent = a;
      piece.notes = { ...piece.notes, [id]: [{ q: q.slice(0, B.CAP.q), a: a.slice(0, B.CAP.a) }, ...past()].slice(0, B.CAP.asked) };
      save(piece);
      if (box.value.trim() === q) box.value = '';
    } catch (err) {
      if (err?.text) text.textContent = err.text;
      else if (err?.code === 'cancelled') e.remove();
      else text.textContent = { not_granted: 'Claude wasn’t allowed to answer here.', rate_limited: 'Claude’s limit was reached. Try again later.' }[err?.code] || 'No answer came back. Try again.';
    }
    if (asking === ctl) asking = null;
    stop.remove();
  };
  return h('div', { style: 'margin-top:26px' }, h('h3', {}, 'Ask the coach'),
    h('div', { class: 'row', style: 'margin-block:10px' }, ['What is hard here?', 'Suggest a right-hand fingering', 'How should it sound?', 'Help me memorize it'].map((q) => btn(q, () => ask(q)))),
    h('div', { class: 'row', style: 'flex-wrap:nowrap;align-items:end' }, box, btn('Ask', () => ask(box.value.trim()), 'go')), out);
}

/* ---------- start ---------- */

const start = (d) => { if (d?.pr) ui.pr = d.pr; connect(); route(); };
window.claude?.hot?.snapshot?.(() => ({ pr: ui.pr }));
if (window.claude?.hot?.ready) window.claude.hot.ready(start); else start(window.claude?.hot?.data ?? {});
