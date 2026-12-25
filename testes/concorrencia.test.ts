/** Pedidos ao mesmo tempo. O resultado final confirma-se diretamente na base de dados. */
import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { comum, pedidoCliente } from './ajudas.ts';
import { criarAmbiente, type Ambiente } from './apoio.ts';

let a: Ambiente, t: ReturnType<typeof comum>;
const HOJE = '2026-12-24';
before(async () => { a = await criarAmbiente(); t = comum(a); await a.entrar(); });
after(() => a.fechar());
beforeEach(async () => { await a.bd.query('DELETE FROM cliente'); await t.definir('nenhum'); });

const vezes = <T>(n: number, f: (i: number) => Promise<T>) => Promise.all(Array.from({ length: n }, (_, i) => f(i)));
const contar = (rs: { estado: number; corpo: any }[]) => {
  const soma: Record<string, number> = {};
  for (const r of rs) { const k = r.estado === 200 ? '200' : `${r.estado} ${r.corpo.erro}`; soma[k] = (soma[k] ?? 0) + 1; }
  return soma;
};
/** Por plano, pela ordem: [total, cortes]. */
const naBd = async (cliente: string) => (await a.bd.query(
  'SELECT p.ordem, p.total, p.extra, count(k.id)::int AS cortes FROM plano p LEFT JOIN corte k ON k.plano_id = p.id WHERE cliente_id = $1 GROUP BY p.id ORDER BY ordem', [cliente])).rows;

test('20 cortes diferentes ao mesmo tempo com 1 por usar: entra exatamente um', async () => {
  for (let ronda = 0; ronda < 10; ronda++) {
    const c = await t.criar('2026-12-01', 3);
    assert.deepEqual(contar(await vezes(20, () => t.cortar(c.id, { confirmar: true }))), { 200: 1, '409 plano_gasto': 19 });
    assert.deepEqual(await naBd(c.id), [{ ordem: 1, total: 4, extra: 0, cortes: 4 }]);
  }
});

test('20 cortes ao mesmo tempo sem confirmar: só um corte nesse dia', async () => {
  const c = await t.criar('2026-12-01', 1);
  assert.deepEqual(contar(await vezes(20, () => t.cortar(c.id))), { 200: 1, '409 corte_no_mesmo_dia': 19 });
  assert.equal((await naBd(c.id))[0].cortes, 2);
});

test('o mesmo corte 20 vezes ao mesmo tempo: uma linha, 20 respostas iguais', async () => {
  const c = await t.criar('2026-12-01', 1), corte = id();
  const rs = await vezes(20, () => t.cortar(c.id, { id: corte }));
  assert.deepEqual(contar(rs), { 200: 20 });
  for (const r of rs) assert.deepEqual(r.corpo, rs[0]!.corpo);
  assert.equal((await naBd(c.id))[0].cortes, 2);
});

test('o mesmo id de corte em clientes diferentes ao mesmo tempo: só um fica com ele', async () => {
  const cs = await vezes(6, () => t.criar('2026-12-01', 1)), corte = id();
  assert.deepEqual(contar(await Promise.all(cs.map((c) => t.cortar(c.id, { id: corte })))), { 200: 1, '409 id_repetido': 5 });
  assert.equal((await a.bd.query('SELECT 1 FROM corte WHERE id = $1', [corte])).rowCount, 1);
});

test('a mesma renovação 20 vezes: um plano; renovações diferentes em "perde": só uma', async () => {
  const c = await t.criar('2026-12-01', 4), plano = { id: id(), corteId: id() };
  assert.deepEqual(contar(await vezes(20, () => t.renovar(c.id, HOJE, plano))), { 200: 20 });
  assert.deepEqual((await naBd(c.id)).map((p) => [p.ordem, p.cortes]), [[1, 4], [2, 1]]);

  await t.definir('perde');
  const d = await t.criar('2026-12-01', 4);
  assert.deepEqual(contar(await vezes(20, () => t.renovar(d.id, HOJE))), { 200: 1, '409 plano_por_gastar': 19 });
  assert.equal((await naBd(d.id)).length, 2);
});

test('renovações diferentes ao mesmo tempo em "nenhum": ordens seguidas e sobras certas', async () => {
  const c = await t.criar('2026-12-01', 1);
  assert.deepEqual(contar(await vezes(8, () => t.renovar(c.id, HOJE))), { 200: 8 });
  assert.deepEqual((await naBd(c.id)).map((p) => [p.ordem, p.total, p.extra]), Array.from({ length: 9 }, (_, i) => [i + 1, i ? 3 + 4 * i : 4, i ? 4 * i - 1 : 0]));
});

test('renovar e cortar ao mesmo tempo: nunca se perde nem se inventa um corte', async () => {
  for (let ronda = 0; ronda < 15; ronda++) {
    const c = await t.criar('2026-12-01', 3);
    const [corte, plano] = await Promise.all([t.cortar(c.id), t.renovar(c.id, HOJE)]);
    assert.deepEqual([corte.estado, plano.estado], [200, 200]);
    const ps = await naBd(c.id);
    // Pagou 8 cortes e usou 4, seja qual for a ordem: sobram sempre 4.
    assert.equal(ps[1].total - ps[1].cortes, 4, JSON.stringify(ps));
    assert.equal(ps[0].cortes + ps[1].cortes, 4);
  }
});

test('apagar um corte e registar outro ao mesmo tempo: o total nunca passa', async () => {
  for (let ronda = 0; ronda < 15; ronda++) {
    const c = await t.criar('2026-12-01', 4);
    const [apagar, corte] = await Promise.all([t.pedir('DELETE', `/api/clientes/${c.id}/cortes/${c.plano.cortes[3]}`), t.cortar(c.id)]);
    assert.equal(apagar.estado, 200);
    assert.ok(corte.estado === 200 || corte.corpo.erro === 'plano_gasto', JSON.stringify(corte.corpo));
    assert.equal((await naBd(c.id))[0].cortes, corte.estado === 200 ? 4 : 3);
  }
});

test('anular a renovação e cortar ao mesmo tempo: o corte aceite nunca desaparece', async () => {
  for (let ronda = 0; ronda < 15; ronda++) {
    const c = await t.criar('2026-12-01', 4), plano = id(), corte = id();
    await t.renovar(c.id, '2026-12-20', { id: plano, corteId: id() });
    const [anular, cortar] = await Promise.all([t.pedir('DELETE', `/api/clientes/${c.id}/planos/${plano}`), t.cortar(c.id, { id: corte })]);
    const existe = (await a.bd.query('SELECT 1 FROM corte WHERE id = $1', [corte])).rowCount;
    assert.equal(existe, cortar.estado === 200 ? 1 : 0);
    assert.notEqual(anular.estado, cortar.estado, 'só um dos dois pode ter sucesso');
  }
});

test('apagar o cliente enquanto se corta e renova: fica sem nada e sem erros 500', async () => {
  for (let ronda = 0; ronda < 15; ronda++) {
    const c = await t.criar('2026-12-01', 1);
    const rs = await Promise.all([t.cortar(c.id), t.pedir('DELETE', `/api/clientes/${c.id}`), t.renovar(c.id, HOJE), t.pedir('PATCH', `/api/clientes/${c.id}`, { nome: 'X' })]);
    for (const r of rs) assert.ok(r.estado === 200 || r.corpo.erro === 'cliente_inexistente', JSON.stringify(r.corpo));
    const { rows: [n] } = await a.bd.query('SELECT (SELECT count(*) FROM cliente)::int + (SELECT count(*) FROM plano)::int + (SELECT count(*) FROM corte)::int AS n');
    assert.equal(n.n, 0);
  }
});

test('o mesmo telemóvel em clientes diferentes ao mesmo tempo: só um', async () => {
  const rs = await vezes(10, () => t.pedir('POST', '/api/clientes', pedidoCliente(HOJE, 1, { telemovel: '912345678' })));
  assert.deepEqual(contar(rs), { 200: 1, '409 telemovel_repetido': 9 });
  assert.deepEqual([(await a.bd.query('SELECT 1 FROM cliente')).rowCount, (await a.bd.query('SELECT 1 FROM plano')).rowCount], [1, 1]);
});

test('o mesmo cliente com telemóvel, criado 5 vezes ao mesmo tempo: todas as respostas iguais', async () => {
  // Muitas rondas: se houver corrida entre as duas chaves únicas (id e telemóvel), aparece em poucas delas.
  const soma: Record<string, number> = {};
  for (let ronda = 0; ronda < 300; ronda++) {
    const c = pedidoCliente(HOJE, 1, { telemovel: String(910_000_000 + ronda) });
    for (const [k, n] of Object.entries(contar(await vezes(5, () => t.pedir('POST', '/api/clientes', c))))) soma[k] = (soma[k] ?? 0) + n;
  }
  assert.equal((await a.bd.query('SELECT 1 FROM cliente')).rowCount, 300);
  assert.deepEqual(soma, { 200: 1500 });
});
