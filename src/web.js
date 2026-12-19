import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi } from './chess-rooms.js';

// موقع "اركيد": صفحات ثابتة من مجلد web/ (الشطرنج حالياً)
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../web');
const ROUTES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/chess': ['chess.html', 'text/html; charset=utf-8'],
  '/chess.html': ['chess.html', 'text/html; charset=utf-8'],
  '/chess.js': ['chess.js', 'text/javascript; charset=utf-8'],
  '/shop': ['shop.html', 'text/html; charset=utf-8'],
  '/shop.html': ['shop.html', 'text/html; charset=utf-8'],
};

export function startWeb(ctx = {}) {
  const port = Number(process.env.PORT) || 3000;
  const server = http.createServer((req, res) => {
    const url = (req.url ?? '/').split('?')[0];
    if (url.startsWith('/api/')) return handleApi(req, res, ctx).catch((e) => { console.error('[web] api:', e); if (!res.headersSent) res.writeHead(500); res.end(); });
    const route = ROUTES[url];
    if (!route || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404');
    }
    fs.readFile(path.join(ROOT, route[0]), (err, data) => {
      if (err) { res.writeHead(500); return res.end('error'); }
      res.writeHead(200, {
        'Content-Type': route[1],
        'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : data);
    });
  });
  server.on('error', (e) => console.error('[web] خطأ:', e.message));
  server.listen(port, '0.0.0.0', () => console.log(`[web] اركيد شغال على المنفذ ${port} 🕹️`));
}
