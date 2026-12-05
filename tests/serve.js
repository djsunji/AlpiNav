/* Kleiner Dateiserver für die Tests der Artefakt-Fassung. Er setzt eine Inhaltsrichtlinie wie im Artefakt:
   eigene Dateien sind erlaubt, alles Fremde (Karten, Schriften, Abfragen) ist gesperrt. */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };
const CSP = ["default-src 'none'", "script-src 'self' 'unsafe-inline' blob: https://cdnjs.cloudflare.com", "style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com",
  "img-src 'self' data: blob:", "font-src 'self' data:", "connect-src 'self'", "worker-src 'self' blob:", "child-src blob:"].join('; ');

function serve(dir, opts = {}) {
  const hits = {};
  const server = http.createServer((req, res) => {
    let rel = decodeURIComponent(req.url.split('?')[0]);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(dir, rel);
    if (!file.startsWith(path.resolve(dir)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      hits['404 ' + rel] = (hits['404 ' + rel] || 0) + 1;
      res.writeHead(404); res.end('nicht gefunden'); return;
    }
    hits[rel] = (hits[rel] || 0) + 1;
    const head = { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' };
    if (opts.csp !== false) head['content-security-policy'] = CSP;
    res.writeHead(200, head);
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    resolve({ url: 'http://127.0.0.1:' + server.address().port + '/', hits, close: () => new Promise(r => server.close(r)) });
  }));
}

module.exports = { serve, CSP };
