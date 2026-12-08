// Локальный просмотр демо-версии так, как её покажет GitHub Pages:
// только статические файлы из _site, в подпапке /Blindchess/, без API и MongoDB.
// Запуск: npm run build:pages && npm run preview:pages → http://localhost:4173/Blindchess/
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = fileURLToPath(new URL('../_site', import.meta.url));
const base = '/Blindchess/';
const port = Number(process.env.PORT) || 4173;
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8',
};

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (!path.startsWith(base)) { res.writeHead(302, { Location: base }); res.end(); return; }
  const file = normalize(join(site, path.slice(base.length) || 'index.html'));
  if (!file.startsWith(site + sep) && file !== site) { res.writeHead(403); res.end(); return; }
  try {
    const body = await readFile(file.endsWith(sep) ? join(file, 'index.html') : file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h1>404</h1>');
  }
}).listen(port, '127.0.0.1', () => console.log(`Демо-версия: http://localhost:${port}${base}`));
