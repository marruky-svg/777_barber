// Constrói dist/, pronto a publicar tal e qual. Uso: npm run build
//
// O código, o estilo e a letra vão para uma pasta com o nome da versão (app-<versão>/). A versão é um resumo do
// conteúdo: se nada mudar, é a mesma. Uma página nunca consegue carregar ficheiros de outra versão.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

process.chdir(join(import.meta.dirname, '..'));
const TMP = '.construcao';
const sha = (dados, formato) => createHash('sha256').update(dados).digest(formato);
const ficheiros = (pasta) => readdirSync(pasta, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile()).map((f) => relative(pasta, join(f.parentPath, f.name)).split(sep).join('/')).sort();

rmSync(TMP, { recursive: true, force: true });
rmSync('dist', { recursive: true, force: true });
const tsc = (...args) => execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', ...args], { stdio: 'inherit' });
tsc('-p', 'tsconfig.json', '--noEmit', 'false', '--rootDir', 'src', '--outDir', `${TMP}/js`);
tsc('-p', 'tsconfig.sw.json', '--rootDir', 'src', '--outDir', `${TMP}/sw`);

cpSync('publico', `${TMP}/publico`, { recursive: true });
const resumo = createHash('sha256');
for (const f of ficheiros(TMP)) resumo.update(`${f}\0`).update(readFileSync(join(TMP, f)));
const versao = resumo.digest('hex').slice(0, 10);
const pasta = `app-${versao}`;

mkdirSync('dist');
cpSync(`${TMP}/publico`, 'dist', { recursive: true });
cpSync(`${TMP}/js`, `dist/${pasta}`, { recursive: true });
for (const f of ['app.css', 'logo.svg', 'letra']) renameSync(`dist/${f}`, `dist/${pasta}/${f}`);
const pagina = readFileSync('dist/index.html', 'utf8').replaceAll('{{VERSAO}}', versao).replaceAll('{{PASTA}}', pasta);
writeFileSync('dist/index.html', pagina);

const lista = ficheiros('dist').map((f) => [f, sha(readFileSync(join('dist', f)), 'base64')]);
const sw = readFileSync(`${TMP}/sw/sw.js`, 'utf8');
if (/^\s*(import|export)\b/m.test(sw)) throw new Error('sw.js não pode ter import nem export.');
writeFileSync('dist/sw.js', `const VERSAO = ${JSON.stringify(versao)};\nconst PAGINA = 'index.html';\nconst FICHEIROS = ${JSON.stringify(lista)};\n${sw}`);
rmSync(TMP, { recursive: true });
console.log(`dist/ pronto, versão ${versao}, ${lista.length + 1} ficheiros.`);
