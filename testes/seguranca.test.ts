import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { MAX_GLOBAL, MAX_POR_IP } from '../src/limites.ts';
import { criarAmbiente, type Ambiente } from './apoio.ts';

const INICIO = new Date('2026-12-24T12:00:00Z').getTime();
const MINUTO = 60_000, DIA = 1440 * MINUTO;
let a: Ambiente, inicio = INICIO;
before(async () => { a = await criarAmbiente(); });
after(() => a.fechar());
beforeEach(() => { inicio += 200 * DIA; a.relogio.agora = new Date(inicio); a.cookie = ''; });
const passar = (ms: number) => { a.relogio.agora = new Date(a.relogio.agora.getTime() + ms); };
const deIp = (ip: string) => ({ 'x-forwarded-for': ip });

test('tudo em /api exige sessão, exceto entrar e saude', async () => {
  const x = randomUUID();
  const rotas = [
    ['GET', '/api/estado'], ['PUT', '/api/definicoes'], ['POST', '/api/clientes'], ['PATCH', `/api/clientes/${x}`], ['DELETE', `/api/clientes/${x}`],
    ['POST', `/api/clientes/${x}/cortes`], ['DELETE', `/api/clientes/${x}/cortes/${x}`], ['POST', `/api/clientes/${x}/planos`],
    ['DELETE', `/api/clientes/${x}/planos/${x}`], ['POST', '/api/sair'], ['GET', '/api/nao-existe'],
  ] as const;
  for (const [metodo, url] of rotas) assert.equal((await a.pedir(metodo, url)).estado, 401, url);
  assert.deepEqual((await a.pedir('GET', '/api/saude')).corpo, { ok: true });
});

test('cookie, token guardado só em hash, sair e prazos da sessão', async () => {
  const r = await a.entrar();
  const cookie = [r.cabecalhos['set-cookie']].flat()[0] as string;
  for (const parte of ['__Host-sessao=', 'HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) assert.ok(cookie.includes(parte), parte);
  assert.ok(!/domain/i.test(cookie));
  const { rows } = await a.bd.query("SELECT encode(token_hash, 'base64') AS h FROM sessao");
  assert.ok(!cookie.includes(rows[0].h));

  passar(29 * DIA); assert.equal((await a.pedir('GET', '/api/estado')).estado, 200);
  passar(29 * DIA); assert.equal((await a.pedir('GET', '/api/estado')).estado, 200);
  passar(29 * DIA); assert.equal((await a.pedir('GET', '/api/estado')).estado, 200);
  passar(4 * DIA); assert.equal((await a.pedir('GET', '/api/estado')).estado, 401, '90 dias no total');
  await a.entrar();
  passar(31 * DIA); assert.equal((await a.pedir('GET', '/api/estado')).estado, 401, '30 dias sem uso');
  await a.entrar();
  assert.equal((await a.pedir('POST', '/api/sair')).estado, 200);
  assert.equal((await a.pedir('GET', '/api/estado')).estado, 401);
});

test('escritas de outra origem ou noutro formato são recusadas', async () => {
  await a.entrar();
  const corpo = { precoCentimos: 1, cortes: 1, prazo: 'nenhum' };
  for (const origin of ['https://mau.exemplo', 'null', '']) assert.equal((await a.pedir('PUT', '/api/definicoes', corpo, { origin })).estado, 403);
  assert.equal((await a.pedir('PUT', '/api/definicoes', corpo, { 'content-type': 'text/plain' })).estado, 415);
  const semOrigem = await a.app.inject({ method: 'PUT', url: '/api/definicoes', headers: { cookie: a.cookie }, payload: corpo });
  assert.equal(semOrigem.statusCode, 403);
});

test('login: limite por IP que acaba sozinho e não se contorna com X-Forwarded-For', async () => {
  for (let i = 0; i < MAX_POR_IP; i++) assert.equal((await a.entrar('errada', deIp(`6.6.6.${i}, 9.9.9.9`))).estado, 401);
  assert.equal((await a.entrar(undefined, deIp('9.9.9.9'))).estado, 429);
  assert.equal((await a.entrar(undefined, deIp('8.8.8.8'))).estado, 200);
  passar(15 * MINUTO);
  assert.equal((await a.entrar(undefined, deIp('9.9.9.9'))).estado, 200);
});

test('login: com o limite global gasto, o aparelho do dono continua a entrar', async () => {
  await a.entrar();
  const doDono = a.cookie;
  a.cookie = '';
  for (let i = 0; i < MAX_GLOBAL; i++) assert.equal((await a.entrar('errada', deIp(`7.7.${i}.1`))).estado, 401);
  assert.equal((await a.entrar(undefined, deIp('5.5.5.5'))).estado, 429);
  a.cookie = doDono;
  assert.equal((await a.entrar()).estado, 200);
});

test('utilizador inexistente e password errada dão a mesma resposta', async () => {
  const r1 = await a.pedir('POST', '/api/entrar', { utilizador: 'outro', password: 'errada' });
  const r2 = await a.entrar('errada');
  assert.deepEqual([r1.estado, r1.corpo], [r2.estado, r2.corpo]);
});

test('cabeçalhos de segurança e logs sem dados pessoais', async () => {
  const pagina = await a.app.inject('/');
  const csp = String(pagina.headers['content-security-policy']);
  assert.ok(csp.includes("default-src 'none'") && csp.includes("frame-ancestors 'none'") && !csp.includes('unsafe'));
  assert.ok(pagina.headers['strict-transport-security']);
  assert.equal(pagina.headers['x-content-type-options'], 'nosniff');
  assert.equal(pagina.headers['referrer-policy'], 'no-referrer');

  await a.entrar();
  assert.equal((await a.pedir('GET', '/api/estado?nome=Segredo')).cabecalhos['cache-control'], 'no-store');
  for (const url of ['/%61pi/estado', '/%61pi/nada', '/api/%zz', '/nada']) assert.equal((await a.app.inject(url)).headers['cache-control'], 'no-store', url);
  assert.equal(pagina.headers['cache-control'], 'no-cache');
  const linhas = a.logs.length;
  await a.pedir('GET', '/api/saude');
  assert.equal(a.logs.length, linhas);
  const corpo = () => ({ id: randomUUID(), nome: 'Nome Segredo', telemovel: '912345678', plano: { id: randomUUID(), pago: '2026-01-01', precoCentimos: 1, cortes: [] } });
  assert.equal((await a.pedir('POST', '/api/clientes', corpo())).estado, 200);
  assert.equal((await a.pedir('POST', '/api/clientes', corpo())).estado, 409);
  await a.bd.query('ALTER TABLE cliente ADD CONSTRAINT avaria CHECK (nome = \'Nome Segredo\')');
  const avaria = await a.pedir('POST', '/api/clientes', { ...corpo(), nome: 'Outro Segredo', telemovel: null });
  assert.deepEqual([avaria.estado, avaria.corpo.erro], [500, 'erro_interno']);
  const logs = a.logs.join('');
  assert.ok(logs.includes('erro interno'));
  for (const proibido of ['Segredo', '912345678', 'uma password', 'sessao=']) assert.ok(!logs.includes(proibido), proibido);
});
