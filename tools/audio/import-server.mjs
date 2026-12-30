/**
 * Serves unpacked source recordings to import.html, and saves the clips it exports. Loopback only.
 *   node tools/audio/import-server.mjs <unpacked-packs-dir> [port]   then open http://localhost:<port>/
 */
import { createServer } from 'node:http';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(process.argv[2]);
const out = resolve(here, '../../src/soundscape/recordings');
const port = Number(process.argv[3] ?? 5192);
const walk = (dir) => readdirSync(dir).flatMap((name) => { const p = join(dir, name); return statSync(p).isDirectory() ? walk(p) : [p]; });

createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/') { res.setHeader('content-type', 'text/html'); return res.end(readFileSync(join(here, 'import.html'))); }
    if (['/picks.json', '/targets.json'].includes(url.pathname)) { res.setHeader('cache-control', 'no-store'); return res.end(readFileSync(join(here, url.pathname.slice(1)))); }
    if (url.pathname === '/list') return res.end(JSON.stringify(walk(source).filter((p) => /\.(ogg|wav|mp3|flac)$/i.test(p)).map((p) => relative(source, p).split(sep).join('/'))));
    if (url.pathname === '/raw') {
      const file = resolve(source, url.searchParams.get('f') ?? '');
      if (!file.startsWith(source + sep)) throw new Error('outside source');
      return res.end(readFileSync(file));
    }
    // Same-origin only: another page in the browser must not be able to write files here.
    if (url.pathname === '/save' && req.method === 'POST' && req.headers.origin === `http://localhost:${port}`) {
      const name = url.searchParams.get('name') ?? '';
      if (!/^[A-Za-z0-9-]+\.ogg$/.test(name)) throw new Error('bad name');
      const parts = [];
      req.on('data', (part) => parts.push(part)).on('end', () => { mkdirSync(out, { recursive: true }); writeFileSync(join(out, name), Buffer.concat(parts)); res.end('ok'); });
      return undefined;
    }
    res.statusCode = 404; return res.end();
  } catch (error) { res.statusCode = 400; return res.end(String(error)); }
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
