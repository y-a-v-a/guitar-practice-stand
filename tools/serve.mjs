// Dev server for site/. "/" runs without a host; "/?mock" injects test/host.js as window.claude.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.jpg': 'image/jpeg' };

export const serve = (port = 5173, dir = 'site') => new Promise((ok) => {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const path = normalize(url.pathname === '/' ? '/index.html' : url.pathname);
    try {
      let body = await readFile(path.startsWith('/test/') ? join(root, path) : join(root, dir, path));
      if (path === '/index.html' && url.searchParams.has('mock')) body = String(body).replace('<head>', () => '<head><script src="/test/host.js"></script>');
      res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  server.listen(port, '127.0.0.1', () => ok(server));
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await serve();
  console.log('http://localhost:5173/        no host: example piece only\nhttp://localhost:5173/?mock   fake Claude, storage and user');
}
