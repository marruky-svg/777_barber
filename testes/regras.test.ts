import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as a from '../src/acoes.ts';
import * as r from '../src/regras.ts';
import type { Dados } from '../src/regras.ts';
import { AGORA, comRui, cortar, falha, primeiro, vazio } from './apoio.ts';

const saldoDe = (d: Dados, hoje = AGORA.dia) => r.saldo(primeiro(d).planos, d.definicoes.prazo, hoje);
const plano = (d: Dados) => r.planoAtual(primeiro(d).planos);
const nova = (d: Dados, mais = {}) => ({ planoId: plano(d).id, tipoId: 'cortes', pago: AGORA.dia, valorCentimos: 5000, horaCorte: AGORA.hora, ...mais });
const gasto = () => {
  let { dados, id } = comRui();
  for (const dia of ['2026-12-08', '2026-12-15', '2026-12-22']) dados = cortar(dados, id, dia);
  return { dados, id };
};

test('datas', () => {
  assert.equal(r.maisUmMes('2026-01-31'), '2026-02-28');
  assert.equal(r.maisUmMes('2028-01-31'), '2028-02-29');
  assert.equal(r.maisUmMes('2026-12-24'), '2027-01-24');
  assert.equal(r.somarDias('2026-12-31', 1), '2027-01-01');
  assert.deepEqual(r.momento(new Date(2026, 0, 5, 0, 7)), { dia: '2026-01-05', hora: '00:07' });
  for (const d of ['2026-02-30', '2026-13-01', '2026-1-1', '', '1999-12-31', '2026-00-10', '2026-04-31']) falha(() => r.validarDia(d), 'data_invalida');
  for (const h of ['24:00', '9:00', '12:60', '', '12:00:00']) falha(() => r.validarHora(h), 'hora_invalida');
});

test('campos: telemóvel, nome e dinheiro', () => {
  assert.equal(r.normalizarTelemovel(' 912 345 678 '), '351912345678');
  assert.equal(r.normalizarTelemovel('+55 11 91234-5678'), '5511912345678');
  assert.equal(r.normalizarTelemovel('00351912345678'), '351912345678');
  assert.equal(r.normalizarTelemovel('\u202A+351 912 345 678\u202C'), '351912345678');
  assert.equal(r.normalizarTelemovel(''), null);
  falha(() => r.normalizarTelemovel('12345'), 'telemovel_invalido');
  assert.equal(r.normalizarNome('  Rui \u200B  Silva\n'), 'Rui Silva');
  falha(() => r.normalizarNome(' . '), 'nome_vazio');
  for (const [texto, centimos] of [['50', 5000], ['50,5', 5050], ['19.99', 1999], ['50 €', 5000], ['0', 0]] as const) assert.equal(r.lerEuros(texto), centimos);
  for (const t of ['', '-1', '1,234', '10000', '1e3', 'abc', '1.000,00']) falha(() => r.lerEuros(t), 'valor_invalido');
});

test('cliente novo: o que se sabe de cada corte já usado', () => {
  const cortes = (usados: number, pago: string) => primeiro(comRui({ usados, pago }).dados).planos[0]?.cortes.map((c) => [c.dia, c.hora]);
  assert.deepEqual(cortes(1, AGORA.dia), [[AGORA.dia, AGORA.hora]], 'pagou e cortou agora');
  assert.deepEqual(cortes(1, '2026-12-01'), [['2026-12-01', null]]);
  assert.deepEqual(cortes(3, '2026-12-01'), [['2026-12-01', null], [null, null], [null, null]]);
  assert.deepEqual(cortes(0, AGORA.dia), []);
  falha(() => comRui({ usados: 5 }), 'cortes_a_mais');
  falha(() => comRui({ pago: '2026-12-25' }), 'data_no_futuro');
  falha(() => comRui({ tipoId: 'x' }), 'tipo_invalido');
  const { dados } = comRui();
  falha(() => a.criarCliente(dados, { nome: 'Zé', telemovel: '+351 912345678', tipoId: 'dois', pago: '2026-12-01', valorCentimos: 1, usados: 0 }, AGORA), 'telemovel_repetido');
});

test('registar cortes até gastar, sem futuro nem antes do pagamento', () => {
  const { dados, id } = comRui();
  falha(() => cortar(dados, id, '2026-11-30'), 'data_antes_do_plano');
  falha(() => cortar(dados, id, '2026-12-25'), 'data_no_futuro');
  falha(() => cortar(dados, id, AGORA.dia, '17:40'), 'data_no_futuro');
  assert.equal(saldoDe(cortar(dados, id, AGORA.dia, '17:39')).restam, 2);
  const g = gasto();
  assert.equal(saldoDe(g.dados).tipo, 'renovar');
  falha(() => cortar(g.dados, id && g.id, '2026-12-23'), 'plano_gasto');
});

test('dois cortes no mesmo dia pedem confirmação: ao registar, ao renovar e ao corrigir', () => {
  const g = gasto();
  const { dados, id } = comRui();
  falha(() => cortar(dados, id, '2026-12-01'), 'corte_no_mesmo_dia');
  a.registarCorte(dados, id, { dia: '2026-12-01', hora: '19:00' }, AGORA, true);
  falha(() => a.renovar(g.dados, g.id, nova(g.dados, { pago: '2026-12-22', horaCorte: '18:00' }), AGORA, false), 'corte_no_mesmo_dia');
  const corte = plano(g.dados).cortes[2]?.id as string;
  falha(() => a.corrigirCorte(g.dados, g.id, corte, '2026-12-08', '09:00', AGORA, false), 'corte_no_mesmo_dia');
  a.corrigirCorte(g.dados, g.id, corte, '2026-12-08', '09:00', AGORA, true);
  a.corrigirCorte(g.dados, g.id, corte, '2026-12-15', '09:00', AGORA, false); // mudar só a hora não pergunta
});

test('renovar: o corte conta como 1.º, pode mudar de tipo, e as sobras passam', () => {
  const g = gasto();
  const d = a.renovar(g.dados, g.id, nova(g.dados, { tipoId: 'dois', valorCentimos: 2800 }), AGORA, false).dados;
  assert.deepEqual([plano(d).tipoNome, plano(d).total, plano(d).extra, plano(d).cortes.length], ['Dois cortes', 2, 0, 1]);

  const { dados, id } = comRui();
  const cedo = a.renovar(dados, id, nova(dados, { horaCorte: null }), AGORA, false).dados;
  assert.deepEqual([plano(cedo).total, plano(cedo).extra, plano(cedo).cortes.length], [7, 3, 0]);
  falha(() => a.renovar(dados, id, nova(dados, { pago: '2026-11-30' }), AGORA, false), 'data_antes_do_plano');
  falha(() => a.renovar(dados, id, nova(dados, { pago: '2026-12-10', horaCorte: '' }), AGORA, false), 'hora_invalida');
  falha(() => a.renovar(cedo, id, nova(dados), AGORA, false), 'plano_mudou');
});

test('mudar um tipo não mexe nos planos vendidos, e fica sempre um ativo', () => {
  const { dados } = comRui();
  const d = a.guardarTipo(dados, 'cortes', 'Cortes 2027', 6000, 5).dados;
  assert.deepEqual([plano(d).tipoNome, plano(d).total, plano(d).valorCentimos], ['Cortes', 4, 5000]);
  const um = a.arquivarTipo(d, 'cortes', true).dados;
  falha(() => a.arquivarTipo(um, 'dois', true), 'sem_tipos');
  falha(() => a.guardarTipo(dados, null, 'CORTES', 1, 1), 'tipo_repetido');
  for (const n of [0, 21, 1.5, NaN]) falha(() => a.guardarTipo(dados, null, 'Novo', 1, n), 'cortes_invalidos');
});

test('prazo "perde"', () => {
  const { dados, id } = comRui({ pago: '2026-11-20' }, 'perde');
  assert.equal(saldoDe(dados, '2026-12-20').expirado, false, 'o último dia ainda conta');
  assert.equal(saldoDe(dados, '2026-12-21').tipo, 'renovar');
  falha(() => cortar(dados, id, '2026-12-21'), 'plano_expirado');
  assert.equal(saldoDe(cortar(dados, id, '2026-12-20')).restam, 2, 'corte esquecido dentro do prazo');
  falha(() => a.renovar(dados, id, nova(dados, { pago: '2026-12-20', horaCorte: null }), AGORA, false), 'pagamento_no_prazo');
  assert.equal(plano(a.renovar(dados, id, nova(dados), AGORA, false).dados).extra, 0);
  const dentro = comRui({ pago: '2026-12-10' }, 'perde');
  falha(() => a.renovar(dentro.dados, dentro.id, nova(dentro.dados), AGORA, false), 'plano_por_gastar');
});

test('prazo "acumula": expirado renova com as sobras', () => {
  const { dados, id } = comRui({ pago: '2026-11-20' }, 'acumula');
  falha(() => cortar(dados, id, AGORA.dia), 'plano_expirado');
  assert.equal(plano(a.renovar(dados, id, nova(dados), AGORA, false).dados).total, 7);
});

test('corrigir e apagar cortes', () => {
  const g = gasto();
  const antigo = plano(g.dados).cortes[1]?.id as string;
  const d = a.renovar(g.dados, g.id, nova(g.dados), AGORA, false).dados;
  const c = a.corrigirCorte(d, g.id, antigo, '2026-12-09', '11:15', AGORA, false).dados;
  assert.deepEqual(primeiro(c).planos[0]?.cortes[1], { id: antigo, dia: '2026-12-09', hora: '11:15', inicial: false });
  falha(() => a.corrigirCorte(d, g.id, antigo, '2026-11-01', '11:15', AGORA, false), 'data_antes_do_plano');
  falha(() => a.corrigirCorte(d, g.id, antigo, AGORA.dia, '23:00', AGORA, false), 'data_no_futuro');
  falha(() => a.corrigirCorte(d, g.id, antigo, '2026-12-09', null, AGORA, false), 'hora_invalida');
  falha(() => a.apagarCorte(d, g.id, antigo), 'plano_antigo');
  assert.equal(saldoDe(a.apagarCorte(g.dados, g.id, antigo).dados).restam, 1);
  const meio = comRui({ usados: 2 });
  const semData = plano(meio.dados).cortes[1]?.id as string;
  a.corrigirCorte(meio.dados, meio.id, semData, '2026-12-05', null, AGORA, false); // de quem ia a meio pode ficar sem hora
});

test('um corte esquecido entra no seu lugar da ordem', () => {
  let { dados, id } = comRui({ usados: 2 });
  dados = cortar(dados, id, '2026-12-20');
  dados = cortar(dados, id, '2026-12-10');
  assert.deepEqual(r.cortesPorOrdem(plano(dados)).map((c) => c.dia), ['2026-12-01', null, '2026-12-10', '2026-12-20']);
  assert.equal(r.ultimoCorte(primeiro(dados).planos)?.dia, '2026-12-20');
});

test('anular a renovação só sem cortes além do criado com ela', () => {
  const g = gasto();
  const d = a.renovar(g.dados, g.id, nova(g.dados, { pago: '2026-12-23', horaCorte: '10:00' }), AGORA, false).dados;
  assert.equal(primeiro(a.anularRenovacao(d, g.id, plano(d).id).dados).planos.length, 1);
  const mais = cortar(d, g.id, AGORA.dia);
  falha(() => a.anularRenovacao(mais, g.id, plano(mais).id), 'plano_com_cortes');
  falha(() => a.anularRenovacao(g.dados, g.id, plano(g.dados).id), 'primeiro_plano');
});

test('Anular do aviso repõe o cliente, mas nunca por cima de algo mais recente', () => {
  const { dados, id } = comRui();
  const depois = cortar(dados, id, '2026-12-10');
  assert.deepEqual(a.reporCliente(depois, primeiro(dados), primeiro(depois)).dados, dados);
  const mais = cortar(depois, id, '2026-12-12');
  falha(() => a.reporCliente(mais, primeiro(dados), primeiro(depois)), 'mudou_entretanto');
  falha(() => a.reporCliente(a.apagarCliente(depois, id).dados, primeiro(dados), primeiro(depois)), 'mudou_entretanto');
  assert.deepEqual(a.reporCliente(dados, undefined, primeiro(dados)).dados, vazio());
});

test('as ações não alteram os dados que recebem', () => {
  const g = gasto();
  const antes = structuredClone(g.dados);
  a.renovar(g.dados, g.id, nova(g.dados), AGORA, false);
  a.apagarCorte(g.dados, g.id, plano(g.dados).cortes[0]?.id as string);
  a.editarCliente(g.dados, g.id, 'Outro', null);
  assert.deepEqual(g.dados, antes);
});

test('resumo conta o recebido no mês', () => {
  const g = gasto();
  const d = a.renovar(g.dados, g.id, nova(g.dados, { valorCentimos: 4550 }), AGORA, false).dados;
  assert.deepEqual(r.resumo(d.clientes, 'nenhum', AGORA.dia), { ativos: 1, porRenovar: 0, recebidoCentimos: 9550 });
  assert.equal(r.resumo(d.clientes, 'nenhum', '2027-01-01').recebidoCentimos, 0);
});

test('corrigir um pagamento: limites, e o corte sem hora acompanha a data', () => {
  const { dados, id } = comRui({ usados: 2 }); // pago a 1 de dezembro
  const d = a.renovar(cortar(dados, id, '2026-12-10'), id, nova(cortar(dados, id, '2026-12-10'), { planoId: plano(dados).id, pago: '2026-12-15', horaCorte: '10:00' }), AGORA, false).dados;
  const [p1, p2] = primeiro(d).planos.map((p) => p.id) as [string, string];
  const mudar = (planoId: string, pago: string, confirmar = false) => a.corrigirPagamento(d, id, planoId, pago, 4200, AGORA, confirmar).dados;
  const certo = primeiro(mudar(p1, '2026-12-05')).planos[0];
  assert.deepEqual([certo?.pago, certo?.valorCentimos, certo?.cortes[0]?.dia, certo?.cortes[0]?.hora, certo?.cortes[1]?.dia], ['2026-12-05', 4200, '2026-12-05', null, null]);
  falha(() => mudar(p1, '2026-12-11'), 'corte_antes_do_pagamento');
  falha(() => mudar(p1, '2026-12-16'), 'data_depois_do_seguinte');
  falha(() => mudar(p1, '2026-12-10'), 'corte_no_mesmo_dia');
  mudar(p1, '2026-12-10', true);
  falha(() => mudar(p2, '2026-11-30'), 'data_antes_do_plano');
  falha(() => mudar(p2, '2026-12-16'), 'corte_antes_do_pagamento');
  falha(() => mudar(p2, '2026-12-25'), 'data_no_futuro');
  falha(() => mudar('x', '2026-12-01'), 'plano_apagado');
  assert.equal(primeiro(mudar(p2, '2026-12-01')).planos[1]?.cortes[0]?.dia, '2026-12-15', 'um corte com hora não se mexe');
});

test('mudar o prazo: quem fica fora e quantos cortes perde', () => {
  const { dados } = comRui({ pago: '2026-11-01' });
  assert.deepEqual(r.efeitoDoPrazo(dados.clientes, 'perde', AGORA.dia), { expirados: 1, cortesPerdidos: 3 });
  assert.deepEqual(r.efeitoDoPrazo(dados.clientes, 'acumula', AGORA.dia), { expirados: 1, cortesPerdidos: 0 });
  assert.deepEqual(r.efeitoDoPrazo(dados.clientes, 'nenhum', AGORA.dia), { expirados: 0, cortesPerdidos: 0 });
});

test('limites de clientes e de planos, ao criar', () => {
  const { dados, id } = comRui({ usados: 0 });
  const cheio = { ...dados, clientes: Array.from({ length: r.MAX_CLIENTES }, () => primeiro(dados)) };
  falha(() => a.criarCliente(cheio, { nome: 'X', telemovel: null, tipoId: 'cortes', pago: AGORA.dia, valorCentimos: 0, usados: 0 }, AGORA), 'clientes_a_mais');
  const c = primeiro(dados);
  const muitos = { ...dados, clientes: [{ ...c, planos: Array.from({ length: r.MAX_PLANOS }, () => c.planos[0] as r.Plano) }] };
  falha(() => a.renovar(muitos, id, nova(muitos), AGORA, false), 'planos_a_mais');
});

test('em "perde", corrigir a data de uma renovação respeita a mesma regra que renovar', () => {
  const { dados, id } = comRui({ pago: '2026-11-10' }, 'perde'); // vale até 10 de dezembro, sobram 3
  const d = a.renovar(dados, id, nova(dados, { pago: '2026-12-15', horaCorte: null }), AGORA, false).dados;
  const mudar = (x: Dados, pago: string) => a.corrigirPagamento(x, id, plano(d).id, pago, 1, AGORA, false);
  falha(() => mudar(d, '2026-12-10'), 'pagamento_no_prazo');
  mudar(d, '2026-12-11');
  mudar(a.mudarPrazo(d, 'nenhum').dados, '2026-12-10');
  const antigo = a.corrigirPagamento(a.mudarPrazo(d, 'nenhum').dados, id, plano(d).id, '2026-12-05', 1, AGORA, false).dados;
  mudar(a.mudarPrazo(antigo, 'perde').dados, '2026-12-05'); // só o valor: a data não mudou
});

test('até 100 tipos de plano', () => {
  let d = vazio();
  for (let i = 2; i < 100; i++) d = a.guardarTipo(d, null, `T${i}`, 0, 1).dados;
  falha(() => a.guardarTipo(d, null, 'mais um', 0, 1), 'tipos_a_mais');
});
