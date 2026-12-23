// scan.js in the browser: synthetic score photos drawn on a canvas (staves, notes, text, noise, tilt, a shadow),
// then findLines, cut, closeUps, thumb and turn on them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { useBrowser } from './browser.mjs';

const env = useBrowser();
let page;

// installs window.makeScore and window.P (the scan module) in the page
async function ready() {
  if (page && !page.isClosed()) return page;
  page = await env.open('/?mock');
  await page.evaluate(async () => {
    window.P = await import('/scan.js');
    window.makeScore = ({ n, deg = 0, w = 1400, gap = 14, spacing = 210, noise = 0.08, shade = true, seed = 1, notes = true, curl = 0, beams = false }) => {
      let s = seed;
      const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
      const h = 300 + n * spacing, c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d');
      g.fillStyle = '#f3efe6';
      g.fillRect(0, 0, w, h);
      g.save();
      g.translate(w / 2, h / 2); g.rotate((deg * Math.PI) / 180); g.translate(-w / 2, -h / 2);
      g.fillStyle = g.strokeStyle = '#262220';
      g.font = 'bold 34px serif';
      g.fillText('Study in A minor', w / 2 - 150, 70);
      const mids = [];
      for (let i = 0; i < n; i++) {
        const top = 170 + i * spacing, x0 = 80, x1 = w - 80;
        mids.push(top + 2 * gap);
        g.lineWidth = 1.8;
        for (let k = 0; k < 5; k++) {
          g.beginPath();
          for (let x = x0; x <= x1; x += 20) g.lineTo(x, top + k * gap + curl * Math.sin((x / w) * Math.PI));
          g.stroke();
        }
        for (let b = 0; b <= 4; b++) { const x = x0 + ((x1 - x0) * b) / 4; g.fillRect(x - 1, top, 2, 4 * gap); }
        if (!notes) continue;
        for (let x = x0 + 40; x < x1 - 20; x += 38 + rnd() * 14) {
          const step = Math.round(rnd() * 14) - 4, y = top + 4 * gap - (step * gap) / 2;
          for (let l = top + 5 * gap; l <= y + 1; l += gap) g.fillRect(x - 13, l - 1, 26, 2); // ledger lines below
          for (let l = top - gap; l >= y - 1; l -= gap) g.fillRect(x - 13, l - 1, 26, 2); // and above
          g.beginPath(); g.ellipse(x, y, gap * 0.62, gap * 0.45, -0.45, 0, Math.PI * 2); g.fill();
          if (step < 4) g.fillRect(x + gap * 0.5, y - 3.2 * gap, 2, 3.2 * gap); else g.fillRect(x - gap * 0.6, y, 2, 3.2 * gap);
          if (rnd() < 0.3) g.fillText(String(1 + Math.floor(rnd() * 4)), x - 8, top - 2.2 * gap);
        }
        if (beams) for (let x = x0 + 60; x < x1 - 150; x += 160) for (const k of [1.2, 2]) { // sixteenths beamed inside the staff
          const lean = (rnd() - 0.5) * gap;
          g.beginPath(); g.moveTo(x, top + k * gap); g.lineTo(x + 120, top + k * gap + lean); g.lineTo(x + 120, top + (k + 0.5) * gap + lean); g.lineTo(x, top + (k + 0.5) * gap); g.fill();
        }
        g.font = 'italic 22px serif';
        g.fillText('p  i  m  a  m  i      cresc.', x0 + 30, top + 4 * gap + 62);
        g.font = 'bold 34px serif';
      }
      g.restore();
      const img = g.getImageData(0, 0, w, h), d = img.data;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, light = shade ? 1 - 0.45 * (x / w) * (y / h) - 0.15 * Math.max(0, 1 - Math.hypot(x - w * 0.2, y - h * 0.8) / (w * 0.5)) : 1, e = (rnd() - 0.5) * noise * 255;
        for (let k = 0; k < 3; k++) d[i + k] = d[i + k] * light + e;
      }
      g.putImageData(img, 0, 0);
      return { canvas: c, mids: mids.map((m) => m / h), h, spacing: spacing / h, x: [80 / w, (w - 80) / w] };
    };
    // findLines on a fresh synthetic page; returns the bands and what was drawn
    window.lines = (o) => {
      const s = window.makeScore(o), f = window.P.findLines(s.canvas);
      return { bands: f.bands, x0: f.x0, x1: f.x1, mids: s.mids, spacing: s.spacing, x: s.x, size: [f.page.width, f.page.height] };
    };
  });
  return page;
}

function checkBands(r, n, label) {
  assert.equal(r.bands.length, n, `${label}: found ${r.bands.length} staves, expected ${n}`);
  r.bands.forEach((b, i) => {
    assert.ok(b.y0 >= 0 && b.y1 <= 1 && b.y0 < b.y1, `${label}: band ${i} out of the page`);
    if (i) assert.ok(r.bands[i - 1].y1 <= b.y0 + 1e-9 || r.bands[i - 1].y0 < b.y0, `${label}: bands out of order`);
    const mid = (b.y0 + b.y1) / 2;
    // each band is centred near its staff, holds the whole staff, and is not taller than the space between staves allows
    assert.ok(Math.abs(mid - r.mids[i]) < r.spacing * 0.3, `${label}: band ${i} centred at ${mid.toFixed(3)}, staff at ${r.mids[i].toFixed(3)}`);
    assert.ok(b.y0 < r.mids[i] - r.spacing * 0.1 && b.y1 > r.mids[i] + r.spacing * 0.1, `${label}: band ${i} does not hold its staff`);
    assert.ok(b.y1 - b.y0 < r.spacing * 1.6, `${label}: band ${i} is ${(b.y1 - b.y0).toFixed(3)} tall`);
    assert.ok(Number.isFinite(b.a) && Math.abs(b.a) < 0.05, `${label}: band ${i} angle ${b.a}`);
  });
  for (let i = 1; i < r.bands.length; i++) assert.ok(r.bands[i].y0 >= r.bands[i - 1].y0 && (r.bands[i].y0 + r.bands[i].y1) / 2 > (r.bands[i - 1].y0 + r.bands[i - 1].y1) / 2, `${label}: bands not in order`);
}

for (const [n, deg, gap, spacing] of [[1, 0], [3, 0], [5, 1.5], [6, -2.5], [8, 3.5], [10, 1, 10, 150], [12, -1, 9, 130]]) {
  test(`findLines: ${n} staves tilted ${deg}°${gap ? `, ${gap} px apart` : ''}, with notes, text, noise and a shadow`, async () => {
    const p = await ready();
    const r = await p.evaluate((o) => window.lines(o), { n, deg, seed: n * 7 + 1, ...(gap && { gap, spacing }) });
    checkBands(r, n, `${n} staves at ${deg}°`);
    // the left and right edges are found around the staves
    assert.ok(r.x0 <= r.x[0] + 0.02 && r.x0 >= 0, `x0 ${r.x0}`);
    assert.ok(r.x1 >= r.x[1] - 0.02 && r.x1 <= 1, `x1 ${r.x1}`);
  });
}

// The page on a wooden table, as in the owner's photos: grain runs along the staves, at about their line distance.
// A pale table with strong grain can still leave a box too many, but no staff may be lost to it.
for (const [wood, seed] of [['dark', 1], ['dark', 2], ['dark', 3], ['dark', 13], ['dark', 24], ['pale', 4], ['pale', 5], ['pale', 16]]) test(`findLines: wood grain around the page is not taken for staves (${wood} table, ${seed})`, async () => {
  const p = await ready();
  const r = await p.evaluate(({ pale, seed }) => {
    const s = window.makeScore({ n: 4, seed, w: 1240, noise: 0.03 }), W = 1300, up = 420, H = s.h + 2 * up, c = Object.assign(document.createElement('canvas'), { width: W, height: H }), g = c.getContext('2d');
    let q = seed * 7919; const rnd = () => ((q = (q * 16807) % 2147483647) / 2147483647);
    g.fillStyle = pale ? '#cfae84' : '#6b3a1e'; g.fillRect(0, 0, W, H);
    for (let i = 0; i < H * 1.1; i++) { // streaks, most of them long and wavering
      const y = rnd() * H, x = rnd() * W - 200, len = 150 + rnd() * 900, wave = rnd() * 3, dark = rnd() < 0.6;
      g.strokeStyle = dark ? `rgba(30,12,4,${(pale ? 0.05 : 0.25) + rnd() * (pale ? 0.25 : 0.5)})` : `rgba(190,120,70,${0.15 + rnd() * 0.3})`;
      g.lineWidth = 1 + rnd() * 2.5;
      g.beginPath();
      for (let k = 0; k <= len; k += 25) g.lineTo(x + k, y + wave * Math.sin(k / 170 + i));
      g.stroke();
    }
    g.drawImage(s.canvas, 30, up);
    const f = window.P.findLines(c);
    return { bands: f.bands, mids: s.mids.map((m) => (m * s.h + up) / H), spacing: (s.spacing * s.h) / H };
  }, { pale: wood === 'pale', seed });
  if (wood === 'pale') { // keep the band nearest each staff
    assert.ok(r.bands.length <= 8, `${r.bands.length} bands`);
    r.bands = r.mids.map((m) => r.bands.reduce((a, b) => (Math.abs((a.y0 + a.y1) / 2 - m) <= Math.abs((b.y0 + b.y1) / 2 - m) ? a : b)));
  }
  checkBands(r, 4, 'on a table');
});

test('findLines: staves with wider line spacing and a slight curl', async () => {
  const p = await ready();
  const r = await p.evaluate(() => window.lines({ n: 4, gap: 20, spacing: 280, curl: 6, seed: 3 }));
  checkBands(r, 4, 'wide, curled');
});

test('findLines: staves full of sixteenths beamed inside the staff are all kept, and so is a short last line', async () => {
  const p = await ready();
  for (const o of [{ n: 6, seed: 2 }, { n: 10, gap: 10, spacing: 150, seed: 6 }, { n: 5, deg: 1.5, seed: 8 }]) checkBands(await p.evaluate((o) => window.lines({ ...o, beams: true }), o), o.n, `beams, ${o.n} staves`);
  const r = await p.evaluate(() => {
    const s = window.makeScore({ n: 5, seed: 4 }), g = s.canvas.getContext('2d'), y = s.mids[4] * s.h;
    g.fillStyle = '#d8d2c4'; g.fillRect(620, y - 90, 780, 190); // the last staff stops after 40% of the width
    return { bands: window.P.findLines(s.canvas).bands, mids: s.mids, spacing: s.spacing };
  });
  checkBands(r, 5, 'short last line');
});

test('findLines: a page with no staves gives no bands, and a blank page does not throw', async () => {
  const p = await ready();
  const r = await p.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 900; c.height = 1200;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 900, 1200);
    const blank = window.P.findLines(c).bands.length;
    const t = document.createElement('canvas');
    t.width = 900; t.height = 1200;
    const q = t.getContext('2d');
    q.fillStyle = '#fff'; q.fillRect(0, 0, 900, 1200); q.fillStyle = '#000'; q.font = '24px serif';
    for (let y = 60; y < 1200; y += 36) q.fillText('Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do.', 40, y);
    return { blank, text: window.P.findLines(t).bands.length };
  });
  assert.equal(r.blank, 0);
  assert.ok(r.text <= 1, `found ${r.text} staves in plain text`);
});

test('findLines straightens a tilted page: the returned page is a new canvas the same size', async () => {
  const p = await ready();
  const r = await p.evaluate(() => {
    const s = window.makeScore({ n: 3, deg: 3, seed: 9 }), w = s.canvas.width, h = s.canvas.height;
    const f = window.P.findLines(s.canvas);
    return { same: f.page === s.canvas, size: [f.page.width, f.page.height], was: [w, h] };
  });
  assert.equal(r.same, false);
  assert.deepEqual(r.size, r.was);
});

test('turn: 90° swaps width and height and moves the top-left corner to the top-right', async () => {
  const p = await ready();
  const r = await p.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 200; c.height = 100;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 200, 100);
    g.fillStyle = '#f00'; g.fillRect(0, 0, 20, 20);
    const t = window.P.turn(c, 90), px = (x, y) => [...t.getContext('2d').getImageData(x, y, 1, 1).data.slice(0, 3)];
    const size = [t.width, t.height], tr = px(t.width - 5, 5), tl = px(5, 5);
    const back = window.P.turn(window.P.turn(window.P.turn(t, 90), 90), 90);
    const bx = (x, y) => [...back.getContext('2d').getImageData(x, y, 1, 1).data.slice(0, 3)];
    return { size, tr, tl, srcGone: [c.width, c.height], back: [back.width, back.height], backTL: bx(5, 5) };
  });
  assert.deepEqual(r.size, [100, 200]);
  assert.deepEqual(r.tr, [255, 0, 0]);
  assert.deepEqual(r.tl, [255, 255, 255]);
  assert.deepEqual(r.back, [200, 100]);
  assert.deepEqual(r.backTL, [255, 0, 0]);
  assert.deepEqual(r.srcGone, [1, 1], 'turn frees the source canvas');
});

test('turn by a small angle keeps the size and fills the corners white', async () => {
  const p = await ready();
  const r = await p.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 300; c.height = 200;
    const g = c.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, 300, 200);
    const t = window.P.turn(c, 5);
    return { size: [t.width, t.height], corner: [...t.getContext('2d').getImageData(1, 1, 1, 1).data.slice(0, 3)], mid: [...t.getContext('2d').getImageData(150, 100, 1, 1).data.slice(0, 3)] };
  });
  assert.deepEqual(r.size, [300, 200]);
  assert.deepEqual(r.corner, [255, 255, 255]);
  assert.deepEqual(r.mid, [0, 0, 0]);
});

test('cut: one strip per band, of the band\'s size, paper flattened to white and ink kept dark', async () => {
  const p = await ready();
  const r = await p.evaluate(async () => {
    const s = window.makeScore({ n: 3, seed: 4 }), f = window.P.findLines(s.canvas), out = [];
    for (const b of f.bands) {
      const c = await window.P.cut(f.page, f.x0, f.x1, b.y0, b.y1, b.a);
      const bmp = await createImageBitmap(c.blob), cv = document.createElement('canvas');
      cv.width = bmp.width; cv.height = bmp.height;
      const g = cv.getContext('2d');
      g.drawImage(bmp, 0, 0);
      const d = g.getImageData(0, 0, cv.width, cv.height).data;
      let white = 0, dark = 0;
      for (let i = 0; i < d.length; i += 4) { if (d[i] > 235) white++; else if (d[i] < 90) dark++; }
      const px = d.length / 4;
      out.push({ w: c.w, h: c.h, bw: bmp.width, bh: bmp.height, type: c.blob.type, expW: (f.x1 - f.x0) * f.page.width, expH: (b.y1 - b.y0) * f.page.height, white: white / px, dark: dark / px });
    }
    return out;
  });
  assert.equal(r.length, 3);
  for (const s of r) {
    assert.equal(s.type, 'image/jpeg');
    assert.deepEqual([s.bw, s.bh], [s.w, s.h]);
    assert.ok(Math.abs(s.w - s.expW) <= 1 && Math.abs(s.h - s.expH) <= 1, `strip ${s.w}x${s.h}, band ${s.expW}x${s.expH}`);
    assert.ok(s.white > 0.6, `only ${(s.white * 100).toFixed(0)}% of the strip is clean paper`);
    assert.ok(s.dark > 0.01, 'the ink was washed out');
  }
});

test('cut: a very wide page is scaled down to at most 2800 px', async () => {
  const p = await ready();
  const r = await p.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 4000; c.height = 600;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 4000, 600);
    const s = await window.P.cut(c, 0, 1, 0.25, 0.75, 0);
    return [s.w, s.h];
  });
  assert.deepEqual(r, [2800, 210]);
});

test('closeUps: the whole strip, then enlarged overlapping left and right parts', async () => {
  const p = await ready();
  const r = await p.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 2000; c.height = 200;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 2000, 200);
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg'));
    const url = URL.createObjectURL(blob);
    const size = async (b) => { const i = await createImageBitmap(b); return [i.width, i.height, b.type]; };
    const one = await window.P.closeUps(url, 1), two = await window.P.closeUps(url, 2);
    const wide = document.createElement('canvas');
    wide.width = 5000; wide.height = 300;
    const wideUrl = URL.createObjectURL(await new Promise((ok) => wide.toBlob(ok, 'image/jpeg')));
    return { one: await Promise.all(one.map(size)), two: await Promise.all(two.map(size)), wide: await Promise.all((await window.P.closeUps(wideUrl, 1)).map(size)) };
  });
  assert.deepEqual(r.one, [[2000, 200, 'image/jpeg']]);
  assert.equal(r.two.length, 2);
  // each part is 56% of the width, enlarged to 1560 px, keeping the aspect ratio
  for (const [w, h] of r.two) { assert.equal(w, 1560); assert.ok(Math.abs(h - (1560 * 200) / (2000 * 0.56)) <= 1, `part height ${h}`); }
  assert.deepEqual(r.wide, [[2400, 144, 'image/jpeg']]);
});

test('closeUps in three: left, middle and right, larger than two would be, and under the platform\'s 1.2 megapixels', async () => {
  const p = await ready();
  const r = await p.evaluate(async () => {
    const strip = async (w, h) => { // each fifth of the strip in its own grey, to see which part an image shows
      const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), g = c.getContext('2d');
      for (let i = 0; i < 5; i++) { g.fillStyle = `rgb(${i * 50},0,0)`; g.fillRect((i * w) / 5, 0, w / 5 + 1, h); }
      return URL.createObjectURL(await new Promise((ok) => c.toBlob(ok, 'image/png')));
    };
    const look = async (b) => { const i = await createImageBitmap(b), c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }), g = c.getContext('2d'); g.drawImage(i, 0, 0); const at = (x) => Math.round(g.getImageData(x, 5, 1, 1).data[0] / 50); return { w: i.width, h: i.height, from: at(8), to: at(i.width - 9) }; };
    const all = async (url) => Promise.all((await window.P.closeUps(url, 3)).map(look));
    return { wide: await all(await strip(2000, 360)), tall: await all(await strip(1200, 500)) };
  });
  assert.deepEqual(r.wide.map((x) => [x.w, x.from, x.to]), [[1560, 0, 1], [1560, 1, 3], [1560, 3, 4]]); // 40% each: 0-40, 30-70, 60-100
  for (const x of r.wide) assert.ok(Math.abs(x.h - (1560 * 360) / 800) <= 1, `height ${x.h}`);
  for (const x of r.tall) assert.ok(x.w * x.h <= 1.16e6 && x.w * x.h > 1.1e6 && Math.abs(x.w / x.h - 480 / 500) < 0.01, `${x.w}x${x.h}`);
});

test('cut: in a soft, unevenly lit photo the faint staff lines stay readable, and a hollow notehead stays apart from a solid one', async () => {
  const p = await ready();
  const r = await p.evaluate(async () => {
    const W = 2000, H = 340, gap = 18, top = 130, draw = Object.assign(document.createElement('canvas'), { width: W, height: H }), g = draw.getContext('2d');
    g.fillStyle = '#f0ebe0'; g.fillRect(0, 0, W, H);
    g.fillStyle = g.strokeStyle = 'rgba(20,16,14,.8)';
    for (let k = 0; k < 5; k++) g.fillRect(40, top + k * gap, W - 80, 1.3); // as thin as they are engraved
    const head = (x, y, solid) => { g.beginPath(); g.ellipse(x, y, 9, 6.5, -0.4, 0, 7); g.lineWidth = 3.4; solid ? g.fill() : g.stroke(); g.fillRect(x + 8, y - 60, 1.6, 60); };
    for (let x = 200; x < 1900; x += 100) head(x, top + 1.5 * gap + 1, (x / 100) % 2);
    const soft = Object.assign(document.createElement('canvas'), { width: W, height: H }), q = soft.getContext('2d');
    q.filter = 'blur(2.6px)'; q.drawImage(draw, 0, 0);
    const im = q.getImageData(0, 0, W, H), d = im.data; let s = 5;
    for (let i = 0; i < d.length; i += 4) { s = (s * 16807) % 2147483647; const e = (s / 2147483647 - 0.5) * 20, l = 1 - 0.35 * ((i / 4) % W) / W; for (let k = 0; k < 3; k++) d[i + k] = d[i + k] * l + e; }
    q.putImageData(im, 0, 0);
    const c = await createImageBitmap((await window.P.cut(soft, 0, 1, 0, 1)).blob), o = Object.assign(document.createElement('canvas'), { width: W, height: H }), z = o.getContext('2d', { willReadFrequently: true });
    z.drawImage(c, 0, 0);
    const mean = (x, y, w, h) => { const a = z.getImageData(x, y, w, h).data; let t = 0; for (let i = 0; i < a.length; i += 4) t += a[i]; return t / (a.length / 4); };
    const heads = (solid) => { const v = []; for (let x = 200; x < 1900; x += 100) if ((x / 100) % 2 === solid) v.push(mean(x - 2, top + 1.5 * gap - 1, 4, 4)); return v; };
    return { line: [0, 1, 2, 3, 4].map((k) => mean(1905, top + k * gap, 50, 2)), paper: mean(60, 20, 1880, 30), solid: Math.max(...heads(1)), hollow: Math.min(...heads(0)) };
  });
  assert.ok(r.paper > 250, `paper ${r.paper}`);
  for (const l of r.line) assert.ok(l < 205, `staff lines at ${r.line.map(Math.round)}, paper at ${Math.round(r.paper)}`);
  assert.ok(r.hollow - r.solid > 60, `hollow ${r.hollow}, solid ${r.solid}`);
});

test('findLines: a band reaches 11 staff spaces from the middle line where the page has room, for ledger lines, stems and brackets', async () => {
  const p = await ready();
  const r = await p.evaluate(() => window.lines({ n: 2, gap: 14, spacing: 480, noise: 0.04, seed: 5 }));
  checkBands(r, 2, 'far apart');
  const space = 14 / (300 + 2 * 480);
  for (const [i, b] of r.bands.entries()) assert.ok(b.y1 - r.mids[i] > 10.3 * space && (r.mids[i] - b.y0 > 10.3 * space || b.y0 === 0), `band ${i}: ${((r.mids[i] - b.y0) / space).toFixed(1)} up, ${((b.y1 - r.mids[i]) / space).toFixed(1)} down`);
});

test('thumb: at most 1300 px on the long side, never enlarged', async () => {
  const p = await ready();
  const r = await p.evaluate(async () => {
    const mk = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
    return [await window.P.thumb(mk(2600, 3900)), await window.P.thumb(mk(400, 300))].map((t) => [t.w, t.h, t.blob.type]);
  });
  assert.deepEqual(r, [[867, 1300, 'image/jpeg'], [400, 300, 'image/jpeg']]);
});

test('loadPage: decodes a file and scales it to at most 3600 px', async () => {
  const p = await ready();
  const r = await p.evaluate(async () => {
    const big = Object.assign(document.createElement('canvas'), { width: 4800, height: 1200 });
    const blob = await new Promise((ok) => big.toBlob(ok, 'image/jpeg'));
    const c = await window.P.loadPage(new File([blob], 'page.jpg', { type: 'image/jpeg' }));
    let bad = null;
    try { await window.P.loadPage(new File(['not an image'], 'x.jpg', { type: 'image/jpeg' })); } catch (e) { bad = 'threw'; }
    return { size: [c.width, c.height], bad };
  });
  assert.deepEqual(r.size, [3600, 900]);
  assert.equal(r.bad, 'threw');
  assert.deepEqual(env.errors, []);
});
