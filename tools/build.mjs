// One self-contained dist/index.html, for publishing where only a single file is accepted.
import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const safe = (js) => js.replace(/<\/(script)/gi, '<\\/$1');
const { outputFiles } = await build({ entryPoints: ['site/app.js'], bundle: true, format: 'esm', target: 'safari17', write: false, charset: 'utf8' });
const parts = {
  '<script src="vexflow.js"></script>': `<script>${safe(await readFile('site/vexflow.js', 'utf8'))}</script>`,
  '<script type="module" src="app.js"></script>': `<script type="module">${safe(outputFiles[0].text)}</script>`,
};
let html = await readFile('site/index.html', 'utf8');
for (const [tag, inline] of Object.entries(parts)) {
  if (!html.includes(tag)) throw new Error(`site/index.html no longer has ${tag}`);
  html = html.replace(tag, () => inline);
}
await mkdir('dist', { recursive: true });
await writeFile('dist/index.html', html);
console.log(`dist/index.html ${(html.length / 1024).toFixed(0)} KB`);
