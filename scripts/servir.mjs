// Serve dist/ em http://localhost:4777/planos/, numa subpasta como no GitHub Pages. Uso: npm run servir [porta]
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';

const RAIZ = process.env.PASTA ?? join(import.meta.dirname, '..', 'dist');
const BASE = '/planos/';
const porta = Number(process.argv[2] ?? 4777);
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

createServer((req, res) => {
  const caminho = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const ficheiro = join(RAIZ, normalize(`/${caminho.slice(BASE.length) || 'index.html'}`));
  if (!caminho.startsWith(BASE) || !existsSync(ficheiro) || !statSync(ficheiro).isFile()) {
    res.writeHead(404).end('Não existe');
    return;
  }
  // max-age como no GitHub Pages, para apanhar problemas de ficheiros velhos.
  res.writeHead(200, { 'content-type': TIPOS[extname(ficheiro)] ?? 'application/octet-stream', 'cache-control': 'max-age=600' });
  createReadStream(ficheiro).pipe(res);
}).listen(porta, '127.0.0.1', () => console.log(`http://localhost:${porta}${BASE}`));
