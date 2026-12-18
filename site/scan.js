// Photo -> straightened page -> one clean strip per line of music.

const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
const toBlob = (c, q = 0.86) => new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('image'))), 'image/jpeg', q));

export async function loadPage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, 3600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = canvas(img.naturalWidth * k, img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally { URL.revokeObjectURL(url); }
}

export function turn(src, deg) {
  const q = Math.abs(deg % 180) === 90, r = (deg * Math.PI) / 180;
  const c = canvas(q ? src.height : src.width, q ? src.width : src.height), g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.translate(c.width / 2, c.height / 2);
  g.rotate(r);
  g.drawImage(src, -src.width / 2, -src.height / 2);
  src.width = src.height = 1;
  return c;
}

// dark pixels against their own neighbourhood, so shadows on the page don't count
function binary(src, W) {
  const H = Math.round((src.height * W) / src.width), c = canvas(W, H), g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H).data, sum = new Float64Array((W + 1) * (H + 1)), lum = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0, row = 0; x < W; x++) {
    const i = y * W + x, v = (d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2]) / 10;
    lum[i] = v; row += v;
    sum[(y + 1) * (W + 1) + x + 1] = sum[y * (W + 1) + x + 1] + row;
  }
  const bin = new Uint8Array(W * H), R = 11;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const x0 = Math.max(0, x - R), x1 = Math.min(W, x + R + 1), y0 = Math.max(0, y - R), y1 = Math.min(H, y + R + 1);
    const m = (sum[y1 * (W + 1) + x1] - sum[y0 * (W + 1) + x1] - sum[y1 * (W + 1) + x0] + sum[y0 * (W + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    if (lum[y * W + x] < m * 0.9 - 4) bin[y * W + x] = 1;
  }
  return { bin, lum, W, H };
}

function skew(src) {
  const { bin, W, H } = binary(src, 700), pts = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (bin[y * W + x]) pts.push(x, y);
  let best = 0, top = -1;
  const score = (a) => {
    const k = Math.tan((a * Math.PI) / 180), row = new Float32Array(H + 200);
    for (let i = 0; i < pts.length; i += 2) { const y = Math.round(pts[i + 1] - (pts[i] - W / 2) * k) + 100; if (y >= 0 && y < row.length) row[y]++; }
    let s = 0;
    for (let i = 1; i < row.length; i++) s += (row[i] - row[i - 1]) ** 2;
    return s;
  };
  for (let a = -6; a <= 6; a += 0.5) { const s = score(a); if (s > top) { top = s; best = a; } }
  const mid = best;
  for (let a = mid - 0.4; a <= mid + 0.41; a += 0.1) { const s = score(a); if (s > top) { top = s; best = a; } }
  return best;
}

// returns {page, bands:[{y0,y1}], x0, x1} in fractions of the page
export function findLines(page) {
  const a = skew(page);
  if (Math.abs(a) > 0.15) page = turn(page, -a);
  const { bin, lum, W, H } = binary(page, 1100);
  // faint staff lines: darker than the paper just above and below, averaged along the line
  for (let y = 4; y < H - 4; y++) for (let x = 3; x < W - 3; x++) {
    const at = (r) => { let s = 0; for (let k = -3; k <= 3; k++) s += lum[r * W + x + k]; return s; };
    if (at(y) < Math.min(at(y - 3), at(y + 3)) * 0.965) bin[y * W + x] = 1;
  }
  // long horizontal runs only, tolerating a pixel of wobble: staff lines survive, notes and text don't
  const run = new Uint8Array(W * H), L = 42;
  const dark = (x, y) => bin[y * W + x] || (y > 0 && bin[(y - 1) * W + x]) || (y < H - 1 && bin[(y + 1) * W + x]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W;) {
    if (!dark(x, y)) { x++; continue; }
    let e = x, gap = 0;
    while (e < W && gap < 4) { if (dark(e, y)) gap = 0; else gap++; e++; }
    e -= gap;
    if (e - x >= L) for (let i = x; i < e; i++) if (bin[y * W + i]) run[y * W + i] = 1;
    x = e + 1;
  }
  // look for five evenly spaced lines in narrow slices of the page, then follow each staff across, so tilt and curl don't matter
  const N = 20, sw = W / N, rows = Array.from({ length: N }, () => new Float32Array(H));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (run[y * W + x]) rows[(x / sw) | 0][y]++;
  const peak = rows.map((r) => r.map((v, y) => Math.min(sw, v + (r[y - 1] || 0) + (r[y + 1] || 0))));
  const staff = (r, y, g) => { const v = []; for (let k = -2; k <= 2; k++) v.push(r[Math.round(y + k * g)] || 0); v.sort((p, q) => p - q); return v[1] < sw * 0.4 ? 0 : (2 * v[0] + v[1]) / 3; };
  let gap = 8, top = -1;
  for (let g = 5; g <= 24; g += 0.5) {
    let s = 0;
    for (const r of peak) for (let y = Math.ceil(2 * g); y < H - 2 * g; y++) { const v = staff(r, y, g); if (v > sw * 0.6) s += v; }
    if (s > top * 1.04) { top = s; gap = g; }
  }
  const paths = [];
  peak.forEach((r, i) => {
    const v = Array.from({ length: H }, (_, y) => staff(r, y, gap)), found = [];
    for (const y of [...v.keys()].filter((q) => v[q]).sort((p, q) => v[q] - v[p])) if (found.every((f) => Math.abs(f - y) > gap * 5)) found.push(y);
    for (const y of found) {
      const p = paths.filter((q) => i > q.at(-1)[0] && i - q.at(-1)[0] < 6 && Math.abs(q.at(-1)[1] - y) < gap * 1.3).sort((q, t) => Math.abs(q.at(-1)[1] - y) - Math.abs(t.at(-1)[1] - y))[0];
      p ? p.push([i, y]) : paths.push([[i, y]]);
    }
  });
  const staves = paths.filter((p) => p.length >= N * 0.3).map((p) => {
    const n = p.length, mx = p.reduce((s, q) => s + q[0], 0) / n, my = p.reduce((s, q) => s + q[1], 0) / n;
    const k = p.reduce((s, q) => s + (q[0] - mx) * (q[1] - my), 0) / (p.reduce((s, q) => s + (q[0] - mx) ** 2, 0) || 1);
    return { y: my + k * ((N - 1) / 2 - mx), k: k / sw, n };
  }).sort((p, q) => q.n - p.n);
  const keep = [];
  for (const s of staves) if (keep.every((k) => Math.abs(k.y - s.y) > gap * 5)) keep.push(s);
  keep.sort((p, q) => p.y - q.y);
  if (!keep.length || keep.length > 20) return { page, bands: [], x0: 0, x1: 1 };
  const mids = keep.map((k) => k.y), reach = gap * 8.5, bands = mids.map((m, i) => {
    const up = i ? (mids[i - 1] + m) / 2 - gap * 1.4 : m - reach, dn = i < mids.length - 1 ? (m + mids[i + 1]) / 2 + gap * 1.4 : m + reach;
    return { y0: Math.max(0, m - reach, up) / H, y1: Math.min(H, m + reach, dn) / H, a: Math.atan(keep[i].k) };
  });
  const col = new Float32Array(W);
  for (const m of mids) for (let y = Math.max(0, Math.round(m - gap * 5)); y < Math.min(H, m + gap * 5); y++) for (let x = 0; x < W; x++) col[x] += run[y * W + x];
  const cut = Math.max(...col) * 0.25, xs = [...col.keys()].filter((x) => col[x] > cut);
  const x0 = Math.max(0, xs[0] - gap * 4) / W, x1 = Math.min(W, xs.at(-1) + gap * 3) / W;
  return { page, bands, x0: x1 - x0 > 0.3 ? x0 : 0, x1: x1 - x0 > 0.3 ? x1 : 1 };
}

// flatten paper tone and shadows, keep ink
function clean(c) {
  const g = c.getContext('2d', { willReadFrequently: true }), img = g.getImageData(0, 0, c.width, c.height), d = img.data, W = c.width, H = c.height;
  const B = Math.max(16, Math.round(W / 60)), bw = Math.ceil(W / B), bh = Math.ceil(H / B), bg = new Float32Array(bw * bh);
  const hist = new Uint32Array(256);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    hist.fill(0);
    let n = 0;
    for (let y = by * B; y < Math.min(H, (by + 1) * B); y += 2) for (let x = bx * B; x < Math.min(W, (bx + 1) * B); x += 2) { const i = (y * W + x) * 4; hist[(d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10 | 0]++; n++; }
    let k = 255, left = n * 0.2;
    while (k > 0 && (left -= hist[k]) > 0) k--;
    bg[by * bw + bx] = k;
  }
  const sm = bg.map((_, i) => { let s = 0, n = 0; const x = i % bw, y = (i / bw) | 0; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (x + a >= 0 && x + a < bw && y + b >= 0 && y + b < bh) { s += bg[(y + b) * bw + x + a]; n++; } return Math.max(40, s / n); });
  for (let y = 0; y < H; y++) {
    const fy = Math.min(bh - 1, Math.max(0, y / B - 0.5)), y0 = fy | 0, y1 = Math.min(bh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = Math.min(bw - 1, Math.max(0, x / B - 0.5)), x0 = fx | 0, x1 = Math.min(bw - 1, x0 + 1), tx = fx - x0;
      const p = (sm[y0 * bw + x0] * (1 - tx) + sm[y0 * bw + x1] * tx) * (1 - ty) + (sm[y1 * bw + x0] * (1 - tx) + sm[y1 * bw + x1] * tx) * ty;
      const i = (y * W + x) * 4, v = (d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10 / p;
      d[i] = d[i + 1] = d[i + 2] = v > 0.9 ? 255 : Math.max(0, (v - 0.25) / 0.65) * 255;
    }
  }
  g.putImageData(img, 0, 0);
}

export async function cut(page, x0, x1, y0, y1, a = 0) {
  const sw = (x1 - x0) * page.width, sh = (y1 - y0) * page.height, k = Math.min(1, 2800 / sw), c = canvas(sw * k, sh * k);
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.translate(c.width / 2, c.height / 2);
  g.scale(k, k);
  g.rotate(-a);
  g.drawImage(page, (-(x0 + x1) / 2) * page.width, (-(y0 + y1) / 2) * page.height);
  g.setTransform(1, 0, 0, 1, 0, 0);
  clean(c);
  return { blob: await toBlob(c), w: c.width, h: c.height };
}

// the whole strip plus enlarged left and right parts, for reading small noteheads
export async function closeUps(src, parts = 2) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const W = img.naturalWidth, H = img.naturalHeight, w = parts === 1 ? 1 : 0.56, out = [];
  for (let i = 0; i < parts; i++) {
    const width = parts === 1 ? Math.min(W, 2400) : 1560, c = canvas(width, (width * H) / (W * w)), g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, i * (1 - w) * W, 0, w * W, H, 0, 0, c.width, c.height);
    out.push(await toBlob(c));
  }
  return out;
}

export async function thumb(page, max = 1300) {
  const k = Math.min(1, max / Math.max(page.width, page.height)), c = canvas(page.width * k, page.height * k);
  c.getContext('2d').drawImage(page, 0, 0, c.width, c.height);
  return { blob: await toBlob(c, 0.8), w: c.width, h: c.height };
}
