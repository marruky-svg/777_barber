/** A API contra PostgreSQL real: cada rota com sucesso e falha, e cada regra numerada da especificação. */
import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { comum, ids, pedidoCliente, recusado } from './ajudas.ts';
import { criarAmbiente, PASSWORD, type Ambiente } from './apoio.ts';

let a: Ambiente, t: ReturnType<typeof comum>;
const HOJE = '2026-12-24';
before(async () => { a = await criarAmbiente(); t = comum(a); });
after(() => a.fechar());
beforeEach(async () => {
  t.as(`${HOJE}T12:00:00Z`);
  a.cookie = '';
  assert.equal((await a.entrar()).estado, 200);
  await a.bd.query('DELETE FROM cliente');
  await t.definir('nenhum');
});
/** O relógio salta meses nalguns testes: entra-se outra vez para a sessão não acabar a meio. */
async function saltar(instante: string) { t.as(instante); a.cookie = ''; assert.equal((await a.entrar()).estado, 200); }
const contar = async (tabela: 'cliente' | 'plano' | 'corte') => (await a.bd.query(`SELECT 1 FROM ${tabela}`)).rowCount;

test('entrar, sair e saude', async () => {
  a.cookie = '';
  assert.deepEqual((await t.pedir('GET', '/api/saude')).corpo, { ok: true });
  for (const corpo of [{}, { utilizador: 'dono' }, { utilizador: 'dono', password: 1 }, { utilizador: 'dono', password: 'x', mais: 1 }, []]) {
    recusado(await t.pedir('POST', '/api/entrar', corpo), 400, 'pedido_invalido');
  }
  recusado(await a.entrar('errada'), 401, 'credenciais_erradas');
  recusado(await t.pedir('POST', '/api/entrar', { utilizador: 'ninguem', password: PASSWORD }), 401, 'credenciais_erradas');
  await a.bd.query('DELETE FROM sessao');
  await a.entrar();
  assert.equal((await t.pedir('GET', '/api/estado')).estado, 200);
  const antigo = a.cookie;
  assert.equal((await t.pedir('POST', '/api/sair')).estado, 200);
  a.cookie = antigo;
  recusado(await t.pedir('GET', '/api/estado'), 401, 'sem_sessao');
  assert.equal((await a.bd.query('SELECT 1 FROM sessao')).rowCount, 0);
});

test('estado: forma completa da resposta', async () => {
  const c = await t.criar('2026-12-20', 2, { nome: 'Ana', telemovel: '912345678' });
  assert.deepEqual(await t.estado(), {
    hoje: HOJE,
    definicoes: { precoCentimos: 5000, cortes: 4, prazo: 'nenhum' },
    resumo: { ativos: 1, porRenovar: 0, recebidoCentimos: 5000 },
    clientes: [{
      id: c.id, nome: 'Ana', telemovel: '351912345678',
      planos: [{ id: c.plano.id, pago: '2026-12-20', precoCentimos: 5000, total: 4, extra: 0, cortes: [{ id: c.plano.cortes[0], dia: '2026-12-20' }, { id: c.plano.cortes[1], dia: null }] }],
      saldo: { usados: 2, restam: 2, fim: null, expirado: false, tipo: 'ativo', podeRenovar: true, transitam: 2 },
    }],
  });
});

test('regras 1 e 2: o corte do pagamento é o 1.º dos 4 e o 5.º só entra num plano novo', async () => {
  const c = await t.criar('2026-12-01');
  for (const [dia, restam] of [['2026-12-05', 2], ['2026-12-10', 1], ['2026-12-15', 0]] as const) {
    assert.equal((await t.cortar(c.id, { dia })).corpo.cliente.saldo.restam, restam);
  }
  recusado(await t.cortar(c.id), 409, 'plano_gasto');
  const { cliente } = (await t.renovar(c.id, HOJE, { corteId: id() })).corpo;
  assert.deepEqual([cliente.planos.length, cliente.saldo.usados, cliente.saldo.restam, cliente.planos[1].cortes[0].dia], [2, 1, 3, HOJE]);
});

test('regra 3: não há nenhuma coluna de saldo; apagar um corte por fora muda a conta', async () => {
  const c = await t.criar(HOJE, 3);
  await a.bd.query('DELETE FROM corte WHERE id = $1', [c.plano.cortes[2]]);
  assert.equal((await t.estado()).clientes[0].saldo.restam, 2);
  const { rows } = await a.bd.query("SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public'");
  assert.ok(!rows.some((r) => /saldo|restam|usados/.test(r.c)));
});

test('regra 4: prazo de um mês, último dia, dia seguinte e corte esquecido', async () => {
  await saltar('2027-01-31T12:00:00Z');
  for (const prazo of ['perde', 'acumula']) {
    await saltar('2027-01-31T12:00:00Z');
    await t.definir(prazo);
    const c = await t.criar('2027-01-31');
    await saltar('2027-02-28T23:59:59Z');
    const ultimo = await t.cortar(c.id);
    assert.deepEqual([ultimo.estado, ultimo.corpo.cliente.saldo.fim, ultimo.corpo.cliente.saldo.expirado], [200, '2027-02-28', false], prazo);
    t.as('2027-03-01T00:00:00Z');
    recusado(await t.cortar(c.id), 409, 'plano_expirado', prazo);
    const esquecido = await t.cortar(c.id, { dia: '2027-02-15' });
    assert.deepEqual([esquecido.estado, esquecido.corpo.cliente.saldo.expirado, esquecido.corpo.cliente.saldo.restam], [200, true, 1]);
    assert.equal((await t.cortar(c.id, { dia: '2027-02-16' })).estado, 200);
    recusado(await t.cortar(c.id, { dia: '2027-02-17' }), 409, 'plano_gasto');
  }
});

test('regra 5: preço e cortes copiados; mudar as definições a meio só muda os planos seguintes', async () => {
  const c = await t.criar('2026-12-01');
  await t.definir('nenhum', 6, 7000);
  let [cliente] = (await t.estado()).clientes;
  assert.deepEqual([cliente.planos[0].total, cliente.planos[0].precoCentimos, cliente.saldo.restam], [4, 5000, 3]);
  cliente = (await t.renovar(c.id, HOJE, { precoCentimos: 7000 })).corpo.cliente;
  assert.deepEqual(cliente.planos.map((p: any) => [p.total, p.extra, p.precoCentimos]), [[4, 0, 5000], [9, 3, 7000]]);
  await t.definir('nenhum', 1, 1);
  [cliente] = (await t.estado()).clientes;
  assert.deepEqual(cliente.planos.map((p: any) => p.total), [4, 9]);
});

test('regra 6: sobras em cadeia por várias renovações, e "perde" recusa e zera', async () => {
  const c = await t.criar('2026-12-01');
  for (const total of [7, 11, 15]) {
    const { cliente } = (await t.renovar(c.id, HOJE)).corpo;
    assert.deepEqual([cliente.planos.at(-1).total, cliente.planos.at(-1).extra, cliente.saldo.restam], [total, total - 4, total]);
  }
  await t.definir('perde');
  recusado(await t.renovar(c.id, HOJE), 409, 'plano_por_gastar');
  await saltar('2027-01-25T12:00:00Z');
  const { cliente } = (await t.renovar(c.id, '2027-01-25', { corteId: id() })).corpo;
  assert.deepEqual([cliente.planos.at(-1).total, cliente.planos.at(-1).extra, cliente.saldo.restam], [4, 0, 3]);
});

test('regra 7: dois cortes no mesmo dia pedem confirmação, no corte e na renovação', async () => {
  const c = await t.criar(HOJE);
  recusado(await t.cortar(c.id), 409, 'corte_no_mesmo_dia');
  recusado(await t.cortar(c.id, { confirmar: false, dia: HOJE }), 409, 'corte_no_mesmo_dia');
  assert.equal(await contar('corte'), 1);
  assert.equal((await t.cortar(c.id, { confirmar: true })).estado, 200);
  recusado(await t.renovar(c.id, HOJE, { corteId: id() }), 409, 'corte_no_mesmo_dia');
  assert.equal(await contar('plano'), 1);
  assert.equal((await t.renovar(c.id, HOJE)).estado, 200, 'renovar sem corte não precisa de confirmação');
  recusado(await t.cortar(c.id), 409, 'corte_no_mesmo_dia', 'o corte de hoje está no plano anterior, mas é do mesmo cliente');
});

test('regra 8: datas entre o pagamento e hoje', async () => {
  recusado(await t.pedir('POST', '/api/clientes', pedidoCliente('2026-12-25')), 400, 'data_no_futuro');
  const c = await t.criar('2026-12-10');
  recusado(await t.cortar(c.id, { dia: '2026-12-09' }), 400, 'data_antes_do_plano');
  recusado(await t.cortar(c.id, { dia: '2026-12-25' }), 400, 'data_no_futuro');
  recusado(await t.renovar(c.id, '2026-12-25'), 400, 'data_no_futuro');
  recusado(await t.renovar(c.id, '2026-12-09'), 400, 'data_antes_do_plano');
  for (const dia of ['2026-02-29', '2026-13-01', '2026-00-10', '2026-1-1', '24-12-2026', '2026-12-24T00:00:00Z', '', null, 20261224]) {
    recusado(await t.cortar(c.id, { dia }), 400, 'pedido_invalido', String(dia));
    recusado(await t.renovar(c.id, dia as string), 400, 'pedido_invalido', String(dia));
  }
  assert.equal(await contar('corte'), 1);
});

test('regra 8: hoje muda à meia-noite de Lisboa, também nas mudanças de hora', async () => {
  const casos: [string, string][] = [
    ['2026-12-31T23:59:59Z', '2026-12-31'], ['2027-01-01T00:00:00Z', '2027-01-01'],
    ['2027-03-27T23:59:59Z', '2027-03-27'], ['2027-03-28T22:59:59Z', '2027-03-28'], ['2027-03-28T23:00:00Z', '2027-03-29'],
    ['2027-07-31T22:59:59Z', '2027-07-31'], ['2027-07-31T23:00:00Z', '2027-08-01'],
    ['2027-10-30T23:00:00Z', '2027-10-31'], ['2027-10-31T23:59:59Z', '2027-10-31'], ['2027-11-01T00:00:00Z', '2027-11-01'],
  ];
  const c = await t.criar(HOJE, 0);
  await a.bd.query('UPDATE plano SET total = 20');
  for (const [instante, dia] of casos) {
    await saltar(instante);
    assert.equal((await t.estado()).hoje, dia, instante);
    assert.equal((await t.cortar(c.id, { confirmar: true })).corpo.cliente.planos[0].cortes.at(-1).dia, dia, instante);
  }
});

test('regra 9: cliente a meio, de 0 ao total', async () => {
  for (let usados = 0; usados <= 4; usados++) {
    const c = await t.criar('2026-12-10', usados);
    const { planos: [p], saldo } = (await t.estado()).clientes.find((x: any) => x.id === c.id);
    assert.deepEqual(p.cortes.map((k: any) => k.dia), ['2026-12-10', null, null, null].slice(0, usados));
    assert.deepEqual([saldo.restam, saldo.tipo], [4 - usados, ['renovar', 'ultimo'][4 - usados] ?? 'ativo']);
  }
  const antes = await contar('cliente');
  recusado(await t.pedir('POST', '/api/clientes', pedidoCliente(HOJE, 5)), 400, 'cortes_a_mais');
  assert.deepEqual([await contar('cliente'), await contar('plano')], [antes, antes], 'nada fica a meio');
});

test('regra 10: apagar cortes e anular a renovação', async () => {
  const c = await t.criar('2026-12-01', 2);
  const url = `/api/clientes/${c.id}`;
  recusado(await t.pedir('DELETE', `${url}/planos/${c.plano.id}`), 409, 'primeiro_plano');
  const plano = id(), corteId = id();
  await t.renovar(c.id, '2026-12-20', { id: plano, corteId });
  recusado(await t.pedir('DELETE', `${url}/cortes/${c.plano.cortes[0]}`), 409, 'plano_antigo');
  recusado(await t.pedir('DELETE', `${url}/planos/${c.plano.id}`), 409, 'plano_antigo');
  const extra = id();
  await t.cortar(c.id, { id: extra });
  recusado(await t.pedir('DELETE', `${url}/planos/${plano}`), 409, 'plano_com_cortes');
  assert.equal((await t.pedir('DELETE', `${url}/cortes/${extra}`)).corpo.cliente.saldo.usados, 1);
  const { cliente } = (await t.pedir('DELETE', `${url}/planos/${plano}`)).corpo;
  assert.deepEqual([cliente.planos.length, cliente.saldo.restam], [1, 2], 'volta tudo ao que era');
  assert.equal(await contar('corte'), 2, 'o corte da renovação sai com ela');
  assert.equal((await t.pedir('DELETE', `${url}/cortes/${c.plano.cortes[0]}`)).corpo.cliente.saldo.usados, 1, 'o 1.º corte do plano atual também se apaga');
});

test('regra 11: apagar um cliente apaga tudo o que é dele, e só dele', async () => {
  const c = await t.criar('2026-12-01', 2), outro = await t.criar('2026-12-01', 3);
  await t.renovar(c.id, HOJE, { corteId: id() });
  assert.deepEqual((await t.pedir('DELETE', `/api/clientes/${c.id}`)).corpo, { cliente: null });
  assert.deepEqual([await contar('cliente'), await contar('plano'), await contar('corte')], [1, 1, 3]);
  assert.equal((await t.estado()).clientes[0].id, outro.id);
  recusado(await t.cortar(c.id), 404, 'cliente_inexistente');
  recusado(await t.renovar(c.id, HOJE), 404, 'cliente_inexistente');
  recusado(await t.pedir('PATCH', `/api/clientes/${c.id}`, { nome: 'X' }), 404, 'cliente_inexistente');
});

test('regra 12: telemóvel normalizado e único, ao criar e ao editar; vários sem telemóvel', async () => {
  const c = await t.criar(HOJE, 1, { telemovel: '912 345 678' });
  await t.criar(HOJE); const outro = await t.criar(HOJE);
  for (const telemovel of ['+351912345678', '00351 912345678', '912-345-678']) {
    recusado(await t.pedir('POST', '/api/clientes', pedidoCliente(HOJE, 1, { telemovel })), 409, 'telemovel_repetido');
    recusado(await t.pedir('PATCH', `/api/clientes/${outro.id}`, { telemovel }), 409, 'telemovel_repetido');
  }
  assert.equal(await contar('cliente'), 3);
  recusado(await t.pedir('PATCH', `/api/clientes/${outro.id}`, { telemovel: '123' }), 400, 'telemovel_invalido');
  assert.equal((await t.pedir('PATCH', `/api/clientes/${c.id}`, { telemovel: '912345678', nome: 'Só o nome' })).estado, 200, 'o próprio número não conta como repetido');
  await t.pedir('PATCH', `/api/clientes/${c.id}`, { telemovel: '' });
  assert.equal((await t.pedir('PATCH', `/api/clientes/${outro.id}`, { telemovel: '912345678' })).corpo.cliente.telemovel, '351912345678', 'número libertado');
});

test('regra 13: recebido este mês, ao virar do mês em Lisboa e com renovações anuladas', async () => {
  await saltar('2027-07-31T12:00:00Z');
  const c = await t.criar('2027-06-30', 4);
  await t.criar('2027-07-01', 1, { plano: { id: id(), pago: '2027-07-01', precoCentimos: 1234, cortes: [] } });
  assert.equal((await t.estado()).resumo.recebidoCentimos, 1234);
  const plano = id();
  await t.renovar(c.id, '2027-07-31', { id: plano, precoCentimos: 4500 });
  assert.equal((await t.estado()).resumo.recebidoCentimos, 5734);
  t.as('2027-07-31T22:59:59Z');
  assert.equal((await t.estado()).resumo.recebidoCentimos, 5734);
  t.as('2027-07-31T23:00:00Z');
  assert.equal((await t.estado()).resumo.recebidoCentimos, 0, 'em Lisboa já é agosto');
  t.as('2027-07-31T12:00:00Z');
  await t.pedir('DELETE', `/api/clientes/${c.id}/planos/${plano}`);
  assert.deepEqual((await t.estado()).resumo, { ativos: 1, porRenovar: 1, recebidoCentimos: 1234 });
});

test('editar: só muda o que vem; nomes estranhos ficam como texto', async () => {
  const c = await t.criar(HOJE, 1, { telemovel: '912345678' });
  const url = `/api/clientes/${c.id}`;
  const html = '<img src=x onerror=alert(1)>"\'&';
  const r = (await t.pedir('PATCH', url, { nome: html })).corpo.cliente;
  assert.deepEqual([r.nome, r.telemovel, r.planos.length], [html, '351912345678', 1]);
  for (const nome of ["'; DROP TABLE corte; --", '😀'.repeat(39) + 'ab', 'ã'.repeat(80)]) assert.equal((await t.pedir('PATCH', url, { nome })).corpo.cliente.nome, nome);
  for (const corpo of [{}, { nome: '' }, { nome: 'x'.repeat(81) }, { nome: null }, { nome: 'a\nb' }, { nome: 'x', outro: 1 }, { telemovel: 912345678 }]) {
    recusado(await t.pedir('PATCH', url, corpo), 400, 'pedido_invalido', JSON.stringify(corpo));
  }
  recusado(await t.pedir('PATCH', url, { nome: '   ' }), 400, 'nome_vazio');
});

test('definições: limites e valores errados', async () => {
  const boa = { precoCentimos: 5000, cortes: 4, prazo: 'nenhum' };
  for (const d of [{ ...boa, cortes: 1 }, { ...boa, cortes: 20 }, { ...boa, precoCentimos: 0 }, { ...boa, prazo: 'acumula' }]) {
    assert.deepEqual((await t.pedir('PUT', '/api/definicoes', d)).corpo, { definicoes: d });
  }
  await t.definir('nenhum');
  for (const ma of [{ cortes: 0 }, { cortes: 21 }, { cortes: 1.5 }, { cortes: '4' }, { precoCentimos: -1 }, { precoCentimos: 50.5 }, { precoCentimos: 1e9 }, { prazo: 'outro' }, { prazo: null }, { mais: 1 }]) {
    recusado(await t.pedir('PUT', '/api/definicoes', { ...boa, ...ma }), 400, 'pedido_invalido', JSON.stringify(ma));
  }
  recusado(await t.pedir('PUT', '/api/definicoes', { cortes: 4 }), 400, 'pedido_invalido');
  assert.deepEqual((await t.estado()).definicoes, boa);
});

test('esquemas: criar, cortar e renovar recusam campos a mais, em falta e de outro tipo', async () => {
  const c = await t.criar(HOJE);
  const bom = pedidoCliente(HOJE);
  const p = (x: object) => ({ ...bom, plano: { ...bom.plano, ...x } });
  const repetido = id();
  for (const corpo of [p({ total: 99 }), p({ cortes: 'x' }), p({ cortes: [repetido, repetido] }), p({ cortes: ids(21) }), p({ precoCentimos: '5000' }), p({ precoCentimos: -1 }),
    { ...bom, id: undefined }, { ...bom, plano: undefined }, { ...bom, id: bom.id.toUpperCase() }]) {
    recusado(await t.pedir('POST', '/api/clientes', corpo), 400, 'pedido_invalido', JSON.stringify(corpo));
  }
  for (const extra of [{ id: undefined }, { id: 1 }, { confirmar: 1 }, { hoje: HOJE }]) recusado(await t.cortar(c.id, extra), 400, 'pedido_invalido');
  for (const extra of [{ total: 9 }, { extra: 9 }, { corteId: 'x' }, { precoCentimos: null }, { confirmar: 'sim' }]) recusado(await t.renovar(c.id, HOJE, extra), 400, 'pedido_invalido');
  assert.deepEqual([await contar('cliente'), await contar('plano'), await contar('corte')], [1, 1, 1]);
});

test('idempotência: repetir cada escrita devolve o mesmo, até noutro dia', async () => {
  const c = pedidoCliente('2026-12-01', 2, { telemovel: '912345678' });
  const primeiro = await t.pedir('POST', '/api/clientes', c);
  assert.deepEqual(await t.pedir('POST', '/api/clientes', c).then((r) => r.corpo), primeiro.corpo);
  const corte = id(), r1 = await t.cortar(c.id, { id: corte });
  t.as('2026-12-25T00:00:01Z');
  assert.deepEqual((await t.cortar(c.id, { id: corte })).corpo, r1.corpo, 'repetido depois da meia-noite continua a ser o corte de ontem');
  recusado(await t.cortar(c.id, { id: corte, dia: '2026-12-02' }), 409, 'id_repetido');
  const plano = { id: id(), corteId: id() };
  const r2 = await t.renovar(c.id, '2026-12-25', plano);
  assert.deepEqual((await t.renovar(c.id, '2026-12-25', plano)).corpo, r2.corpo);
  recusado(await t.renovar(c.id, '2026-12-25', { ...plano, precoCentimos: 1 }), 409, 'id_repetido');
  assert.deepEqual([await contar('plano'), await contar('corte')], [2, 4]);
});

test('ids de outro cliente dão erro e não deixam nada a meio', async () => {
  const c = await t.criar('2026-12-01'), outro = await t.criar('2026-12-01');
  const antes = await t.estado();
  recusado(await t.cortar(outro.id, { id: c.plano.cortes[0] }), 409, 'id_repetido');
  recusado(await t.renovar(outro.id, HOJE, { id: c.plano.id }), 409, 'id_repetido');
  recusado(await t.renovar(outro.id, HOJE, { corteId: c.plano.cortes[0] }), 409, 'id_repetido', 'plano novo, corte de outro');
  recusado(await t.renovar(outro.id, HOJE, { corteId: outro.plano.cortes[0] }), 409, 'id_repetido', 'plano novo, corte já usado');
  const novo = pedidoCliente(HOJE);
  recusado(await t.pedir('POST', '/api/clientes', { ...novo, plano: { ...novo.plano, id: c.plano.id } }), 409, 'id_repetido');
  recusado(await t.pedir('POST', '/api/clientes', { ...novo, plano: { ...novo.plano, cortes: [id(), c.plano.cortes[0]!] } }), 409, 'id_repetido');
  recusado(await t.pedir('POST', '/api/clientes', { ...novo, id: c.id }), 409, 'id_repetido');
  assert.equal((await t.pedir('DELETE', `/api/clientes/${outro.id}/cortes/${c.plano.cortes[0]}`)).estado, 404);
  assert.equal((await t.pedir('DELETE', `/api/clientes/${outro.id}/planos/${c.plano.id}`)).estado, 404);
  assert.deepEqual(await t.estado(), antes);
});

// Decisão: se o registo mudou entretanto, a repetição é recusada em vez de fingir que está igual. Nunca duplica.
test('idempotência: o mesmo pedido de criação, repetido depois de o cliente ter sido editado', async () => {
  const c = await t.criar(HOJE);
  await t.pedir('PATCH', `/api/clientes/${c.id}`, { nome: 'Rui Corrigido' });
  const r = await t.pedir('POST', '/api/clientes', c);
  assert.equal(await contar('cliente'), 1);
  recusado(r, 409, 'id_repetido');
});

test('idempotência: a mesma renovação, repetida depois de apagar o corte que veio com ela', async () => {
  const c = await t.criar('2026-12-01');
  const plano = { id: id(), corteId: id() };
  await t.renovar(c.id, HOJE, plano);
  await t.pedir('DELETE', `/api/clientes/${c.id}/cortes/${plano.corteId}`);
  const r = await t.renovar(c.id, HOJE, plano);
  assert.deepEqual([await contar('plano'), await contar('corte')], [2, 1]);
  recusado(r, 409, 'id_repetido');
});
