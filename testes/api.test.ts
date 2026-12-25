import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { transacao } from '../src/bd.ts';
import { criarAmbiente, type Ambiente } from './apoio.ts';

let a: Ambiente;
before(async () => { a = await criarAmbiente(); await a.entrar(); });
after(() => a.fechar());
beforeEach(async () => {
  a.relogio.agora = new Date('2026-12-24T12:00:00Z');
  await a.bd.query('DELETE FROM cliente');
  await a.pedir('PUT', '/api/definicoes', { precoCentimos: 5000, cortes: 4, prazo: 'nenhum' });
});

const pedidoNovo = (usados = 1, pago = '2026-12-24', telemovel: string | null = null) => ({
  id: id(), nome: 'Rui Exemplo', telemovel, plano: { id: id(), pago, precoCentimos: 5000, cortes: Array.from({ length: usados }, () => id()) },
});
async function criar(...args: Parameters<typeof pedidoNovo>) {
  const p = pedidoNovo(...args);
  assert.equal((await a.pedir('POST', '/api/clientes', p)).estado, 200);
  return p;
}
const cortar = (cliente: string, extra: object = {}) => a.pedir('POST', `/api/clientes/${cliente}/cortes`, { id: id(), ...extra });

test('o ciclo completo: 4 cortes, o 5.º é a renovação, e anular', async () => {
  const c = await criar();
  assert.equal((await cortar(c.id)).corpo.erro, 'corte_no_mesmo_dia');
  assert.equal((await cortar(c.id, { confirmar: true })).corpo.cliente.saldo.restam, 2);
  a.relogio.agora = new Date('2027-01-05T12:00:00Z');
  await cortar(c.id);
  assert.equal((await cortar(c.id, { dia: '2027-01-02' })).corpo.cliente.saldo.tipo, 'renovar');
  assert.equal((await cortar(c.id, { confirmar: true })).corpo.erro, 'plano_gasto');

  const plano = { id: id(), pago: '2027-01-05', precoCentimos: 5500, corteId: id() };
  assert.equal((await a.pedir('POST', `/api/clientes/${c.id}/planos`, plano)).corpo.erro, 'corte_no_mesmo_dia');
  const r = await a.pedir('POST', `/api/clientes/${c.id}/planos`, { ...plano, confirmar: true });
  assert.deepEqual([r.corpo.cliente.saldo.usados, r.corpo.cliente.saldo.restam], [1, 3]);
  const estado = (await a.pedir('GET', '/api/estado')).corpo;
  assert.deepEqual(estado.resumo, { ativos: 1, porRenovar: 0, recebidoCentimos: 5500 });
  assert.equal(estado.hoje, '2027-01-05');
  assert.equal(estado.clientes[0].planos[0].pago, '2026-12-24');

  assert.equal((await a.pedir('DELETE', `/api/clientes/${c.id}/planos/${plano.id}`)).corpo.cliente.planos.length, 1);
  assert.equal((await a.pedir('DELETE', `/api/clientes/${c.id}/planos/${c.plano.id}`)).corpo.erro, 'primeiro_plano');
});

test('repetir um pedido com o mesmo id não duplica; noutro cliente dá erro', async () => {
  const c = pedidoNovo(3);
  const [r1, r2] = await Promise.all([a.pedir('POST', '/api/clientes', c), a.pedir('POST', '/api/clientes', c)]);
  assert.deepEqual([r1.estado, r2.estado, r1.corpo], [200, 200, r2.corpo]);
  assert.deepEqual(r1.corpo.cliente.planos[0].cortes.map((k: any) => k.dia), ['2026-12-24', null, null]);
  assert.equal((await a.pedir('POST', '/api/clientes', { ...c, plano: { ...c.plano, precoCentimos: 1 } })).corpo.erro, 'id_repetido');

  const corte = { id: id(), confirmar: true };
  const url = `/api/clientes/${c.id}`;
  const varios = await Promise.all([1, 2, 3].map(() => a.pedir('POST', `${url}/cortes`, corte)));
  assert.deepEqual(varios.map((r) => [r.estado, r.corpo.cliente.saldo.usados]), [[200, 4], [200, 4], [200, 4]]);
  const plano = { id: id(), pago: '2026-12-24', precoCentimos: 5000, corteId: id(), confirmar: true };
  await a.pedir('POST', `${url}/planos`, plano);
  assert.equal((await a.pedir('POST', `${url}/planos`, plano)).corpo.cliente.planos.length, 2);

  const outro = await criar();
  assert.deepEqual((await cortar(outro.id, corte)).corpo.erro, 'id_repetido');
  assert.equal((await a.pedir('POST', `/api/clientes/${outro.id}/planos`, plano)).corpo.erro, 'id_repetido');
  assert.equal((await a.pedir('DELETE', `/api/clientes/${outro.id}/cortes/${plano.corteId}`)).estado, 404);
  assert.equal((await a.pedir('DELETE', `${url}/cortes/${corte.id}`)).corpo.erro, 'plano_antigo');
  for (let i = 0; i < 2; i++) assert.equal((await a.pedir('DELETE', `${url}/cortes/${plano.corteId}`)).corpo.cliente.saldo.usados, 0);
});

test('dois cortes diferentes ao mesmo tempo não passam do total', async () => {
  const c = await criar(3);
  const rs = await Promise.all([1, 2, 3, 4].map(() => cortar(c.id, { confirmar: true })));
  assert.deepEqual(rs.map((r) => r.estado).sort(), [200, 409, 409, 409]);
});

test('mudar as definições não mexe nos planos antigos; o prazo vale para todos', async () => {
  const c = await criar(1, '2026-11-10');
  await a.pedir('PUT', '/api/definicoes', { precoCentimos: 6000, cortes: 5, prazo: 'perde' });
  const [cliente] = (await a.pedir('GET', '/api/estado')).corpo.clientes;
  assert.deepEqual([cliente.planos[0].total, cliente.planos[0].precoCentimos, cliente.saldo.expirado, cliente.saldo.fim], [4, 5000, true, '2026-12-10']);
  assert.equal((await cortar(c.id)).corpo.erro, 'plano_expirado');
  assert.equal((await cortar(c.id, { dia: '2026-12-10' })).estado, 200);
});

test('telemóvel único, editar e apagar tudo', async () => {
  const c = await criar(1, '2026-12-24', '912 345 678');
  const outro = await criar();
  assert.equal((await a.pedir('PATCH', `/api/clientes/${outro.id}`, { telemovel: '+351912345678' })).corpo.erro, 'telemovel_repetido');
  assert.equal((await a.pedir('PATCH', `/api/clientes/${c.id}`, { telemovel: null, nome: ' Novo  Nome ' })).corpo.cliente.nome, 'Novo Nome');
  for (let i = 0; i < 2; i++) assert.equal((await a.pedir('DELETE', `/api/clientes/${c.id}`)).estado, 200);
  assert.equal((await cortar(c.id)).estado, 404);
  assert.equal((await a.bd.query('SELECT 1 FROM corte')).rowCount, 1);
});

test('anular a criação só apaga o cliente se nada mudou; apagar é incondicional', async () => {
  const anular = (c: ReturnType<typeof pedidoNovo>) =>
    a.pedir('DELETE', `/api/clientes/${c.id}`, { criacao: { planoId: c.plano.id, cortes: [...c.plano.cortes].reverse() } });
  const intacto = await criar(2);
  assert.deepEqual((await anular(intacto)).corpo, { cliente: null });
  assert.equal((await anular(intacto)).estado, 200, 'repetir continua a dar certo');

  const comCorte = await criar(1, '2026-12-20');
  await cortar(comCorte.id);
  const semCorte = await criar(1, '2026-12-20');
  await a.pedir('DELETE', `/api/clientes/${semCorte.id}/cortes/${semCorte.plano.cortes[0]}`);
  const renovado = await criar(4, '2026-12-20');
  await a.pedir('POST', `/api/clientes/${renovado.id}/planos`, { id: id(), pago: '2026-12-24', precoCentimos: 5000 });
  for (const c of [comCorte, semCorte, renovado]) assert.equal((await anular(c)).corpo.erro, 'cliente_mudou');
  assert.equal((await a.pedir('GET', '/api/estado')).corpo.clientes.length, 3);
  assert.equal((await a.pedir('DELETE', `/api/clientes/${comCorte.id}`, { criacao: {} })).estado, 400);
  assert.equal((await a.pedir('DELETE', `/api/clientes/${comCorte.id}`)).estado, 200);

  // Anular e cortar ao mesmo tempo: ou se apagou antes do corte, ou o corte ficou e o cliente também.
  for (let i = 0; i < 10; i++) {
    const c = await criar(1, '2026-12-20');
    const [apagar, corte] = await Promise.all([anular(c), cortar(c.id)]);
    assert.ok([apagar.estado, corte.estado].join() === '200,404' || [apagar.estado, corte.estado].join() === '409,200');
  }
});

test('pedidos mal formados são recusados sem pormenores', async () => {
  const c = await criar();
  const maus: [string, object][] = [
    ['/api/clientes', { ...pedidoNovo(), intruso: 1 }], ['/api/clientes', { ...pedidoNovo(), nome: 'a\u0000b' }],
    ['/api/clientes', pedidoNovo(1, '2026-02-30')], ['/api/clientes', pedidoNovo(1, '2026-12-25')], ['/api/clientes', pedidoNovo(5)],
    [`/api/clientes/${c.id}/cortes`, { id: 'x' }], [`/api/clientes/${c.id}/cortes`, { id: id(), confirmar: 'true' }],
    ['/api/clientes/nada/cortes', { id: id() }],
  ];
  for (const [url, corpo] of maus) {
    const r = await a.pedir('POST', url, corpo);
    assert.equal(r.estado, 400, JSON.stringify(corpo));
    assert.deepEqual(Object.keys(r.corpo), ['erro', 'mensagem']);
  }
  assert.equal((await a.pedir('POST', '/api/clientes', { nome: 'a'.repeat(17_000) })).estado, 413);
});

test('criar em paralelo com o mesmo id e telemóvel nunca diz que o número é de outro', async () => {
  for (let i = 0; i < 15; i++) {
    const c = pedidoNovo(1, '2026-12-24', `9100000${String(i).padStart(2, '0')}`);
    const rs = await Promise.all([1, 2, 3, 4].map(() => a.pedir('POST', '/api/clientes', c)));
    assert.deepEqual(rs.map((r) => r.corpo.erro ?? r.estado), [200, 200, 200, 200]);
  }
});

test('perder a ligação a meio de uma transação dá erro, mas não mata o processo', async () => {
  await assert.rejects(transacao(a.bd, async (tx) => {
    const { rows: [{ pid }] } = await tx.query('SELECT pg_backend_pid() AS pid');
    await a.bd.query('SELECT pg_terminate_backend($1)', [pid]);
    await new Promise((r) => setTimeout(r, 100)); // A ligação cai sem nenhuma instrução em curso.
    await tx.query('SELECT 1');
  }));
  assert.equal((await a.pedir('GET', '/api/estado')).estado, 200);
});
