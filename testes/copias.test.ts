/** Corre os scripts de cópia e restauro. Precisa de age, pg_dump e psql instalados; sem eles é saltado. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { migrar } from '../src/bd.ts';
import { criarAmbiente } from './apoio.ts';

const falta = ['age', 'pg_dump', 'psql'].filter((c) => spawnSync(c, ['--version']).error);

test('restaurar uma cópia anterior a uma migração mais recente', { skip: falta.length ? `falta ${falta}` : false }, async () => {
  const amb = await criarAmbiente();
  const pasta = mkdtempSync(join(tmpdir(), 'copias-'));
  try {
    const url = new URL(amb.bdUrl);
    const chave = join(pasta, 'chave.txt'), outra = join(pasta, 'outra.txt');
    for (const f of [chave, outra]) spawnSync('age-keygen', ['-o', f]);
    const env = {
      ...process.env, PGHOST: url.hostname, PGPORT: url.port, PGUSER: url.username, PGPASSWORD: url.password, PGDATABASE: url.pathname.slice(1),
      CHAVE_PUBLICA: /age1\w+/.exec(readFileSync(chave, 'utf8'))![0], PASTA_COPIAS: pasta, RETENCAO_DIAS: '14',
    };
    const correr = (...args: string[]) => spawnSync('sh', args, { env, input: 'sim\n', encoding: 'utf8' });
    const contar = async () => (await amb.bd.query('SELECT count(*)::int AS n FROM cliente')).rows[0].n;

    const criar = async (nome: string) => assert.equal((await amb.pedir('POST', '/api/clientes', {
      id: randomUUID(), nome, plano: { id: randomUUID(), pago: '2026-12-24', precoCentimos: 5000, cortes: [randomUUID()] },
    })).estado, 200);
    await amb.entrar();
    await criar('Antes');
    assert.equal(correr('scripts/copia.sh').status, 0);
    const copia = join(pasta, readdirSync(pasta).find((f) => f.endsWith('.dump.age'))!);
    assert.equal(statSync(copia).mode & 0o777, 0o600);

    // Uma migração posterior à cópia, com uma tabela que depende de cliente.
    await amb.bd.query('CREATE TABLE nota (id int PRIMARY KEY, cliente_id uuid REFERENCES cliente)');
    await amb.bd.query("INSERT INTO migracao (nome) VALUES ('002_nota.sql')");
    await criar('Depois');

    assert.notEqual(correr('scripts/restaurar.sh', copia, outra).status, 0, 'chave errada');
    assert.equal(await contar(), 2, 'com a chave errada nada muda');

    // Duas vezes seguidas, para provar que restaurar não estraga o esquema.
    for (let i = 0; i < 2; i++) {
      const r = correr('scripts/restaurar.sh', copia, chave);
      assert.equal(r.status, 0, r.stderr);
    }
    assert.equal(await contar(), 1);
    assert.equal((await amb.bd.query('SELECT 1 FROM sessao')).rowCount, 0);
    assert.equal((await amb.bd.query("SELECT 1 FROM migracao WHERE nome LIKE '002%'")).rowCount, 0);
    assert.equal((await amb.bd.query("SELECT to_regclass('nota') AS t")).rows[0].t, null);
    const donos = await amb.bd.query("SELECT DISTINCT tableowner = current_user AS meu FROM pg_tables WHERE schemaname = 'public'");
    assert.deepEqual(donos.rows, [{ meu: true }]);
    await migrar(amb.bd);
    await amb.entrar();
    assert.equal((await amb.pedir('GET', '/api/estado')).corpo.clientes[0].nome, 'Antes');
  } finally {
    rmSync(pasta, { recursive: true });
    await amb.fechar();
  }
});
