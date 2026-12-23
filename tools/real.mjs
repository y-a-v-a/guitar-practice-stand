// Real pages: photos with a transcription made apart from the app (test/fixtures/real/<piece>.json, not in git).
//   npm run real                   score every saved reading (real/readings/<piece>.<name>.json) against the transcription
//   npm run real -- cut <folder>   run the photos through the app's scan and write, per line, the images and prompt.txt Claude would
//                                  get, and lines.jpg with the boxes drawn on the page. A reader's answers go beside them as answer.json.
//   npm run real -- save <folder> <name>   gather those answers into real/readings, to be scored
import { access, copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compare, compareSound } from '../site/accuracy.js';
import { tidy } from '../site/backup.js';
import { meter, resolve } from '../site/music.js';
import { HEADER, PROMPT, PROMPT_VERSION } from '../site/prompts.js';
import { serve } from './serve.mjs';

const FIX = fileURLToPath(new URL('../test/fixtures/', import.meta.url)), REAL = join(FIX, 'real');
const json = async (f) => JSON.parse(await readFile(f, 'utf8'));
export async function pieces() {
  const files = await readdir(REAL).catch(() => []), out = [];
  for (const f of files.filter((x) => x.endsWith('.json')).sort()) { const p = await json(join(REAL, f)); if (p.kind === 'score-truth') out.push({ ...p, name: f.slice(0, -5), file: join(FIX, p.photo) }); }
  return out;
}
export async function readings(name) {
  const files = await readdir(join(REAL, 'readings')).catch(() => []);
  return Promise.all(files.filter((f) => f.startsWith(name + '.') && f.endsWith('.json')).sort().map(async (f) => ({ ...(await json(join(REAL, 'readings', f))), file: f })));
}
// The meter line i starts in unless it prints its own, as readLine in app.js gives it to the prompt: where the lines before it end,
// also after a change within a line. null for the first.
export const meterBefore = (lines, i) => resolve(lines.slice(0, i)).at(-1)?.time ?? null;
export const withMeter = (lines) => lines.map((l, i) => ({ ...l, time: meter(l?.time).ok ? l.time : meterBefore(lines, i) || '4/4' }));

// in the page: the photo through scan.js, as app.js does it; images as base64
export const scanPhoto = (page, url, images = true) => page.evaluate(async ([url, images]) => {
  const P = await import('/scan.js'), b64 = async (b) => { const a = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode(...a.subarray(i, i + 8192)); return btoa(s); };
  const f = P.findLines(await P.loadPage(await (await fetch(url)).blob())), out = { bands: f.bands, x0: f.x0, x1: f.x1, lines: [] };
  if (!images) return out;
  for (const b of f.bands) {
    const src = URL.createObjectURL((await P.cut(f.page, f.x0, f.x1, b.y0, b.y1, b.a)).blob);
    out.lines.push(await Promise.all([...(await P.closeUps(src, 1)), ...(await P.closeUps(src, 3))].map(b64)));
  }
  out.top = await b64((await P.thumb(f.page)).blob);
  const c = Object.assign(document.createElement('canvas'), { width: f.page.width / 2, height: f.page.height / 2 }), g = c.getContext('2d');
  g.drawImage(f.page, 0, 0, c.width, c.height);
  g.lineWidth = 3;
  f.bands.forEach((b, i) => { g.strokeStyle = i % 2 ? '#d00' : '#00d'; g.strokeRect(f.x0 * c.width, b.y0 * c.height, (f.x1 - f.x0) * c.width, (b.y1 - b.y0) * c.height); });
  out.boxes = await b64(await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85)));
  return out;
}, [url, images]);

async function cut(dir) {
  const { chromium } = await import('playwright'), server = await serve(0), browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/?mock`);
    for (const p of await pieces()) {
      const r = await scanPhoto(page, `/test/fixtures/${p.photo}`), to = join(dir, p.name), put = (f, d) => writeFile(join(to, f), Buffer.from(d, 'base64'));
      await mkdir(to, { recursive: true });
      await put('lines.jpg', r.boxes);
      for (const [i, imgs] of r.lines.entries()) {
        const line = `line${i + 1}`;
        await mkdir(join(to, line), { recursive: true });
        for (const [k, d] of [...imgs, ...(i ? [] : [r.top])].entries()) await put(`${line}/image${k + 1}.jpg`, d);
        await writeFile(join(to, line, 'prompt.txt'), PROMPT({ parts: 3, time: meterBefore(p.lines, i) }) + (i ? '' : HEADER(5)));
      }
      console.log(`${p.name}: ${r.bands.length} lines found, ${p.lines.length} on the page`);
    }
  } finally { await browser.close(); server.closeAllConnections(); server.close(); }
}

async function save(dir, name) {
  await mkdir(join(REAL, 'readings'), { recursive: true });
  for (const p of await pieces()) {
    const lines = [];
    for (let i = 1; await access(join(dir, p.name, `line${i}`)).then(() => true, () => false); i++) lines.push(await json(join(dir, p.name, `line${i}`, 'answer.json')).catch(() => null));
    if (!lines.some(Boolean)) { console.log(`${p.name}: no answers`); continue; }
    const to = join(REAL, 'readings', `${p.name}.${name}.json`);
    if (await access(to).then(() => true, () => false)) await copyFile(to, to + '.bak');
    await writeFile(to, JSON.stringify({ kind: 'blind-reading', prompt: PROMPT_VERSION, lines }, null, 1) + '\n');
    console.log(`${to}: ${lines.filter(Boolean).length} lines`);
  }
}

async function score() {
  const all = await pieces();
  if (!all.length) return console.log(`No transcriptions in ${REAL}.`);
  for (const p of all) for (const r of await readings(p.name)) {
    const want = withMeter(p.lines), got = withMeter(r.lines.map((l) => (l ? tidy(l) : null)));
    let notes = 0, right = 0;
    console.log(`\n${r.file} (prompt ${r.prompt})`);
    want.forEach((l, i) => {
      const s = compareSound(got[i], l), v = compare(got[i], l);
      notes += s.notes; right += s.right;
      console.log(`  line ${i + 1}: ${s.right} of ${s.notes} notes sound right, ${s.extra} extra; ${v.pct}% in the same voice too${s.wrong.map((w) => '\n    ' + w).join('')}`);
    });
    if (r.lines.length !== p.lines.length) console.log(`  ${r.lines.length} lines read, ${p.lines.length} on the page`);
    console.log(`  total: ${right} of ${notes}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [what, dir, name] = process.argv.slice(2);
  if (what === 'cut' && dir) await cut(dir);
  else if (what === 'save' && dir && name) await save(dir, name);
  else if (!what) await score();
  else console.log('npm run real [-- cut <folder> | -- save <folder> <name>]');
}
