// App de exemplo para a captura (fase 3): cadastro fictício, sem dependências e sem rede externa.
// Uso: node server.mjs [pasta-publica]   (porta em PORT, padrão 4173; escuta só em 127.0.0.1)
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
  if (req.method === 'POST' && url.pathname === '/api/cadastro') {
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
      const nome = String(data.nome ?? '').trim();
      const email = String(data.email ?? '').trim();
      // a senha nunca é registrada nem devolvida
      if (!nome) return send(res, 422, JSON.stringify({ ok: false, campo: 'nome', erro: 'Informe seu nome.' }));
      if (!EMAIL.test(email)) return send(res, 422, JSON.stringify({ ok: false, campo: 'email', erro: 'Esse e-mail parece incompleto.' }));
      if (String(data.senha ?? '').length < 8) return send(res, 422, JSON.stringify({ ok: false, campo: 'senha', erro: 'A senha precisa de 8 caracteres ou mais.' }));
      console.log(`cadastro ok: ${nome.split(' ')[0]}`);
      return send(res, 201, JSON.stringify({ ok: true, primeiroNome: nome.split(' ')[0] }));
    });
    return;
  }
  const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const file = path.resolve(root, rel);
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, 'não encontrado', 'text/plain; charset=utf-8');
  send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] ?? 'application/octet-stream');
});

server.listen(port, '127.0.0.1', () => console.log(`app de exemplo em http://localhost:${port}/`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
