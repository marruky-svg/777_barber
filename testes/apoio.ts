/** Cada ficheiro de testes cria a sua base de dados e apaga-a no fim. */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { buildApp } from '../src/app.ts';
import { criarPool, migrar } from '../src/bd.ts';
import { lerConfig } from '../src/config.ts';
import { criarHash } from '../src/password.ts';

const URL_BASE = process.env.TESTE_DATABASE_URL ?? 'postgres://planos:teste@localhost:5432/planos_escrita';
export const ORIGEM = 'https://planos.teste';
export const PASSWORD = 'uma password de teste';

export interface Ambiente {
  app: FastifyInstance;
  bd: pg.Pool;
  bdUrl: string;
  relogio: { agora: Date };
  logs: string[];
  cookie: string;
  pedir(metodo: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, corpo?: unknown, cabecalhos?: Record<string, string>): Promise<{ estado: number; corpo: any; cabecalhos: Record<string, any> }>;
  entrar(password?: string, cabecalhos?: Record<string, string>): ReturnType<Ambiente['pedir']>;
  fechar(): Promise<void>;
}

export async function criarAmbiente(): Promise<Ambiente> {
  const nome = `planos_teste_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client({ connectionString: URL_BASE });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${nome}`);
  const url = new URL(URL_BASE);
  url.pathname = `/${nome}`;
  const bd = criarPool(url.href);
  await migrar(bd);
  await bd.query('INSERT INTO utilizador (nome, password_hash) VALUES ($1, $2)', ['dono', await criarHash(PASSWORD)]);

  const relogio = { agora: new Date('2026-12-24T12:00:00Z') };
  const logs: string[] = [];
  const config = lerConfig({ NODE_ENV: 'test', ORIGEM, DATABASE_URL: url.href, PROXY_CONFIAVEL: '127.0.0.1' });
  const app = await buildApp(config, { bd, agora: () => relogio.agora, saidaLog: { write: (l) => { logs.push(l); } } });

  const amb: Ambiente = {
    app, bd, bdUrl: url.href, relogio, logs, cookie: '',
    async pedir(metodo, url, corpo, cabecalhos = {}) {
      const escrita = metodo !== 'GET';
      const r = await app.inject({
        method: metodo, url,
        headers: { cookie: amb.cookie, ...(escrita && { origin: ORIGEM, 'content-type': 'application/json' }), ...cabecalhos },
        ...(escrita && { payload: JSON.stringify(corpo ?? {}) }),
      });
      return { estado: r.statusCode, corpo: r.json(), cabecalhos: r.headers };
    },
    async entrar(password = PASSWORD, cabecalhos = {}) {
      const r = await amb.pedir('POST', '/api/entrar', { utilizador: 'dono', password }, cabecalhos);
      if (r.estado === 200) amb.cookie = [r.cabecalhos['set-cookie']].flat().map((c: string) => c.split(';')[0]).join('; ');
      return r;
    },
    async fechar() {
      await app.close();
      await bd.end();
      await admin.query(`DROP DATABASE ${nome} WITH (FORCE)`);
      await admin.end();
    },
  };
  return amb;
}
