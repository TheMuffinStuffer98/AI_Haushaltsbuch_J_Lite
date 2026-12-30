// Kleiner lokaler Testserver. Liegt unter /assistent/ wie bei GitHub Pages.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../haushaltsbuch/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.gz': 'application/gzip' };

createServer(async (request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://x').pathname);
  if (!path.startsWith('/assistent/')) { response.writeHead(302, { location: '/assistent/' }).end(); return; }
  const file = normalize(join(root, path.slice('/assistent/'.length) || 'index.html'));
  try {
    if (!file.startsWith(normalize(root))) throw new Error('außerhalb');
    const body = await readFile(file);
    response.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' }).end(body);
  } catch { response.writeHead(404).end('Nicht gefunden'); }
}).listen(8123, '127.0.0.1', () => console.log('http://localhost:8123/assistent/'));
