import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

/** Tanto serve a pool como um cliente dentro de uma transação. */
export type Executor = Pick<pg.PoolClient, 'query'>;

export function criarPool(url: string): pg.Pool {
  const pool = new pg.Pool({
    connectionString: url,
    max: 5,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
    lock_timeout: 5_000,
    idle_in_transaction_session_timeout: 15_000,
  });
  // Sem isto, uma ligação parada que caia (base de dados reiniciada) deitava a app abaixo.
  pool.on('error', () => {});
  return pool;
}

export async function transacao<T>(pool: pg.Pool, fazer: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  const tx = await pool.connect();
  let estragada = false;
  // Enquanto está fora da pool, um erro da ligação sem ninguém a ouvir deitava o processo abaixo.
  // A instrução em curso (ou a seguinte) falha na mesma, e o erro segue por aí.
  const aoCair = () => { estragada = true; };
  tx.on('error', aoCair);
  try {
    await tx.query('BEGIN');
    const resultado = await fazer(tx);
    await tx.query('COMMIT');
    return resultado;
  } catch (erro) {
    await tx.query('ROLLBACK').catch(() => { estragada = true; });
    throw erro;
  } finally {
    tx.off('error', aoCair);
    tx.release(estragada);
  }
}

const PASTA_MIGRACOES = new URL('../migracoes/', import.meta.url);
const CADEADO_MIGRACOES = 777_001;

/** Aplica por ordem os ficheiros de migracoes/ que ainda não correram. Tudo ou nada. */
export async function migrar(pool: pg.Pool): Promise<void> {
  const ficheiros = (await readdir(PASTA_MIGRACOES)).filter((f) => f.endsWith('.sql')).sort();
  await transacao(pool, async (tx) => {
    // Duas instâncias a arrancar ao mesmo tempo: a segunda espera aqui. O cadeado sai com a transação.
    await tx.query('SET LOCAL lock_timeout = 0');
    await tx.query('SET LOCAL statement_timeout = 0');
    await tx.query('SELECT pg_advisory_xact_lock($1)', [CADEADO_MIGRACOES]);
    await tx.query('CREATE TABLE IF NOT EXISTS migracao (nome text PRIMARY KEY, aplicada_em timestamptz NOT NULL DEFAULT now())');
    const feitas = new Set((await tx.query<{ nome: string }>('SELECT nome FROM migracao')).rows.map((l) => l.nome));
    for (const nome of ficheiros.filter((f) => !feitas.has(f))) {
      await tx.query(await readFile(new URL(nome, PASTA_MIGRACOES), 'utf8'));
      await tx.query('INSERT INTO migracao (nome) VALUES ($1)', [nome]);
    }
  });
}
