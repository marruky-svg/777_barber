/**
 * Servidor para testes/ecra.py: a app verdadeira, em http://localhost, com base de dados própria e relógio comandado.
 * Escreve uma linha JSON quando está pronto e depois aceita um comando JSON por linha no stdin, respondendo a cada um.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import pg from 'pg';
import { buildApp } from '../src/app.ts';
import { criarPool, migrar } from '../src/bd.ts';
import { lerConfig } from '../src/config.ts';
import { criarHash } from '../src/password.ts';

const URL_BASE = process.env.TESTE_DATABASE_URL ?? 'postgres://planos:teste@localhost:5432/planos_escrita';
const porta = Number(process.env.PORTA ?? 3977);
const nome = `planos_teste_${randomUUID().replaceAll('-', '')}`;
const admin = new pg.Client({ connectionString: URL_BASE });
await admin.connect();
await admin.query(`CREATE DATABASE ${nome}`);
const url = new URL(URL_BASE);
url.pathname = `/${nome}`;
const bd = criarPool(url.href);
await migrar(bd);
const password = randomBytes(12).toString('hex'); // Só existe nesta base de dados temporária.
await bd.query('INSERT INTO utilizador (nome, password_hash) VALUES ($1, $2)', ['dono', await criarHash(password)]);

let desvio = 0;
const config = lerConfig({ NODE_ENV: 'test', ORIGEM: `http://localhost:${porta}`, DATABASE_URL: url.href, NIVEL_LOG: 'silent', PROXY_CONFIAVEL: '127.0.0.1' });
const app = await buildApp(config, { bd, agora: () => new Date(Date.now() + desvio) });
await app.listen({ host: '127.0.0.1', port: porta });
const responder = (x: object) => process.stdout.write(`${JSON.stringify(x)}\n`);
responder({ porta, password });

for await (const linha of createInterface({ input: process.stdin })) {
  const c = JSON.parse(linha) as { sql?: string; valores?: unknown[]; dias?: number; instante?: string };
  if (c.dias !== undefined) desvio = c.dias * 86_400_000;
  if (c.instante !== undefined) desvio = Date.parse(c.instante) - Date.now();
  responder({ linhas: c.sql ? (await bd.query(c.sql, c.valores ?? [])).rows : [] });
}
// O stdin fechou: o teste acabou.
await app.close();
await bd.end();
await admin.query(`DROP DATABASE ${nome} WITH (FORCE)`);
await admin.end();
