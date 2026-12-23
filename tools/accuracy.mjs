// npm run accuracy [dir or files]: how well Claude read the score, from reading reports copied out of the check view
// ("Reading accuracy", then "Copy reading report"). Counts are worked out again from what was read (r0) and the corrected
// text (now), so a better compare() applies to old reports too. Totals are per prompt version (prompts.js PROMPT_VERSION).
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compare, sum } from '../site/accuracy.js';

const DIR = fileURLToPath(new URL('../test/fixtures/readings/', import.meta.url));
const COLS = [['notes', 'notes'], ['right', 'right'], ['pitch', 'pitch'], ['length', 'length'], ['missing', 'missed'], ['extra', 'extra'], ['added', '+meas'], ['removed', '-meas'], ['pct', '%']];

const args = process.argv.slice(2);
const files = [];
for (const a of args.length ? args : [DIR]) {
  const s = await stat(a).catch(() => null);
  if (s?.isDirectory()) files.push(...(await readdir(a)).filter((f) => f.endsWith('.json')).sort().map((f) => join(a, f)));
  else if (s) files.push(a);
}
const reports = [];
for (const f of files) {
  try {
    const r = JSON.parse(await readFile(f, 'utf8'));
    if (r?.kind === 'reading-report' && Array.isArray(r.lines)) reports.push({ f, r });
    else console.log(`${basename(f)}: not a reading report, skipped`);
  } catch (e) { console.log(`${basename(f)}: can't be read (${e.message}), skipped`); }
}
if (!reports.length) {
  console.log(`No reading reports in ${args.join(', ') || DIR}.
To collect one: open the piece in the artifact, read a photo, check every line against the photo and correct it,
then in the check view tap "Reading accuracy" and "Copy reading report" (or download it). Save the text as
test/fixtures/readings/<piece>.json and run npm run accuracy again.`);
  process.exit(0);
}

const table = (rows) => {
  const head = ['', ...COLS.map(([, t]) => t)], body = rows.map(([name, c]) => [name, ...COLS.map(([k]) => (c[k] == null ? '–' : String(c[k])))]);
  const w = head.map((_, i) => Math.max(...[head, ...body].map((r) => r[i].length)));
  return [head, ...body].map((r) => r.map((x, i) => (i ? x.padStart(w[i]) : x.padEnd(w[i]))).join('  ')).join('\n');
};
const groups = new Map();
for (const { f, r } of reports) {
  const rows = r.lines.map((l) => {
    const c = l?.r0 && l?.now ? compare(l.r0, l.now) : l?.counts || {};
    const v = (l?.prompt || r.prompt || 'unknown') + (r.synthetic ? ' (synthetic)' : '');
    (groups.get(v) || groups.set(v, []).get(v)).push(c);
    return [`line ${l?.line ?? '?'}`, c];
  });
  console.log(`\n${basename(f)}${r.title ? ` · ${r.title}` : ''}${r.synthetic ? ' · SYNTHETIC, not a real reading' : ''}`);
  console.log(table([...rows, ['total', sum(rows.map(([, c]) => c))]]));
}
console.log('\nBy prompt version');
console.log(table([...groups].map(([v, cs]) => [v, sum(cs)])));
console.log(`\nnotes: in the corrected text. right: pitch and length as read. pitch: read as another pitch. length: right pitch, wrong length or tie.
missed: not read. extra: read but not there. +meas/-meas: measures missed or made up. %: right of notes. Only corrections count.`);
