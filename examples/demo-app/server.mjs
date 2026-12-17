// Sample app for capture (phase 3): fictional signup, no dependencies and no external network.
// Usage: node server.mjs [public-folder]   (port in PORT, default 4173; listens only on 127.0.0.1)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.argv[2] ?? path.join(here, 'public'));
const port = Number(process.env.PORT ?? 4173);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
export const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'POST' && url.pathname === '/api/signup') {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 10_000) req.destroy();
    });
    req.on('end', () => {
      let data = {};
      try {
        data = JSON.parse(raw);
      } catch {}
      const name = String(data.name ?? '').trim();
      const email = String(data.email ?? '').trim();
      // the password is never logged or returned
      if (!name) return send(res, 422, JSON.stringify({ ok: false, field: 'name', error: 'Enter your name.' }));
      if (!EMAIL.test(email)) return send(res, 422, JSON.stringify({ ok: false, field: 'email', error: 'This email looks incomplete.' }));
      if (String(data.password ?? '').length < 8) return send(res, 422, JSON.stringify({ ok: false, field: 'password', error: 'The password needs 8 characters or more.' }));
      console.log(`signup ok: ${name.split(' ')[0]}`);
      return send(res, 201, JSON.stringify({ ok: true, firstName: name.split(' ')[0] }));
    });
    return;
  }
  const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const file = path.resolve(root, rel);
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, 'not found', 'text/plain; charset=utf-8');
  send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] ?? 'application/octet-stream');
});

server.listen(port, '127.0.0.1', () => console.log(`sample app at http://localhost:${port}/`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
