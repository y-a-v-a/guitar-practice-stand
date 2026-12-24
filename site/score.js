// Drawing: notation (VexFlow) with a tab staff under it, the fretboard, and the rosette.
import { KEY_SPEC, rests } from './music.js';

// VexFlow draws notes as letters of its music font and measures them to space a line, so the fonts (inside vexflow.js) must be
// ready before the first drawing: importing this module waits for them. They are only decoded, but never wait forever.
const FONTS = [...document.fonts].filter((f) => /Bravura|Academico/.test(f.family));
await Promise.race([Promise.allSettled(FONTS.map((f) => f.load())), new Promise((ok) => setTimeout(ok, 3000))]);
const TEXT = 'Figtree, sans-serif'; // fingers and ending numbers, like the rest of the page

const NS = 'http://www.w3.org/2000/svg';
export const svg = (tag, at = {}, ...kids) => {
  const e = document.createElementNS(NS, tag);
  for (const k in at) if (at[k] != null) e.setAttribute(k, at[k]);
  e.append(...kids.filter((x) => x != null));
  return e;
};

const STEP = 'CDEFGAB';
const line = (n) => n.oct * 7 + STEP.indexOf(n.step); // diatonic height
const TOP = 5 * 7 + 3, BOTTOM = 4 * 7 + 2; // F5 and E4, the outer staff lines

function build(m) {
  const F = VexFlow, many = m.voices.length > 1, spec = KEY_SPEC(m.key);
  const at = new Map();
  const voices = m.voices.map((v, i) => {
    const dir = many ? (i === 0 ? 1 : -1) : 0;
    const notes = v.events.map((ev) => {
      const d = String(ev.base);
      let n;
      if (ev.space || (ev.rest && many && i > 1)) n = new F.GhostNote({ duration: d, dots: ev.dots });
      else {
        const list = [...ev.notes].sort((a, b) => line(a) - line(b) || a.alter - b.alter);
        const keys = ev.rest ? [many ? (i ? 'd/4' : 'f/5') : 'b/4'] : list.map((x) => x.vex);
        n = new F.StaveNote({ keys, duration: d + (ev.rest ? 'r' : ''), dots: ev.dots, ...(dir ? { stemDirection: dir } : { autoStem: true }) });
        for (let k = 0; k < ev.dots; k++) F.Dot.buildAndAttach([n], { all: true });
        n.setLedgerLineStyle({ strokeStyle: 'currentColor', lineWidth: 1.1 });
        list.forEach((x, k) => { if (x.finger != null) n.addModifier(new F.FretHandFinger(String(x.finger)).setFont(TEXT, 9, 'bold').setPosition(F.Modifier.Position.LEFT), k); });
        if (ev.graces.length) {
          const g = new F.GraceNoteGroup(ev.graces.filter((q) => q.notes.length).map((q) => new F.GraceNote({ keys: q.notes.map((x) => x.vex), duration: String(Math.max(8, q.base)), slash: ev.graces.length === 1 })), true);
          if (ev.graces.length > 1) g.beamNotes();
          n.addModifier(g, 0);
        }
        n.refs = list;
      }
      at.set(ev, n);
      return n;
    });
    const tups = [];
    for (let a = 0; a < notes.length;) {
      const e = v.events[a];
      if (!e.tup) { a++; continue; }
      const occ = { t: [3, 2], t3: [3, 2], t5: [5, 4], t6: [6, 4], t7: [7, 4] }[e.tup];
      let b = a, sum = 0, small = 0;
      while (b < notes.length && v.events[b].tup === e.tup) {
        small = Math.max(small, v.events[b].base);
        sum += v.events[b].ticks;
        b++;
        if (Math.abs(sum - (6720 / small) * occ[1]) < 2) break;
      }
      if (Math.abs(sum - (6720 / small) * occ[1]) < 2) tups.push(new F.Tuplet(notes.slice(a, b), { numNotes: occ[0], notesOccupied: occ[1], location: dir < 0 ? -1 : 1, ratioed: false }));
      a = b;
    }
    const voice = new F.Voice({ numBeats: 4, beatValue: 4 }).setMode(F.Voice.Mode.SOFT).addTickables(notes);
    const group = m.met.compound || m.time === '3/8' ? new F.Fraction(3, 8) : m.met.d === 2 ? new F.Fraction(1, 2) : new F.Fraction(1, 4);
    let beams = [];
    try { beams = F.Beam.generateBeams(notes, { groups: [group], ...(dir ? { stemDirection: dir } : {}) }); } catch {}
    tups.forEach((t) => t.setBracketed(!t.getNotes().every((n) => n.hasBeam?.())));
    return { voice, beams, tups, vi: v.vi };
  });
  const vs = voices.map((v) => v.voice), fmt = new F.Formatter();
  if (vs.length) {
    F.Accidental.applyAccidentals(vs, spec);
    fmt.joinVoices(vs);
  }
  const min = vs.length ? fmt.preCalculateMinTotalWidth(vs) : 40;
  return { m, voices, vs, fmt, at, min: Math.max(60, min * 1.12 + 18), spec };
}

// o: {mode:'both'|'staff'|'tab', sel, quiet(vi), onNote(note), onMeasure(m), scale}
export function drawScore(el, ms, o = {}) {
  el.replaceChildren();
  const places = new Map(), out = { at: (m, s) => places.get(m.id + ':' + s.t), cursor() {}, rest() {}, places };
  if (!ms.length) return out;
  const F = VexFlow, staff = o.mode !== 'tab', tab = o.mode !== 'staff';
  let scale = o.scale || (el.clientWidth < 520 ? 0.94 : 1.08), W = Math.max(280, el.clientWidth) / scale - 2;

  // a measure VexFlow can't take is drawn as a plain placeholder; the rest still renders
  const built = ms.map((m) => { try { return build(m); } catch (e) { console.warn('score', e); return { m, bad: true, voices: [], vs: [], at: new Map(), min: 150 }; } });
  const ids = new Set(ms.map((m) => m.id));
  const meterAt = (m) => m.showTime || (m === ms[0] && !o.plain);
  const lead = (b, first) => (first ? 40 + Math.abs(b.m.key) * 11 : b.m.showKey ? 14 + Math.abs(b.m.key) * 11 : 0) + (meterAt(b.m) ? 28 : 0) + (/^\|:/.test(b.m.bar) ? 14 : 0);
  const rows = [];
  for (const b of built) {
    const r = rows.at(-1);
    if (r && r.w + b.min + lead(b, false) <= W) { r.items.push(b); r.w += b.min + lead(b, false); }
    else rows.push({ items: [b], w: b.min + lead(b, true) });
  }
  const fit = Math.min(1, Math.max(0.74, W / Math.max(...rows.map((r) => r.w)))); // shrink a little before scrolling sideways
  scale *= fit; W /= fit;
  const full = Math.max(W, ...rows.map((r) => r.w));

  const hi = Math.max(TOP, ...ms.flatMap((m) => m.voices.flatMap((v, i) => v.events.flatMap((e) => e.notes.map((n) => line(n) + (i === 0 && m.voices.length > 1 ? 7 : 2))))));
  const lo = Math.min(BOTTOM, ...ms.flatMap((m) => m.voices.flatMap((v, i) => v.events.flatMap((e) => e.notes.map((n) => line(n) - (i > 0 ? 7 : 2))))));
  const above = staff ? 24 + (hi - TOP) * 5 : 18, below = staff ? 12 + (BOTTOM - lo) * 5 : 0;
  const rh = ms.some((m) => m.slices.some((s) => s.notes.some((n) => n.rh)));
  const gap = 12, tabH = tab ? gap * 5 + (rh ? 26 : 12) : 0, staffH = staff ? 40 : 0;
  const rowH = above + staffH + below + (staff && tab ? 10 : 0) + tabH + 12, H = rows.length * rowH + 4;

  const R = new F.Renderer(el, F.Renderer.Backends.SVG);
  const own = el.style.width;
  R.resize(full * scale, H * scale);
  el.style.width = own; // VexFlow gives el the width of the drawing, but the page decides it: the phone turns, a wide score scrolls in it
  const ctx = R.getContext();
  ctx.scale(scale, scale);
  ctx.setFillStyle('currentColor');
  ctx.setStrokeStyle('currentColor');
  ctx.setDefaultStyle({ fillStyle: 'currentColor', strokeStyle: 'currentColor' }); // else stems and beams are always black
  const root = el.querySelector('svg');
  root.removeAttribute('pointer-events'); // VexFlow turns taps off for the whole drawing, ours included
  root.setAttribute('role', 'img');
  root.setAttribute('aria-label', `Score, measures ${ms[0].no} to ${ms.at(-1).no}`);
  const base = svg('g', { stroke: 'none' }), under = svg('g', { stroke: 'none', 'stroke-width': 0.3 }), over = svg('g', { stroke: 'none' });
  root.prepend(base, under);
  const cur = svg('rect', { class: 'cur', rx: 4, width: 22, height: rowH - 18, x: -99, y: 0 });
  under.append(cur);
  const chain = {};

  rows.forEach((r, ri) => {
    const y0 = ri * rowH + 2, last = ri === rows.length - 1, stretch = last && r.w < W * 0.62 ? 1.12 : 1;
    const extra = Math.max(0, (Math.min(full, r.w * stretch > W ? W : stretch > 1 ? r.w * stretch : full) - r.w) / r.items.length);
    let x = 0;
    const tabTop = y0 + above + staffH + below + (staff && tab ? 10 : 0);
    r.items.forEach((b, bi) => {
      const { m } = b, w = b.min + lead(b, bi === 0) + extra, kept = [base, under, over].map((g) => g.childElementCount), depth = ctx.groups?.length;
      const mg = ctx.openGroup('measure');
      try {
        const st = new F.Stave(x, y0 + above - 40, w, { spaceAboveStaffLn: 4 }).setStyle({ strokeStyle: 'var(--staff)' });
        if (bi === 0) st.addClef('treble');
        if ((bi === 0 || m.showKey) && m.key) st.addKeySignature(b.spec);
        if (meterAt(m)) st.addTimeSignature(m.time);
        const B = F.Barline.type;
        if (/^\|:/.test(m.bar) || m.bar === '|:|') st.setBegBarType(B.REPEAT_BEGIN);
        else if (bi) st.setBegBarType(B.NONE);
        if (/:\|$/.test(m.bar) || m.bar === ':|:') st.setEndBarType(B.REPEAT_END);
        else if (/\|\|$/.test(m.bar)) st.setEndBarType(B.DOUBLE);
        else if (/\|\]$/.test(m.bar)) st.setEndBarType(B.END);
        if (m.end) st.setVoltaType(F.Volta.type.BEGIN, m.end + '.', 18).getModifiers().at(-1).setFont(TEXT, 9, 'bold');
        st.setContext(ctx);
        if (staff) st.drawWithStyle(); else st.format();
        const x1 = st.getNoteStartX(), avail = x + w - x1 - 14;
        if (b.vs.length) b.fmt.format(b.vs, Math.max(40, avail), { stave: st });
        for (const v of b.voices) {
          v.voice.setStave(st);
          if (!staff) { v.voice.getTickables().forEach((n) => n.setStave(st)); continue; }
          const g = ctx.openGroup('voice');
          v.voice.draw(ctx, st);
          v.beams.forEach((q) => q.setContext(ctx).draw());
          v.tups.forEach((q) => { try { q.setContext(ctx).draw(); } catch {} });
          ctx.closeGroup();
          if (o.quiet?.(v.vi)) g.setAttribute('opacity', '.28');
        }
        over.append(svg('text', { x: x + 2, y: y0 + above - (staff ? 10 : 6), class: 'mno' }, m.no || ''));
        if (m.pos) over.append(svg('text', { x: x1, y: y0 + above - 12 - Math.max(0, (hi - TOP) * 5 - 8), class: 'pos' }, m.pos));

        if (tab) {
          for (let i = 0; i < 6; i++) under.append(svg('line', { x1: x, x2: x + w, y1: tabTop + i * gap, y2: tabTop + i * gap, stroke: 'var(--staff)' }));
          for (const bx of bi ? [x + w] : [x + 0.5, x + w]) under.append(svg('line', { x1: bx, x2: bx, y1: tabTop, y2: tabTop + gap * 5, stroke: 'var(--staff)' }));
          if (bi === 0) ['T', 'A', 'B'].forEach((c, i) => under.append(svg('text', { x: x + 7, y: tabTop + 18 + i * 17, class: 'tabc' }, c)));
        }
        for (const t of rests(m)) { // the cursor stops at a rest too
          const n = m.voices.flatMap((v) => v.events).filter((e) => e.t === t && e.rest && !e.space).map((e) => b.at.get(e)).find((q) => q?.getNoteHeadBeginX);
          if (n) places.set(m.id + ':' + t, { x: (n.getNoteHeadBeginX() + n.getNoteHeadEndX()) / 2, y: y0 + 4, row: ri });
        }
        const shown = new Map(); // tab: tick:string -> what is drawn there, so a note two voices share has one fret
        for (const v of m.voices) for (const ev of v.events) {
          const n = b.at.get(ev);
          if (!n || ev.rest || !n.refs) continue;
          const cx = (n.getNoteHeadBeginX() + n.getNoteHeadEndX()) / 2, ys = n.getYs();
          const prev = chain[v.vi];
          if (staff && prev?.ev.tie) {
            const a = [], z = [];
            prev.n.refs.forEach((p, i) => { const j = n.refs.findIndex((q) => q.midi === p.midi); if (j >= 0) { a.push(i); z.push(j); } });
            if (a.length) tie(F, ctx, prev, { n, row: ri }, a, z);
          }
          if (staff && prev?.ev.slur && prev.row === ri) try { new F.Curve(prev.n, n, { cps: [{ x: 0, y: 8 }, { x: 0, y: 8 }] }).setContext(ctx).draw(); } catch {}
          chain[v.vi] = { n, ev, row: ri };
          const quiet = o.quiet?.(v.vi);
          n.refs.forEach((ref, i) => {
            const sel = o.sel && o.sel.li === m.li && o.sel.mi === m.mi && o.sel.vi === ref.vi && o.sel.ti === ref.ti && o.sel.ni === ref.ni;
            if (sel && staff) under.append(svg('circle', { cx, cy: ys[i], r: 11, class: 'sel' }));
            const tied = ref.heldOver && ids.has(ref.tieFrom); // a tie from outside what is drawn shows its fret, in brackets
            if (tab && ref.str && !tied) {
              const ty = tabTop + (ref.str - 1) * gap, t = ref.heldOver ? `(${ref.fret})` : String(ref.fret), tw = t.length * 7 + 5;
              const spot = ev.t + ':' + ref.str, was = shown.get(spot);
              if (was) {
                if (!quiet) was.fret.removeAttribute('opacity');
                if (!ref.heldOver) was.fret.textContent = t;
                if (sel) { was.back.setAttribute('class', 'tsel'); was.fret.setAttribute('class', 'fret on'); }
              } else {
                const back = svg('rect', { x: cx - tw / 2, y: ty - 6, width: tw, height: 12, class: sel ? 'tsel' : 'tbg' }), fret = svg('text', { x: cx, y: ty + 4.3, class: 'fret' + (sel ? ' on' : ''), opacity: quiet ? 0.3 : null }, t);
                shown.set(spot, { back, fret });
                over.append(back, fret);
              }
              if (ref.rh) over.append(svg('text', { x: cx, y: tabTop + gap * 5 + 17 + (ref.rh === 'p' && rh && ev.vi ? 10 : 0), class: 'rh' }, ref.rh));
            }
            if (o.onNote) {
              const hit = (cy) => { const c = svg('circle', { cx, cy, r: 13, class: 'hit' }); c.addEventListener('click', (e) => { e.stopPropagation(); o.onNote(ref, m); }); over.append(c); };
              if (staff) hit(ys[i]);
              if (tab && ref.str) hit(tabTop + (ref.str - 1) * gap);
            }
          });
          if (tab) ev.graces.forEach((g, k) => g.notes.forEach((q) => q.str && over.append(svg('text', { x: cx - 3 - 11 * (ev.graces.length - k), y: tabTop + (q.str - 1) * gap + 3.5, class: 'gr' }, q.fret))));
          const key = m.id + ':' + ev.t;
          if (!places.has(key)) places.set(key, { x: cx, y: y0 + 4, row: ri });
        }
        if (b.bad) throw new Error('measure ' + m.id);
      } catch (e) {
        if (!b.bad) console.warn('score', e);
        while (depth != null && ctx.groups.length > depth) ctx.closeGroup();
        mg?.remove();
        [base, under, over].forEach((g, i) => { while (g.childElementCount > kept[i]) g.lastChild.remove(); });
        for (const k of [...places.keys()]) if (k.startsWith(m.id + ':')) places.delete(k);
        for (const k in chain) delete chain[k];
        const lines = (top, n, gap) => Array.from({ length: n }, (_, i) => svg('line', { x1: x, x2: x + w, y1: top + i * gap, y2: top + i * gap, stroke: 'var(--staff)' }));
        under.append(...(staff ? lines(y0 + above, 5, 10) : []), ...(tab ? lines(tabTop, 6, gap) : []));
        over.append(svg('text', { x: x + 2, y: y0 + above - (staff ? 10 : 6), class: 'mno' }, m.no || ''), svg('text', { x: x + w / 2, y: staff ? y0 + above + 24 : tabTop + gap * 2.5 + 4, class: 'no', 'text-anchor': 'middle', fill: 'currentColor', 'font-size': 13 }, 'can’t draw this measure'));
      }
      if (ctx.groups && ctx.groups.length > depth) ctx.closeGroup();
      if (o.onMeasure) {
        const box = svg('rect', { x, y: y0, width: w, height: rowH - 8, class: 'mhit' + (o.sel && o.sel.li === m.li && o.sel.mi === m.mi ? ' on' : '') });
        box.addEventListener('click', () => o.onMeasure(m));
        base.append(box);
      }
      x += w;
    });
  });
  root.append(over);
  out.cursor = (m, s) => {
    const p = m && places.get(m.id + ':' + s.t);
    cur.setAttribute('x', p ? p.x - 11 : -99);
    cur.setAttribute('y', p ? p.y : 0);
    if (!p) return;
    if (full > W + 2) { const px = p.x * scale; if (px < el.scrollLeft + 30 || px > el.scrollLeft + el.clientWidth - 60) el.scrollTo({ left: px - 60, behavior: 'smooth' }); }
    out.row?.(p.row, p.y * scale, rowH * scale, rows.length);
  };
  out.rest = (m, t) => { if (places.has(m.id + ':' + t)) out.cursor(m, { t }); }; // a rest that isn't drawn leaves the cursor where it is
  return out;
}

function tie(F, ctx, a, b, i, j) {
  const base = { firstIndexes: i, lastIndexes: j };
  try {
    if (a.row === b.row) new F.StaveTie({ firstNote: a.n, lastNote: b.n, ...base }).setContext(ctx).draw();
    else { new F.StaveTie({ firstNote: a.n, lastNote: null, ...base }).setContext(ctx).draw(); new F.StaveTie({ firstNote: null, lastNote: b.n, ...base }).setContext(ctx).draw(); }
  } catch {}
}

/* ---------- fretboard ---------- */

export function fretRange(ms) {
  const f = ms.flatMap((m) => m.slices.flatMap((s) => s.notes.filter((n) => n.fret > 0).map((n) => n.fret)));
  let a = f.length ? Math.min(...f) : 1, b = f.length ? Math.max(...f) : 5;
  if (a <= 3) a = 1;
  while (b - a < 4) b++;
  return [a, b];
}

// With a capo, frets are counted from it (as in the tab): the nut is drawn as the capo and labelled.
export function drawBoard(el, [a, b], s, next, capo = 0) {
  const W = Math.max(300, el.clientWidth), n = b - a + 1, L = 34, fw = (W - L - 8) / n, g = 19, T = 13, H = T + g * 5 + 32;
  const y = (str) => T + (str - 1) * g, x = (f) => (f ? L + (f - a + 0.5) * fw : L - 18);
  const kids = [svg('rect', { x: L, y: T - 7, width: n * fw, height: g * 5 + 14, class: 'neck' })];
  for (let i = 0; i <= n; i++) kids.push(svg('line', { x1: L + i * fw, x2: L + i * fw, y1: T - 7, y2: T + g * 5 + 7, class: i === 0 && a === 1 ? (capo ? 'nut capo' : 'nut') : 'wire' }));
  if (capo) kids.push(svg('text', { x: 2, y: H - 5, class: 'fno capot' }, `Capo ${capo}`));
  for (let f = a; f <= b; f++) kids.push(svg('text', { x: L + (f - a + 0.5) * fw, y: H - 5, class: 'fno' + ([5, 7, 9, 12].includes(f) ? ' mark' : '') }, f));
  for (let i = 1; i <= 6; i++) kids.push(svg('line', { x1: L - 6, x2: L + n * fw, y1: y(i), y2: y(i), class: 'str', 'stroke-width': 0.8 + i * 0.28 }));
  const dot = (str, f, cls, label) => {
    const r = f ? Math.min(9.5, fw / 2 - 1) : 7.5;
    kids.push(svg('circle', { cx: x(f), cy: y(str), r, class: cls }));
    if (label) kids.push(svg('text', { x: x(f), y: y(str) + 4.5, class: cls + 't' }, label));
  };
  const now = new Set((s?.notes || []).map((q) => q.str));
  for (const q of next?.notes || []) if (q.str && !(s?.notes || []).some((p) => p.str === q.str && p.fret === q.fret)) dot(q.str, q.fret, 'nx');
  for (const h of s?.hold || []) if (h.str && !now.has(h.str)) dot(h.str, h.fret, 'hd', h.fin || '');
  for (const q of new Map((s?.notes || []).filter((q) => q.str).map((q) => [q.str, q])).values()) dot(q.str, q.fret, 'nw', q.fret ? q.fin || '' : '0');
  el.replaceChildren(svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': (capo ? `Capo at fret ${capo}, frets counted from it. ` : '') + 'Left hand: ' + ((s?.notes || []).filter((q) => q.str).map((q) => `string ${q.str} ${q.fret ? 'fret ' + q.fret + (q.fin ? ' finger ' + q.fin : '') : 'open'}`).join(', ') || 'no notes') }, ...kids));
}

/* ---------- rosette: one wedge per section, one ring per step ---------- */

const pt = (r, a) => [(Math.cos(a) * r).toFixed(2), (Math.sin(a) * r).toFixed(2)];
const wedge = (r0, r1, a0, a1) => {
  const big = a1 - a0 > Math.PI ? 1 : 0;
  return `M${pt(r1, a0)}A${r1} ${r1} 0 ${big} 1 ${pt(r1, a1)}L${pt(r0, a1)}A${r0} ${r0} 0 ${big} 0 ${pt(r0, a0)}Z`;
};
export const RINGS = 5, HOLE = 78, RIM = 160;

export function rosette(secs, o = {}) {
  const N = secs.length, gapFor = (i) => (secs[i].joined ? 0.004 : Math.min(0.05, 0.7 / N)), g = svg('svg', { viewBox: '-172 -172 344 344', class: 'ros', role: o.onPick ? 'group' : 'img', 'aria-label': 'Progress: one wedge per section, one ring per step' });
  for (const r of [169, 165.5]) g.append(svg('circle', { r, class: 'purf' }));
  g.append(svg('circle', { r: HOLE, class: 'hole' }), svg('circle', { r: HOLE + 3.5, class: 'purf' }));
  const w = (RIM - HOLE - 7) / RINGS;
  secs.forEach((s, i) => {
    const a = (Math.PI * 2 * i) / N - Math.PI / 2, b = (Math.PI * 2 * (i + 1)) / N - Math.PI / 2;
    const a0 = a + (N > 1 ? gapFor(i) / 2 : 0), b0 = b - (N > 1 ? gapFor((i + 1) % N) / 2 : 0.0001);
    const k = svg('g', { class: 'wd' + (s.current ? ' cw' : '') });
    for (let r = 0; r < RINGS; r++) {
      const r0 = HOLE + 7 + r * w, on = s.stage > r, tiles = Math.max(1, Math.round(((b0 - a0) * r0) / 12));
      if (!on) { k.append(svg('path', { d: wedge(r0, r0 + w - 1.6, a0, b0), class: 'off' })); continue; }
      for (let t = 0; t < tiles; t++) {
        const q = (b0 - a0) / tiles;
        k.append(svg('path', { d: wedge(r0, r0 + w - 0.6, a0 + q * t, a0 + q * (t + 1) + 0.002), class: 't' + [[0, 1], [1, 2], [3, 0], [2, 1], [0, 3]][r][(t + r) % 2] }));
      }
    }
    if (o.onPick) {
      const hit = svg('path', { d: wedge(HOLE + 4, RIM + 2, a, b - (N > 1 ? 0 : 0.0001)), class: 'whit', tabindex: 0, role: 'button', 'aria-label': `${s.name}, ${s.stage} of ${RINGS} steps done` });
      hit.addEventListener('click', () => o.onPick(i));
      hit.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); o.onPick(i); } });
      k.append(hit);
    }
    g.append(k);
  });
  return g;
}
