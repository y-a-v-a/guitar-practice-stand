// MusicXML 4.0 out and in. Pure, no DOM, so it runs in node for the tests (readScore needs DecompressionStream for .mxl).
// Octaves: export writes a G clef with <clef-octave-change>-1</clef-octave-change>, so <pitch> is the sounding pitch, one
// octave below the token, which is as written. That is how MuseScore, Finale and Dorico write guitar, and it lands on the
// same staff position. Import reads that, a plain G clef with <transpose><octave-change>-1 (pitch as written), and a plain
// G clef without either (taken as written, unless notes then fall below the guitar). Other clefs are taken as sounding.
import * as M from './music.js';

const T = M.Q * 4; // ticks per quarter here, so every token length down to a double-dotted 64th septuplet is whole
const TUP = { t: [3, 2], t3: [3, 2], t5: [5, 4], t6: [6, 4], t7: [7, 4] };
const TUPS = { '3:2': 't', '5:4': 't5', '6:4': 't6', '7:4': 't7' };
const TYPE = { 1: 'whole', 2: 'half', 4: 'quarter', 8: 'eighth', 16: '16th', 32: '32nd', 64: '64th' };
const BASE = Object.fromEntries(Object.entries(TYPE).map(([b, t]) => [t, +b]));
const ACC = { '#': 'sharp', b: 'flat', n: 'natural', '##': 'double-sharp', x: 'double-sharp', bb: 'flat-flat' };
const FROM_ACC = { sharp: '#', flat: 'b', natural: 'n', 'double-sharp': '##', 'sharp-sharp': '##', 'flat-flat': 'bb', 'natural-sharp': '#', 'natural-flat': 'b' };
const SIGN = { '-2': 'bb', '-1': 'b', 0: 'n', 1: '#', 2: '##' };
const SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const len = (b, dots, tup) => Math.round(((4 * T) / b) * [1, 1.5, 1.75][dots] * (tup ? TUP[tup][1] / TUP[tup][0] : 1));
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
// XML 1.0 can't hold most control characters or half a surrogate pair, even escaped: they are left out
const esc = (s) => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
  .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
const el = (name, at, ...kids) => {
  const a = Object.entries(at || {}).filter(([, v]) => v != null && v !== false).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
  const k = kids.flat(Infinity).filter((x) => typeof x === 'string' && x);
  return k.length ? `<${name}${a}>${k.join('')}</${name}>` : `<${name}${a}/>`;
};
const tx = (name, s, at) => el(name, at, esc(s));

/* ---------- export ---------- */

export function toMusicXML(piece) {
  const ms = M.resolve(piece.lines || [], piece.tuning);
  let g = T;
  const big = (x) => Math.round((x * T) / M.Q);
  for (const m of ms) { g = gcd(g, big(m.len)); for (const v of m.voices) for (const e of v.events) g = gcd(g, len(e.base, e.dots, e.tup)); }
  const d = (x) => Math.round(x / g), ties = {}, slurs = {}, body = [];
  const met = ms[0]?.met || M.meter('4/4'), beat = met.beat / M.Q, unit = { 4: 'whole', 2: 'half', 1: 'quarter', 0.5: 'eighth', 0.25: '16th' };
  const bu = unit[beat] ? [unit[beat], false] : unit[beat / 1.5] ? [unit[beat / 1.5], true] : ['quarter', false];
  const tempo = Math.round(piece.tempo) || 72, open = (M.TUNINGS[piece.tuning] || M.TUNINGS.std).midi, retuned = !!piece.tuning && piece.tuning !== 'std', capo = M.capoOf(piece);

  const note = (e, vi, grace, tuplet) => {
    const ticks = len(e.base, e.dots, e.tup), tm = e.tup && el('time-modification', null, tx('actual-notes', TUP[e.tup][0]), tx('normal-notes', TUP[e.tup][1]));
    const tail = [tx('voice', vi + 1), tx('type', TYPE[e.base]), Array(e.dots).fill('<dot/>')];
    const sl = slurs[vi] ||= { open: 0, n: 0 };
    if (e.rest && !grace) ties[vi] = new Set();
    if (e.rest) return [el('note', e.space ? { 'print-object': 'no' } : null, '<rest/>', tx('duration', d(ticks)), tail, tm, tuplet && el('notations', null, tuplet))];
    const was = ties[vi] || new Set(), stopS = sl.open, startS = e.slur ? vi * 2 + (sl.n % 2) + 1 : 0;
    if (stopS) sl.open = 0;
    if (startS) { sl.open = startS; sl.n++; }
    if (!grace) ties[vi] = e.tie ? new Set(e.notes.map((n) => n.midi)) : new Set();
    return e.notes.map((n, k) => {
      const stop = !grace && was.has(n.midi), start = !grace && e.tie;
      const tech = [n.string && tx('string', n.string), n.finger != null && tx('fingering', n.finger), n.rh && tx('pluck', n.rh)].filter(Boolean);
      const nots = [stop && '<tied type="stop"/>', start && '<tied type="start"/>', !k && stopS && el('slur', { type: 'stop', number: stopS }), !k && startS && el('slur', { type: 'start', number: startS }), !k && tuplet, tech.length && el('technical', null, tech)];
      return el('note', null, grace && '<grace/>', k > 0 && '<chord/>', el('pitch', null, tx('step', n.step), n.alter && tx('alter', n.alter), tx('octave', n.oct - 1)),
        !grace && tx('duration', d(ticks)), stop && '<tie type="stop"/>', start && '<tie type="start"/>', tail, n.acc && ACC[n.acc] && tx('accidental', ACC[n.acc]), tm, nots.some(Boolean) && el('notations', null, nots));
    });
  };

  ms.forEach((m, i) => {
    const prev = ms[i - 1], next = ms[i + 1], x = [];
    if (i && m.mi === 0) x.push('<print new-system="yes"/>');
    const fwd = m.bar === '|:' || m.bar === '|:|' || prev?.bar === ':|:', endStart = m.end && prev?.end !== m.end;
    if (fwd || endStart) x.push(el('barline', { location: 'left' }, fwd && tx('bar-style', 'heavy-light'), endStart && tx('ending', m.end + '.', { number: m.end, type: 'start' }), fwd && '<repeat direction="forward"/>'));
    const nk = !i || m.key !== prev.key, nt = !i || m.time !== prev.time; // resolve's showKey is false when the change comes with a new line
    if (nk || nt) x.push(el('attributes', null, !i && tx('divisions', T / g), nk && el('key', null, tx('fifths', m.key)), nt && el('time', null, tx('beats', m.met.n), tx('beat-type', m.met.d)),
      !i && el('clef', null, tx('sign', 'G'), tx('line', 2), tx('clef-octave-change', -1)),
      !i && (retuned || capo) && el('staff-details', null, retuned && tx('staff-lines', 5), retuned && open.map((_, s) => { const p = open[5 - s]; return el('staff-tuning', { line: s + 1 }, tx('tuning-step', NAMES[p % 12][0]), NAMES[p % 12][1] && tx('tuning-alter', 1), tx('tuning-octave', Math.floor(p / 12) - 1)); }), capo && tx('capo', capo))));
    if (!i) x.push(el('direction', { placement: 'above' }, el('direction-type', null, el('metronome', null, tx('beat-unit', bu[0]), bu[1] && '<beat-unit-dot/>', tx('per-minute', tempo))), el('sound', { tempo: +(tempo * beat).toFixed(2) })));
    if (m.pos) x.push(el('direction', { placement: 'above' }, el('direction-type', null, tx('words', m.pos))));
    let at = 0;
    for (const v of m.voices) {
      if (at) x.push(el('backup', null, tx('duration', d(at))));
      let t = 0, group = null;
      v.events.forEach((e, k) => {
        for (const gr of e.graces) x.push(...note(gr, v.vi, true));
        let tuplet = null;
        if (e.tup) {
          if (!group) { group = TUP[e.tup][1] * len(e.base, 0, ''); tuplet = '<tuplet type="start"/>'; }
          group -= len(e.base, e.dots, e.tup);
          if (group <= 0 || v.events[k + 1]?.tup !== e.tup) { tuplet = tuplet ? null : '<tuplet type="stop"/>'; group = null; }
        } else group = null;
        x.push(...note(e, v.vi, false, tuplet));
        t += len(e.base, e.dots, e.tup);
      });
      at = t;
    }
    if (!m.voices.length) x.push(el('note', null, el('rest', { measure: 'yes' }), tx('duration', d(big(m.len))), tx('voice', 1)));
    const back = [':|', ':|:', '|:|'].includes(m.bar), endStop = m.end && next?.end !== m.end, style = back || m.bar === '|]' ? 'light-heavy' : m.bar === '||' ? 'light-light' : null;
    if (style || endStop) x.push(el('barline', { location: 'right' }, style && tx('bar-style', style), endStop && el('ending', { number: m.end, type: m.end === 1 || back ? 'stop' : 'discontinue' }), back && '<repeat direction="backward"/>'));
    const late = m.split === 2; // the second half of a measure split by a repeat: not counted, like a pickup
    body.push(`<measure number="${m.pickup ? 0 : late ? m.no + 'X' : m.no}"${m.pickup || late ? ' implicit="yes"' : ''}>\n${x.join('\n')}\n</measure>`);
  });

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="4.0">',
    piece.title && el('work', null, tx('work-title', piece.title)),
    el('identification', null, piece.composer && tx('creator', piece.composer, { type: 'composer' }), el('encoding', null, tx('software', 'Guitar practice stand'))),
    el('part-list', null, el('score-part', { id: 'P1' }, tx('part-name', 'Classical Guitar'), el('score-instrument', { id: 'P1-I1' }, tx('instrument-name', 'Classical Guitar')), el('midi-instrument', { id: 'P1-I1' }, tx('midi-channel', 1), tx('midi-program', 25)))),
    '<part id="P1">', ...body, '</part>', '</score-partwise>', '',
  ].filter(Boolean).join('\n');
}

/* ---------- a small tolerant XML reader ---------- */

const decode = (s) => s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (all, e) => {
  if (e[0] !== '#') return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }[e] ?? all;
  try { return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)); } catch { return all; }
});
const local = (n) => n.slice(n.indexOf(':') + 1);
const space = (c) => c === ' ' || c === '\n' || c === '\t' || c === '\r';
const DEPTH = 64; // MusicXML nests about eight deep; deeper elements are kept, but at this depth (root.deep says so)

// One pass forward with a cursor, every search an indexOf from the cursor, so no input takes longer than linear time:
// what is cut off at the end (a tag, comment or quote never closed) ends the document there.
export function parseXML(text) {
  const s = String(text), n = s.length, root = { n: '#root', a: {}, c: [], t: '' }, stack = [root];
  const lastQ = { '"': s.lastIndexOf('"'), "'": s.lastIndexOf("'") }; // a quote after these has no partner
  const to = (x, from) => { const j = s.indexOf(x, from); return j < 0 ? n : j; };
  for (let i = 0; i < n;) {
    const top = stack[stack.length - 1];
    if (s[i] !== '<') { const j = to('<', i); top.t += decode(s.slice(i, j)); i = j; continue; }
    if (s.startsWith('<!--', i)) { i = to('-->', i + 4) + 3; continue; }
    if (s.startsWith('<![CDATA[', i)) { const j = to(']]>', i + 9); top.t += s.slice(i + 9, j); i = j + 3; continue; }
    if (s.startsWith('<?', i)) { i = to('?>', i + 2) + 2; continue; }
    if (s.startsWith('<!', i)) { // a DOCTYPE, its internal subset in [ ] skipped whole, or another declaration
      let j = i + 2;
      while (j < n && s[j] !== '>' && s[j] !== '[') j++;
      if (s[j] === '[') { // to its ], past comments, processing instructions and quoted strings, which may hold ] or >
        for (j++; j < n && s[j] !== ']';) {
          const c = s[j];
          if (c === '<' && s.startsWith('<!--', j)) j = to('-->', j + 4) + 3;
          else if (c === '<' && s[j + 1] === '?') j = to('?>', j + 2) + 2;
          else if ((c === '"' || c === "'") && j < lastQ[c]) j = s.indexOf(c, j + 1) + 1;
          else j++;
        }
        j = to('>', j);
      }
      i = j + 1;
      continue;
    }
    if (s[i + 1] === '/') {
      const j = to('>', i + 2);
      if (j === n) break;
      const body = s.slice(i + 2, j).trim(), name = local(body.slice(0, body.search(/\s|$/)));
      const at = stack.findLastIndex((x) => x.n === name); // the stack is at most DEPTH deep
      if (at > 0) stack.length = at;
      i = j + 1;
      continue;
    }
    let j = i + 1;
    while (j < n && !space(s[j]) && s[j] !== '/' && s[j] !== '>') j++;
    if (j === i + 1) { i++; continue; } // a lone <
    let k = j;
    while (k < n && s[k] !== '>') {
      const c = s[k];
      if (c === '"' || c === "'") k = k < lastQ[c] ? s.indexOf(c, k + 1) + 1 : to('>', k); // an unpaired quote: the tag ends at the next >
      else k++;
    }
    if (k >= n) break;
    const self = s[k - 1] === '/' && k - 1 >= j, e = { n: local(s.slice(i + 1, j)), a: {}, c: [], t: '' };
    attrs(s.slice(j, self ? k - 1 : k), e.a);
    top.c.push(e);
    if (!self) { if (stack.length <= DEPTH) stack.push(e); else root.deep = true; }
    i = k + 1;
  }
  return root;
}

// name="value", name='value' or name=value; a word without = is skipped
function attrs(s, a) {
  const n = s.length;
  for (let i = 0; i < n;) {
    while (i < n && space(s[i])) i++;
    const from = i;
    while (i < n && s[i] !== '=' && !space(s[i])) i++;
    const k = s.slice(from, i);
    while (i < n && space(s[i])) i++;
    if (s[i] !== '=') { if (i === from) i++; continue; }
    i++;
    while (i < n && space(s[i])) i++;
    let v;
    if (s[i] === '"' || s[i] === "'") { let e = s.indexOf(s[i], i + 1); if (e < 0) e = n; v = s.slice(i + 1, e); i = e + 1; }
    else { const from = i; while (i < n && !space(s[i])) i++; v = s.slice(from, i); }
    if (k) a[local(k)] = decode(v);
  }
}
const kid = (e, n) => e?.c.find((x) => x.n === n);
const kids = (e, n) => e?.c.filter((x) => x.n === n) || [];
const val = (e, ...path) => { for (const n of path) e = kid(e, n); return e ? e.t.trim() : ''; };
const num = (e, ...path) => { const s = val(e, ...path), v = parseFloat(s); return s && Number.isFinite(v) ? v : null; };

/* ---------- import ---------- */

const ALL = [];
for (const tup of ['', 't', 't5', 't6', 't7']) for (const dots of [0, 1, 2]) for (const base of [1, 2, 4, 8, 16, 32, 64]) ALL.push({ base, dots, tup, n: len(base, dots, tup) });
const PLAIN = ALL.filter((c) => !c.tup).sort((a, b) => b.n - a.n), DESC = [...ALL].sort((a, b) => b.n - a.n);

// lengths that add up to x ticks: one token if one fits exactly, else the fewest plain ones, then tuplets for the rest
function fit(x) {
  const one = ALL.find((c) => c.n === x);
  if (one) return { parts: [one], rest: 0 };
  const parts = [];
  for (const pool of [PLAIN, DESC]) for (let c; parts.length < 16 && (c = pool.find((q) => q.n <= x)); ) { parts.push(c); x -= c.n; }
  return { parts, rest: x };
}
const blank = (c, kind) => ({ grace: false, base: c.base, dots: c.dots, tup: c.tup, tie: false, slur: false, notes: [], rest: kind !== 'note', space: kind === 's' });

function walk(part, fn) {
  let div = 1;
  const tk = (x) => Math.round((x * T) / div);
  kids(part, 'measure').forEach((m, mi) => {
    const no = String(m.a.number || mi + 1).slice(0, 8);
    let t = 0, last = 0, end = 0;
    for (const e of m.c) {
      if (e.n === 'attributes') { const v = num(e, 'divisions'); if (v > 0) div = v; fn({ kind: 'attributes', e, mi, t }); }
      else if (e.n === 'backup') t = Math.max(0, t - tk(num(e, 'duration') || 0));
      else if (e.n === 'forward') t += tk(num(e, 'duration') || 0);
      else if (e.n === 'note') {
        const chord = !!kid(e, 'chord'), grace = !!kid(e, 'grace'), dur = num(e, 'duration');
        const ty = typed(e), d = grace ? 0 : dur != null ? tk(dur) : ty ? len(ty.base, ty.dots, ty.tup) : 0, at = chord ? last : t;
        fn({ kind: 'note', e, mi, no, t: at, d, chord, grace });
        if (!chord) { last = t; t += d; }
      } else fn({ kind: e.n, e, mi, t });
      end = Math.max(end, t);
    }
    fn({ kind: 'end', e: m, mi, t: end });
  });
}
function typed(e) {
  const b = BASE[val(e, 'type')], dots = kids(e, 'dot').length, tm = kid(e, 'time-modification');
  const tup = tm ? TUPS[`${num(tm, 'actual-notes')}:${num(tm, 'normal-notes')}`] : '';
  return b && dots <= 2 && tup != null ? { base: b, dots, tup: tup || '' } : null;
}
const staffOf = (e) => val(e, 'staff') || '1';
const pitchOf = (e) => { const p = kid(e, 'pitch'), step = val(p, 'step').toUpperCase(); return p && step in SEMI ? { step, alter: Math.round(num(p, 'alter') || 0), oct: num(p, 'octave') ?? 4 } : null; };
const midiOf = (p) => (p.oct + 1) * 12 + SEMI[p.step] + p.alter;

function partwise(tw) {
  const parts = new Map();
  for (const m of kids(tw, 'measure')) for (const p of kids(m, 'part')) { if (!parts.has(p.a.id)) parts.set(p.a.id, []); parts.get(p.a.id).push({ n: 'measure', a: m.a, c: p.c, t: '' }); }
  return { n: 'score-partwise', a: {}, t: '', c: [...tw.c.filter((x) => x.n !== 'measure'), ...[...parts].map(([id, c]) => ({ n: 'part', a: { id }, c, t: '' }))] };
}

// Which staff of a part holds the notation: the first one that isn't tablature and has a note.
function mainStaff(part) {
  const tab = new Set();
  for (const m of kids(part, 'measure')) for (const a of kids(m, 'attributes')) for (const c of kids(a, 'clef')) if (/^(TAB|percussion|none)$/i.test(val(c, 'sign'))) tab.add(c.a.number || '1');
  for (const m of kids(part, 'measure')) for (const n of kids(m, 'note')) if (kid(n, 'pitch') && !tab.has(staffOf(n))) return { staff: staffOf(n), tab };
  return { staff: null, tab };
}

export function fromMusicXML(text) {
  const warnings = [], say = (s) => { if (!warnings.includes(s)) warnings.push(s); };
  const out = { title: '', composer: '', tempo: 72, tuning: 'std', lines: [], warnings };
  try { read(String(text ?? ''), out, say); } catch (e) { console.warn?.(e); say('Part of the file could not be read.'); }
  return out;
}

function read(text, out, say) {
  const doc = parseXML(text), tw = kid(doc, 'score-timewise'), score = kid(doc, 'score-partwise') || (tw && partwise(tw));
  if (!score) return say('This file is not a MusicXML score.');
  if (doc.deep) say('Part of the file is nested too deeply and may be read wrong.');
  const clip = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const credit = (type) => kids(kids(score, 'credit').find((c) => val(c, 'credit-type') === type), 'credit-words').map((w) => w.t).join(' ');
  out.title = clip(val(score, 'work', 'work-title') || val(score, 'movement-title') || credit('title'));
  out.composer = clip(kids(kid(score, 'identification'), 'creator').find((c) => c.a.type === 'composer')?.t || credit('composer'));

  const parts = kids(score, 'part');
  const music = parts.filter((p) => mainStaff(p).staff), part = music[0], S = part && mainStaff(part).staff;
  if (!part) return say('No notes were found in this file.');
  if (music.length > 1) say('Only the first part with notes was imported.');

  // string numbers from any tablature staff, by measure, time and pitch
  // The capo only from the imported part's notation or tab staff, or from a part of tab alone when no other part has notes.
  const strings = new Map(), tuning = [];
  for (const p of parts) {
    const { tab } = mainStaff(p), all = !mainStaff(p).staff;
    const capoHere = (sd) => (p === part ? !sd.a.number || sd.a.number === S || tab.has(sd.a.number) : all && music.length === 1);
    walk(p, ({ kind, e, mi, t }) => {
      if (kind === 'attributes') for (const sd of kids(e, 'staff-details')) {
        for (const st of kids(sd, 'staff-tuning')) { const step = val(st, 'tuning-step').toUpperCase(); if (step in SEMI) tuning[+st.a.line || 0] = (num(st, 'tuning-octave') + 1) * 12 + SEMI[step] + Math.round(num(st, 'tuning-alter') || 0); }
        const c = capoHere(sd) ? num(sd, 'capo') : null;
        if (c != null && out.capo == null) { if (M.capoOf({ capo: c })) out.capo = c; else if (c) say('The capo in the file is out of reach and was left out.'); }
      }
      if (kind !== 'note' || !(all || tab.has(staffOf(e)))) return;
      const pt = pitchOf(e), s = num(e, 'notations', 'technical', 'string');
      if (pt && s >= 1 && s <= 6) strings.set(`${mi}|${t}|${midiOf(pt)}`, s);
    });
  }
  const tun = tuning.filter(Number.isFinite).reverse();
  if (tun.length === 6) {
    const k = Object.keys(M.TUNINGS).find((k) => M.TUNINGS[k].midi.every((m, i) => m === tun[i]));
    if (k) out.tuning = k; else say('The file asks for a tuning the app doesn’t have, so standard tuning is used.');
  }

  // voices of the notation staff, in number order, at most four
  const ids = [...new Set(kids(part, 'measure').flatMap((m) => kids(m, 'note').filter((n) => staffOf(n) === S && (kid(n, 'pitch') || kid(n, 'rest'))).map((n) => val(n, 'voice') || '1')))].sort((a, b) => (parseFloat(a) || 0) - (parseFloat(b) || 0) || a.localeCompare(b));
  if (ids.length > 4) say(`Only the first four of ${ids.length} voices were imported.`);
  const slot = new Map(ids.slice(0, 4).map((v, i) => [v, i]));

  const meas = [];
  let key = 0, time = null, clefOct = 0, sign = 'G', tro = 0, tempo = null, ending = 0, q = null;
  const fresh = () => ({ items: [], key, time, bar: '', fwd: false, back: false, style: '', end: 0, endStop: false, pos: '', sys: false });
  walk(part, ({ kind, e, mi, no, t, d, chord, grace }) => {
    q ||= fresh();
    if (kind === 'attributes') {
      const k = kids(e, 'key').find((x) => !x.a.number || x.a.number === S), f = num(k, 'fifths');
      if (f != null && Math.abs(f) <= 7) key = q.key = Math.round(f);
      const tm = kid(e, 'time');
      if (tm && kid(tm, 'beats')) {
        const beats = val(tm, 'beats').split('+').reduce((a, b) => a + (+b || 0), 0), bt = num(tm, 'beat-type');
        if (val(tm, 'beats').includes('+')) say('A meter like 3+2/8 was imported as its sum.');
        if (beats > 0 && beats < 100 && [1, 2, 4, 8, 16].includes(bt)) time = q.time = `${beats}/${bt}`;
      }
      const c = kids(e, 'clef').find((x) => (x.a.number || '1') === S);
      if (c) { sign = val(c, 'sign').toUpperCase() || 'G'; clefOct = num(c, 'clef-octave-change') || 0; }
      const tr = kids(e, 'transpose').find((x) => !x.a.number || x.a.number === S);
      if (tr) {
        const ch = num(tr, 'chromatic') || 0;
        tro = (num(tr, 'octave-change') || 0) + (ch % 12 === 0 ? ch / 12 : 0);
        if (ch % 12) say('The part is written for a transposing instrument. Notes were taken as written.');
      }
    } else if (kind === 'note' && staffOf(e) === S && slot.has(val(e, 'voice') || '1') && !kid(e, 'cue')) {
      const rest = kid(e, 'rest'), p = pitchOf(e), list = q.items, vi = slot.get(val(e, 'voice') || '1');
      if (!rest && !p) return;
      const nots = kids(e, 'notations'), tech = nots.map((x) => kid(x, 'technical')).find(Boolean), slursOf = (type) => nots.flatMap((x) => kids(x, 'slur')).filter((s) => s.a.type === type).map((s) => s.a.number || '1');
      const tie = kids(e, 'tie').some((x) => x.a.type === 'start') || nots.some((x) => kids(x, 'tied').some((y) => y.a.type === 'start'));
      let n = null;
      if (p) {
        const fing = val(tech, 'fingering'), pluck = val(tech, 'pluck').toLowerCase(), s = num(tech, 'string');
        const acc = val(e, 'accidental');
        n = { step: p.step, acc: acc ? FROM_ACC[acc] || SIGN[p.alter] || '' : '', oct: 0, string: s >= 1 && s <= 6 ? s : 0, tabs: [0, 12, -12].map((o) => strings.get(`${mi}|${t}|${midiOf(p) + o}`)),
          finger: /^[0-4]$/.test(fing) ? +fing : null, rh: /^[pima]$/.test(pluck) ? pluck : /^[pima]$/.test(fing) ? fing : '', want: p.alter };
        if (sign === 'G') { n.oct = p.oct - clefOct; n.amb = !clefOct && !tro; } else n.oct = p.oct + tro + 1;
        if (Math.abs(p.alter) > 2) say('Some accidentals could not be shown and were rounded.');
      }
      const prev = list.findLast((x) => x.vi === vi);
      if (chord && prev && n && !prev.rest && prev.grace === grace) { prev.notes.push(n); prev.ties.push(tie); return; }
      list.push({ vi, t, d, no, grace, rest: !!rest, space: !!rest && e.a['print-object'] === 'no', ty: typed(e), notes: n ? [n] : [], tie, ties: [tie], start: slursOf('start'), stop: slursOf('stop') });
    } else if (kind === 'barline') {
      const r = kid(e, 'repeat')?.a.direction, en = kid(e, 'ending'), style = val(e, 'bar-style');
      if ((e.a.location || 'right') === 'left') {
        if (r === 'forward') q.fwd = true;
        if (en?.a.type === 'start') { const k = parseInt(en.a.number, 10); ending = k === 1 || k === 2 ? k : 0; if (!ending) say('Only first and second endings were kept.'); }
      } else {
        if (r === 'backward') q.back = true;
        q.style = style;
        if (en && /stop|discontinue/.test(en.a.type)) q.endStop = true;
      }
    } else if (kind === 'print') { if (e.a['new-system'] === 'yes' || e.a['new-page'] === 'yes') q.sys = true; }
    else if (kind === 'direction' || kind === 'sound') {
      if (kind === 'direction' && val(e, 'staff') && val(e, 'staff') !== S) return;
      for (const dt of kids(e, 'direction-type')) {
        const mm = kid(dt, 'metronome'), b = BASE[val(mm, 'beat-unit')], pm = num(mm, 'per-minute');
        if (!tempo && b && pm > 0) tempo = (pm * ((4 * M.Q) / b) * (kid(mm, 'beat-unit-dot') ? 1.5 : 1)) / M.Q;
        const w = val(dt, 'words');
        if (!q.pos && /^(?:(?:1\/2|½)\s*)?(?:C|B|Bar\.?)?\s*[IVX]+$/.test(w) && w.length <= 14) q.pos = w;
      }
      const st = (kind === 'sound' ? e : kid(e, 'sound'))?.a.tempo;
      if (!tempo && +st > 0) tempo = +st;
    } else if (kind === 'end') {
      q.len = t; q.end = ending;
      if (q.endStop) ending = 0;
      meas.push(q);
      q = null;
    }
  });
  if (!meas.length) return say('No measures were found in this file.');
  // a token ties all its notes or none: a chord tied on only some notes is struck again whole, which is heard but loses nothing
  for (const m of meas) for (const it of m.items) if (it.ties.length > 1 && (it.tie = it.ties.every(Boolean)) !== it.ties.some(Boolean)) say(`Measure ${it.no}: a tie on only some notes of a chord was left out, so they are played again.`);
  if (meas.length > 200) { say(`Only the first 200 of ${meas.length} measures were imported.`); meas.length = 200; }
  for (const m of meas) m.time ||= '4/4';

  // notes below the guitar on a plain treble clef were written at sounding pitch
  const notes = meas.flatMap((m) => m.items.flatMap((it) => it.notes));
  if (notes.some((n) => n.amb && (n.oct + 1) * 12 + SEMI[n.step] + n.want < 50)) {
    for (const n of notes) if (n.amb) n.oct++;
    say('The notes were taken as sounding pitch and written an octave higher, as guitar music is.');
  }

  // a string from the tablature only if the note can be played on it (the tab may be an octave off)
  const open = M.TUNINGS[out.tuning].midi;
  for (const n of notes) {
    const f = (s) => (n.oct + 1) * 12 + SEMI[n.step] + n.want - 12 - open[s - 1];
    n.string ||= n.tabs.find((s) => s && f(s) >= 0 && f(s) <= 19) || 0;
    delete n.tabs;
  }

  // items to tokens, voice by voice, with gaps filled by spacers so the voices line up
  let rounded = false;
  const tokens = (it) => {
    for (const n of it.notes) delete n.amb;
    it.notes.sort((a, b) => (a.oct * 12 + SEMI[a.step] + a.want) - (b.oct * 12 + SEMI[b.step] + b.want));
    const kind = it.rest ? (it.space ? 's' : 'r') : 'note';
    if (it.grace) return [{ ...blank(it.ty || { base: 8, dots: 0, tup: '' }, kind), grace: true, notes: it.notes, tie: it.tie, start: it.start, stop: it.stop }];
    const one = it.ty && Math.abs(len(it.ty.base, it.ty.dots, it.ty.tup) - it.d) <= Math.max(2, it.d * 0.01);
    const { parts, rest } = one ? { parts: [it.ty], rest: 0 } : fit(it.d);
    if (rest || (it.notes.length && (!parts.length || parts.length > 1 || !one && it.ty))) rounded = true; // a measure rest typed whole in 3/4 is fine
    return parts.map((c, i) => ({ ...blank(c, kind), notes: i ? it.notes.map((n) => ({ ...n })) : it.notes, tie: it.notes.length > 0 && (i < parts.length - 1 || it.tie), start: i ? [] : it.start, stop: i ? [] : it.stop }));
  };
  const space = (x) => { const f = fit(x); if (f.rest) rounded = true; return f.parts.map((c) => blank(c, 's')); };
  for (const m of meas) {
    const L = m.len || (M.meter(m.time).len * T) / M.Q, top = Math.max(-1, ...m.items.map((it) => it.vi));
    m.slots = [];
    for (let vi = 0; vi <= top; vi++) {
      const list = [];
      let at = 0, head = null;
      for (const it of m.items.filter((x) => x.vi === vi)) {
        if (it.t > at) { list.push(...space(it.t - at)); at = it.t; }
        if (it.t < at && !it.grace) {
          if (head && head.t === it.t && !head.rest && !it.rest) { head.tok.notes.push(...it.notes); continue; }
          say('Notes that overlap in one voice were left out.'); continue;
        }
        const tk = tokens(it);
        list.push(...tk);
        if (!it.grace) { head = { t: it.t, rest: it.rest, tok: tk[0] }; at += it.d; }
      }
      if (at < L) list.push(...space(L - at));
      m.slots.push(list);
    }
    if (!m.slots.length) m.slots.push(space(L).map((x) => ({ ...x, space: false })));
  }
  if (rounded) say('Some note lengths had no exact match and were written as tied notes or rounded.');

  // slurs: a short slur becomes ^ on each of its notes but the last; long ones are phrasing and are left out
  for (let vi = 0; vi < 4; vi++) {
    const seq = meas.flatMap((m) => m.slots[vi] || []), open = new Map();
    seq.forEach((tk, i) => {
      for (const n of tk.stop || []) if (open.has(n)) { const a = open.get(n); open.delete(n); if (i - a <= 6) for (const x of seq.slice(a, i)) if (!x.rest) x.slur = true; }
      for (const n of tk.start || []) open.set(n, i);
    });
  }

  // accidentals: tokens carry only printed ones, so add one wherever the key and the measure's earlier notes would give the wrong pitch
  const vs = (m) => m.slots.map((l) => l.map(M.formatToken).join(' '));
  meas.forEach((m, i) => {
    const p = meas[i - 1];
    for (let guard = 0; guard < 400; guard++) {
      const r = M.resolve([{ key: (p || m).key, time: (p || m).time, measures: [...(p ? [{ v: vs(p) }] : []), { v: vs(m), key: m.key, time: m.time }] }]).at(-1);
      const all = r.voices.flatMap((v) => v.events).sort((a, b) => a.t - b.t || a.vi - b.vi);
      let bad = null;
      for (const ev of all) {
        for (const g of ev.graces) g.notes.forEach((n, k) => { const src = m.slots[g.vi][g.ti].notes[k]; if (!bad && n.alter !== src.want) bad = src; });
        for (const n of ev.notes) { const src = m.slots[ev.vi][ev.ti].notes[n.ni]; if (!bad && n.alter !== src.want) bad = src; }
        if (bad) break;
      }
      if (!bad) break;
      bad.acc = SIGN[Math.max(-2, Math.min(2, bad.want))];
      if (Math.abs(bad.want) > 2) bad.want = Math.sign(bad.want) * 2;
    }
  });

  // repeats and endings, then lines at the file's system breaks or every four measures
  meas.forEach((m, i) => {
    const prev = meas[i - 1], d = m.style === 'light-light' ? '||' : m.style === 'light-heavy' && !m.back ? '|]' : '';
    m.bar = m.fwd && m.back ? '|:|' : m.back ? ':|' : m.fwd ? '|:' : d;
    if (m.bar === '|:' && prev?.bar === ':|') { prev.bar = ':|:'; m.bar = d; }
  });
  const brk = meas.some((m, i) => i && m.sys);
  let line = null;
  meas.forEach((m, i) => {
    const prev = meas[i - 1], src = { v: vs(m) };
    if (!line || (brk ? m.sys : line.measures.length >= 4) || line.measures.length >= 20) {
      line = { state: 'done', key: (prev || m).key, measures: [] };
      if (!prev) line.time = m.time;
      out.lines.push(line);
    }
    if (prev && prev.key !== m.key) src.key = m.key; // on the measure, not the line, so music.js shows the change
    if (prev && prev.time !== m.time) src.time = m.time;
    if (m.bar) src.bar = m.bar;
    if (m.end) src.end = m.end;
    if (m.pos) src.pos = m.pos;
    line.measures.push(src);
  });

  const met = M.meter(meas[0].time);
  if (tempo) out.tempo = Math.max(20, Math.min(240, Math.round((tempo * M.Q) / met.beat)));
}

/* ---------- reading a file: .musicxml, .xml or compressed .mxl ---------- */

const text = (b) => new TextDecoder(b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8').decode(b);

export const UNZIPPED = 20e6; // the most an .mxl entry may unpack to; a real score is well under 2 MB

// Its errors carry code 'mxl' and a message to show as it is.
const fail = (t) => Object.assign(new Error(t), { code: 'mxl' });
export async function readScore(buf) {
  const b = new Uint8Array(buf);
  if (b[0] !== 0x50 || b[1] !== 0x4b) return text(b);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), files = new Map(), bad = () => fail('The .mxl file is damaged.');
  let e = b.length - 22;
  while (e > 0 && e > b.length - 65600 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0 || dv.getUint32(e, true) !== 0x06054b50) throw bad();
  for (let i = 0, p = dv.getUint32(e + 16, true), n = dv.getUint16(e + 10, true); i < n && p + 46 <= b.length && dv.getUint32(p, true) === 0x02014b50; i++) {
    const nl = dv.getUint16(p + 28, true);
    files.set(text(b.subarray(p + 46, p + 46 + nl)), { method: dv.getUint16(p + 10, true), size: dv.getUint32(p + 20, true), at: dv.getUint32(p + 42, true) });
    p += 46 + nl + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  const get = async (name) => {
    const f = files.get(name);
    if (f.at + 30 > b.length || dv.getUint32(f.at, true) !== 0x04034b50) throw bad();
    const s = f.at + 30 + dv.getUint16(f.at + 26, true) + dv.getUint16(f.at + 28, true);
    if (s + f.size > b.length) throw bad();
    const raw = b.subarray(s, s + f.size);
    if (f.method === 0) return raw;
    if (f.method !== 8) throw fail('The .mxl file is packed in a way this app can’t open.');
    // unpacked a piece at a time, and given up past UNZIPPED bytes, so a small file can't fill the memory
    const r = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), parts = [];
    let got = 0;
    try {
      for (let x; !(x = await r.read()).done;) {
        got += x.value.length;
        if (got > UNZIPPED) { r.cancel().catch(() => {}); throw fail('The score in this .mxl file is too large.'); }
        parts.push(x.value);
      }
    } catch (err) { throw err?.code === 'mxl' ? err : bad(); } // the packed data itself is broken
    const out = new Uint8Array(got);
    parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
    return out;
  };
  const box = files.has('META-INF/container.xml') ? text(await get('META-INF/container.xml')) : '', path = /full-path\s*=\s*["']([^"']+)/.exec(box)?.[1];
  const main = path && files.has(path) ? path : [...files.keys()].find((k) => !k.startsWith('META-INF') && /\.(xml|musicxml)$/i.test(k));
  if (!main) throw fail('There is no score in this .mxl file.');
  return text(await get(main));
}
