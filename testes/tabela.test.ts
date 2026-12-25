/**
 * Uma tabela de casos por regra numerada da especificação. Os casos foram escritos a partir da especificação
 * e não do código. "ok" quer dizer aceite; os outros resultados são o código do erro esperado.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import * as a from '../src/acoes.ts';
import { cortesSemData, diasDoMes, grelha, totais } from '../src/calendario.ts';
import { criarCopia, lerCopia } from '../src/copia.ts';
import * as r from '../src/regras.ts';
import type { Dados, Momento, Prazo } from '../src/regras.ts';
import { primeiro, vazio } from './apoio.ts';

const m = (texto: string): Momento => ({ dia: texto.slice(0, 10), hora: texto.slice(11) });
const plano = (d: Dados) => r.planoAtual(primeiro(d).planos);
const corte = (d: Dados, i: number, p = 0) => primeiro(d).planos[p]?.cortes[i]?.id as string;

/** 'ok' ou o código do erro. Qualquer outro erro é um defeito e rebenta o teste. */
function resultado(fn: () => unknown): string {
  try { fn(); return 'ok'; } catch (e) {
    if (e instanceof r.ErroApp) return e.codigo;
    throw e;
  }
}

function cliente(pago: string, usados: number, prazo: Prazo = 'nenhum', agora = m('2030-01-01 12:00'), tipoId = 'cortes') {
  const x = a.criarCliente(vazio(prazo), { nome: 'Rui', telemovel: null, tipoId, pago, valorCentimos: 5000, usados }, agora);
  return { dados: x.dados, id: x.cliente?.id as string };
}
const cortar = (d: Dados, quando: string, agora = '2030-01-01 12:00', confirmar = false) =>
  a.registarCorte(d, primeiro(d).id, m(quando), m(agora), confirmar).dados;
const renovar = (d: Dados, pago: string, hora: string | null = null, agora = '2030-01-01 12:00', confirmar = false, tipoId = 'cortes') =>
  a.renovar(d, primeiro(d).id, { planoId: plano(d).id, tipoId, pago, valorCentimos: 5000, horaCorte: hora }, m(agora), confirmar).dados;

test('regra 1: limites do tipo de plano', () => {
  const casos: [string, number, number, string][] = [
    ['Barba', 0, 1, 'ok'], ['Barba', 999_999, 20, 'ok'], ['Barba', 100, 0, 'cortes_invalidos'], ['Barba', 100, 21, 'cortes_invalidos'],
    ['Barba', 100, -1, 'cortes_invalidos'], ['Barba', 100, 1.5, 'cortes_invalidos'], ['Barba', 0.5, 1, 'valor_invalido'], ['Barba', -1, 1, 'valor_invalido'],
    ['', 100, 1, 'nome_vazio'], ['cortes', 100, 1, 'tipo_repetido'],
  ];
  for (const [nome, preco, n, esperado] of casos) assert.equal(resultado(() => a.guardarTipo(vazio(), null, nome, preco, n)), esperado, `${nome} ${preco} ${n}`);
});

test('regra 1: planos vendidos não mudam ao editar nem ao arquivar, em cadeia', () => {
  let d = renovar(cliente('2026-01-01', 1).dados, '2026-01-10');
  const antes = structuredClone(d.clientes);
  d = a.guardarTipo(d, 'cortes', 'Outro nome', 9900, 1).dados;
  d = a.arquivarTipo(d, 'cortes', true).dados;
  assert.deepEqual(d.clientes, antes);
  assert.equal(resultado(() => renovar(d, '2026-01-20')), 'tipo_invalido', 'arquivado não se vende');
  assert.equal(resultado(() => a.arquivarTipo(d, 'dois', true)), 'sem_tipos');
  d = a.arquivarTipo(d, 'cortes', false).dados;
  d = renovar(d, '2026-01-20');
  assert.deepEqual([plano(d).tipoNome, plano(d).total, plano(d).extra], ['Outro nome', 1 + 7, 7], 'o plano novo usa o tipo editado');
  lerCopia(criarCopia(d, new Date('2030-01-01T12:00:00Z')), m('2030-01-01 12:00'));
});

test('regra 1: reativar um tipo com o nome de outro ativo é recusado', () => {
  let d = a.arquivarTipo(vazio(), 'dois', true).dados;
  d = a.guardarTipo(d, null, 'Dois Cortes', 1000, 2).dados;
  assert.equal(resultado(() => a.arquivarTipo(d, 'dois', false)), 'tipo_repetido');
});

test('regra 1 e "nunca fingir que ficou guardado": editar ou arquivar um tipo que já não existe dá erro', () => {
  // Acontece quando outra janela restaura uma cópia com o formulário do tipo aberto.
  assert.notEqual(resultado(() => a.guardarTipo(vazio(), 'desapareceu', 'Barba', 1000, 2)), 'ok', 'guardarTipo');
  assert.notEqual(resultado(() => a.arquivarTipo(vazio(), 'desapareceu', true)), 'ok', 'arquivarTipo');
});

test('regra 2: telemóveis', () => {
  const casos: [string | null, string | null][] = [
    ['912345678', '351912345678'], ['912-345-678', '351912345678'], ['(+351) 912.345.678', '351912345678'], ['351912345678', '351912345678'],
    ['00 351 912 345 678', '351912345678'], ['+34 612 345 678', '34612345678'], ['   ', null], [null, null],
    ['91234567', 'telemovel_invalido'], ['+912345678', 'telemovel_invalido'], ['91234567a', 'telemovel_invalido'], ['1'.repeat(16), 'telemovel_invalido'],
  ];
  for (const [entrada, esperado] of casos) {
    let obtido: string | null;
    try { obtido = r.normalizarTelemovel(entrada); } catch (e) { obtido = (e as r.ErroApp).codigo; }
    assert.equal(obtido, esperado, String(entrada));
  }
});

test('regra 2: o telemóvel é único também ao editar, e o próprio não conta', () => {
  let d = a.criarCliente(vazio(), { nome: 'A', telemovel: '912345678', tipoId: 'cortes', pago: '2026-01-01', valorCentimos: 0, usados: 0 }, m('2026-01-01 10:00')).dados;
  d = a.criarCliente(d, { nome: 'B', telemovel: null, tipoId: 'cortes', pago: '2026-01-01', valorCentimos: 0, usados: 0 }, m('2026-01-01 10:00')).dados;
  const [x, y] = d.clientes.map((c) => c.id) as [string, string];
  assert.equal(resultado(() => a.editarCliente(d, y, 'B', '00351 912 345 678')), 'telemovel_repetido');
  assert.equal(resultado(() => a.editarCliente(d, x, 'A', '+351912345678')), 'ok');
});

test('regra 2: cortes já usados, de 0 ao total', () => {
  for (const [tipo, usados, esperado] of [['cortes', 0, 'ok'], ['cortes', 4, 'ok'], ['cortes', 5, 'cortes_a_mais'], ['dois', 2, 'ok'], ['dois', 3, 'cortes_a_mais'], ['cortes', -1, 'cortes_a_mais']] as const) {
    assert.equal(resultado(() => cliente('2026-01-01', usados, 'nenhum', m('2026-01-01 10:00'), tipo)), esperado, `${tipo} ${usados}`);
  }
});

test('regra 3: limites do corte, com 00:00 e 23:59', () => {
  // [agora, corte, resultado] num plano pago a 2026-03-10
  const casos: [string, string, string][] = [
    ['2026-03-10 00:00', '2026-03-10 00:00', 'ok'], ['2026-03-10 00:00', '2026-03-10 00:01', 'data_no_futuro'],
    ['2026-03-10 23:59', '2026-03-10 23:59', 'ok'], ['2026-03-11 00:00', '2026-03-10 23:59', 'ok'],
    ['2026-03-10 23:59', '2026-03-11 00:00', 'data_no_futuro'], ['2026-03-11 00:00', '2026-03-09 23:59', 'data_antes_do_plano'],
    ['2026-03-20 10:00', '2026-03-32 10:00', 'data_invalida'], ['2026-03-20 10:00', '2026-02-29 10:00', 'data_invalida'],
    ['2026-03-20 10:00', '2026-03-15 24:00', 'hora_invalida'], ['2026-03-20 10:00', '2026-03-15 ', 'hora_invalida'],
  ];
  const { dados } = cliente('2026-03-10', 0, 'nenhum', m('2026-03-10 00:00'));
  for (const [agora, quando, esperado] of casos) assert.equal(resultado(() => cortar(dados, quando, agora)), esperado, `${quando} visto de ${agora}`);
});

test('regra 3: 00:00 e 23:59 ficam no dia certo do calendário e por ordem', () => {
  let { dados } = cliente('2026-02-28', 0);
  dados = cortar(dados, '2026-03-01 00:00');
  dados = cortar(dados, '2026-02-28 23:59');
  dados = cortar(dados, '2026-02-28 00:00', undefined, true);
  const fev = diasDoMes(dados.clientes, '2026-02');
  assert.deepEqual(fev.get('2026-02-28')?.cortes.map((c) => [c.corte.hora, c.ordem]), [['00:00', 1], ['23:59', 2]]);
  assert.deepEqual(diasDoMes(dados.clientes, '2026-03').get('2026-03-01')?.cortes.map((c) => [c.corte.hora, c.ordem]), [['00:00', 3]]);
});

test('regra 3: quem já ia a meio, nunca inventar datas nem horas', () => {
  const casos: [number, (string | null)[][]][] = [
    [0, []], [1, [['2026-05-31', null]]], [2, [['2026-05-31', null], [null, null]]], [4, [['2026-05-31', null], [null, null], [null, null], [null, null]]],
  ];
  for (const [usados, esperado] of casos) {
    const { dados } = cliente('2026-05-31', usados);
    assert.deepEqual(plano(dados).cortes.map((c) => [c.dia, c.hora]), esperado, String(usados));
    assert.equal(cortesSemData(dados.clientes), Math.max(0, usados - 1));
    assert.equal(totais(diasDoMes(dados.clientes, '2026-05')).cortes, Math.min(1, usados));
    assert.equal(r.saldo(primeiro(dados).planos, 'nenhum', '2026-06-01').restam, 4 - usados, 'contam para o saldo');
  }
});

test('regra 3: corrigir um corte sem data', () => {
  const agora = m('2026-06-10 12:00');
  const { dados, id } = cliente('2026-05-31', 3, 'nenhum', agora);
  const alvo = corte(dados, 1);
  const casos: [string, string | null, string][] = [
    ['2026-06-05', '10:00', 'ok'], ['2026-06-05', null, 'ok'], ['2026-05-30', '10:00', 'data_antes_do_plano'], ['2026-06-10', '12:01', 'data_no_futuro'],
    ['2026-06-11', null, 'data_no_futuro'], ['2026-05-31', '10:00', 'corte_no_mesmo_dia'], ['', null, 'data_invalida'],
  ];
  for (const [dia, hora, esperado] of casos) assert.equal(resultado(() => a.corrigirCorte(dados, id, alvo, dia, hora, agora, false)), esperado, `${dia} ${hora}`);
  const d = a.corrigirCorte(dados, id, alvo, '2026-06-05', null, agora, false).dados;
  assert.equal(cortesSemData(d.clientes), 1);
  assert.equal(diasDoMes(d.clientes, '2026-06').get('2026-06-05')?.cortes.length, 1);
});

test('regra 3: corrigir muda o corte de dia no calendário, sem mexer no saldo', () => {
  const agora = m('2026-03-02 12:00');
  let { dados, id } = cliente('2026-02-01', 0);
  dados = cortar(dados, '2026-02-28 18:00');
  const d = a.corrigirCorte(dados, id, corte(dados, 0), '2026-03-01', '09:00', agora, false).dados;
  assert.equal(diasDoMes(d.clientes, '2026-02').get('2026-02-28'), undefined);
  assert.deepEqual(diasDoMes(d.clientes, '2026-03').get('2026-03-01')?.cortes.map((c) => c.corte.hora), ['09:00']);
  assert.deepEqual(r.saldo(primeiro(d).planos, 'nenhum', '2026-03-02'), r.saldo(primeiro(dados).planos, 'nenhum', '2026-03-02'));
});

test('regra 3 e calendário: nos dias da mudança da hora, o dia e a hora são os do telemóvel', () => {
  // Lisboa: a 29/03/2026 a 01:00 passa a 02:00; a 25/10/2026 a 02:00 volta à 01:00. Corre noutro processo para fixar o fuso.
  const casos: [string, string, string][] = [
    ['Europe/Lisbon', '2026-03-29T00:59:59Z', '2026-03-29 00:59'], ['Europe/Lisbon', '2026-03-29T01:00:00Z', '2026-03-29 02:00'],
    ['Europe/Lisbon', '2026-03-29T22:59:00Z', '2026-03-29 23:59'], ['Europe/Lisbon', '2026-03-29T23:00:00Z', '2026-03-30 00:00'],
    ['Europe/Lisbon', '2026-10-25T00:30:00Z', '2026-10-25 01:30'], ['Europe/Lisbon', '2026-10-25T01:30:00Z', '2026-10-25 01:30'],
    ['Europe/Lisbon', '2026-10-24T23:00:00Z', '2026-10-25 00:00'], ['Europe/Lisbon', '2026-10-25T23:59:00Z', '2026-10-25 23:59'],
    ['America/Sao_Paulo', '2026-12-25T02:30:00Z', '2026-12-24 23:30'], ['Pacific/Kiritimati', '2026-12-31T10:00:00Z', '2027-01-01 00:00'],
    ['America/Santiago', '2026-09-06T04:00:00Z', '2026-09-06 01:00'], // aqui a meia-noite não existe
  ];
  const regras = new URL('../src/regras.ts', import.meta.url).href;
  for (const [fuso, instante, esperado] of casos) {
    const codigo = `import { momento, maisUmMes, somarDias } from ${JSON.stringify(regras)};
      const x = momento(new Date(${JSON.stringify(instante)})); console.log(x.dia + ' ' + x.hora, maisUmMes('2026-02-28'), somarDias('2026-03-28', 1), somarDias('2026-10-25', 1));`;
    const saida = execFileSync(process.execPath, ['--input-type=module', '--no-warnings', '-e', codigo], { env: { ...process.env, TZ: fuso }, encoding: 'utf8' }).trim();
    assert.equal(saida, `${esperado} 2026-03-28 2026-03-29 2026-10-26`, `${fuso} ${instante}`);
  }
  for (const mes of ['2026-03', '2026-10']) {
    const dias = grelha(mes).filter(Boolean);
    assert.equal(new Set(dias).size, 31, `${mes} sem dias repetidos nem em falta`);
  }
});

test('regra 5: só se renova quando gasto; o que sobra passa, em cadeia', () => {
  let { dados } = cliente('2026-01-01', 4);
  assert.equal(resultado(() => cortar(dados, '2026-01-05 10:00')), 'plano_gasto');
  // [pago, corta?, tipo, total, extra, restam]
  const cadeia: [string, string | null, string, number, number, number][] = [
    ['2026-01-10', '10:00', 'cortes', 4, 0, 3], ['2026-01-20', null, 'cortes', 7, 3, 7], ['2026-01-21', '09:00', 'dois', 9, 7, 8],
    ['2026-01-21', null, 'cortes', 12, 8, 12], ['2026-02-28', '10:00', 'dois', 14, 12, 13],
  ];
  for (const [pago, hora, tipo, total, extra, restam] of cadeia) {
    dados = renovar(dados, pago, hora, undefined, false, tipo);
    assert.deepEqual([plano(dados).total, plano(dados).extra, r.saldo(primeiro(dados).planos, 'nenhum', '2026-03-01').restam], [total, extra, restam], pago);
  }
  const lida = lerCopia(criarCopia(dados, new Date('2030-01-01T12:00:00Z')), m('2030-01-01 12:00'));
  assert.deepEqual(lida.dados, dados);
  assert.equal(resultado(() => renovar(dados, '2026-02-27')), 'data_antes_do_plano');
});

test('regra 6: último dia válido, fins de mês e anos bissextos', () => {
  const casos: [string, string][] = [
    ['2026-01-28', '2026-02-28'], ['2026-01-29', '2026-02-28'], ['2026-01-30', '2026-02-28'], ['2026-01-31', '2026-02-28'],
    ['2028-01-29', '2028-02-29'], ['2028-01-30', '2028-02-29'], ['2028-02-29', '2028-03-29'], ['2027-02-28', '2027-03-28'],
    ['2026-03-31', '2026-04-30'], ['2026-04-30', '2026-05-30'], ['2026-07-31', '2026-08-31'], ['2026-08-31', '2026-09-30'],
    ['2026-10-31', '2026-11-30'], ['2026-11-30', '2026-12-30'], ['2026-12-31', '2027-01-31'], ['2027-01-31', '2027-02-28'],
    ['2100-01-31', '2100-02-28'], ['2000-01-31', '2000-02-29'],
  ];
  for (const [pago, fim] of casos) {
    const depois = r.somarDias(fim, 1);
    for (const prazo of ['perde', 'acumula'] as const) {
      const { dados } = cliente(pago, 1, prazo, m(`${depois} 12:00`));
      assert.equal(r.saldo(primeiro(dados).planos, prazo, fim).fim, fim, pago);
      assert.equal(r.saldo(primeiro(dados).planos, prazo, fim).expirado, false, `${pago}: ${fim} inclusive`);
      assert.equal(r.saldo(primeiro(dados).planos, prazo, depois).expirado, true, `${pago}: ${depois}`);
      assert.equal(resultado(() => cortar(dados, `${fim} 23:59`, `${fim} 23:59`)), 'ok');
      assert.equal(resultado(() => cortar(dados, `${fim} 23:59`, `${depois} 12:00`)), 'ok', 'esquecido dentro do prazo');
      assert.equal(resultado(() => cortar(dados, `${depois} 00:00`, `${depois} 12:00`)), 'plano_expirado');
    }
    const { dados } = cliente(pago, 1, 'nenhum', m(`${depois} 12:00`));
    assert.equal(resultado(() => cortar(dados, `${depois} 00:00`, `${depois} 12:00`)), 'ok', 'sem prazo');
  }
});

test('regra 6: renovar em cada modo', () => {
  // Plano pago a 2026-01-31, por isso vale até 2026-02-28. [prazo, usados, hoje, pago, resultado, extra]
  const casos: [Prazo, number, string, string, string, number?][] = [
    ['nenhum', 1, '2026-02-10', '2026-02-10', 'ok', 3], ['nenhum', 4, '2026-02-10', '2026-02-10', 'ok', 0], ['nenhum', 1, '2027-01-01', '2027-01-01', 'ok', 3],
    ['acumula', 1, '2026-02-28', '2026-02-28', 'ok', 3], ['acumula', 1, '2026-03-01', '2026-03-01', 'ok', 3], ['acumula', 1, '2026-03-01', '2026-02-10', 'ok', 3],
    ['perde', 1, '2026-02-28', '2026-02-28', 'plano_por_gastar'], ['perde', 4, '2026-02-10', '2026-02-10', 'ok', 0], ['perde', 4, '2026-03-05', '2026-02-20', 'ok', 0],
    ['perde', 1, '2026-03-01', '2026-02-28', 'pagamento_no_prazo'], ['perde', 1, '2026-03-01', '2026-03-01', 'ok', 0], ['perde', 0, '2026-03-05', '2026-03-02', 'ok', 0],
  ];
  for (const [prazo, usados, hoje, pago, esperado, extra] of casos) {
    const { dados } = cliente('2026-01-31', usados, prazo, m('2026-01-31 10:00'));
    let d = dados;
    assert.equal(resultado(() => { d = renovar(dados, pago, null, `${hoje} 12:00`); }), esperado, `${prazo} ${usados} ${hoje} ${pago}`);
    if (esperado === 'ok') assert.deepEqual([plano(d).extra, plano(d).total], [extra, 4 + (extra ?? 0)], `${prazo} ${usados} ${pago}`);
  }
});

test('regra 6: mudar o prazo não perde cortes nem impede ver o histórico', () => {
  let { dados } = cliente('2026-01-01', 1);
  dados = cortar(dados, '2026-03-15 10:00');
  for (const prazo of ['perde', 'acumula', 'nenhum'] as const) {
    const d = a.mudarPrazo(dados, prazo).dados;
    assert.deepEqual(d.clientes, dados.clientes);
    assert.equal(r.saldo(primeiro(d).planos, prazo, '2026-03-15').usados, 2);
    assert.equal(diasDoMes(d.clientes, '2026-03').get('2026-03-15')?.cortes.length, 1);
  }
});

test('regra 6: corrigir a data de um corte já feito não depende do prazo', () => {
  const agora = m('2026-03-10 12:00');
  const { dados, id } = cliente('2026-01-31', 2, 'perde', agora);
  for (const [dia, esperado] of [['2026-02-28', 'ok'], ['2026-03-01', 'ok']] as const) {
    assert.equal(resultado(() => a.corrigirCorte(dados, id, corte(dados, 1), dia, '10:00', agora, false)), esperado, dia);
  }
});

test('regra 7: mesmo dia, também entre planos diferentes do mesmo cliente', () => {
  let { dados, id } = cliente('2026-01-01', 0);
  dados = cortar(dados, '2026-01-10 10:00');
  dados = cortar(dados, '2026-01-11 10:00');
  const agora = m('2026-02-01 12:00');
  assert.equal(resultado(() => cortar(dados, '2026-01-10 18:00')), 'corte_no_mesmo_dia');
  assert.equal(resultado(() => cortar(dados, '2026-01-10 18:00', undefined, true)), 'ok');
  assert.equal(resultado(() => renovar(dados, '2026-01-11', '18:00')), 'corte_no_mesmo_dia');
  assert.equal(resultado(() => renovar(dados, '2026-01-11', '18:00', undefined, true)), 'ok');
  assert.equal(resultado(() => renovar(dados, '2026-01-11', null)), 'ok', 'sem corte não há dois no mesmo dia');
  const novo = renovar(dados, '2026-01-05');
  assert.equal(resultado(() => cortar(novo, '2026-01-10 18:00')), 'corte_no_mesmo_dia', 'o outro é do plano anterior');
  assert.equal(resultado(() => a.corrigirCorte(dados, id, corte(dados, 1), '2026-01-10', '10:00', agora, false)), 'corte_no_mesmo_dia');
  assert.equal(resultado(() => a.corrigirCorte(dados, id, corte(dados, 1), '2026-01-11', '11:00', agora, false)), 'ok', 'só a hora');
});

test('regra 8: anular a renovação', () => {
  const base = cliente('2026-01-01', 2).dados;
  const casos: [string, Dados, string][] = [
    ['com o corte criado com ela', renovar(base, '2026-01-10', '10:00'), 'ok'], ['sem corte', renovar(base, '2026-01-10'), 'ok'],
    ['sem corte e com um registado depois', cortar(renovar(base, '2026-01-10'), '2026-01-12 10:00'), 'plano_com_cortes'],
    ['primeiro plano', base, 'primeiro_plano'],
  ];
  for (const [nome, d, esperado] of casos) assert.equal(resultado(() => a.anularRenovacao(d, primeiro(d).id, plano(d).id)), esperado, nome);
  const d = renovar(base, '2026-01-10', '10:00');
  assert.deepEqual(a.anularRenovacao(d, primeiro(d).id, plano(d).id).dados, base, 'volta exatamente ao que era');
  const antiga = plano(d).id;
  assert.equal(resultado(() => a.anularRenovacao(renovar(d, '2026-01-20'), primeiro(d).id, antiga)), 'plano_antigo');
});

test('regra 8: o Anular do aviso perante cada tipo de alteração mais recente', () => {
  const agora = m('2026-02-01 12:00');
  const { dados: antes, id } = cliente('2026-01-01', 1);
  const depois = cortar(antes, '2026-01-10 10:00');
  const recentes: [string, Dados][] = [
    ['outro corte', cortar(depois, '2026-01-12 10:00')], ['renovação', renovar(depois, '2026-01-12')], ['nome', a.editarCliente(depois, id, 'Outro', null).dados],
    ['correção', a.corrigirCorte(depois, id, corte(depois, 1), '2026-01-10', '10:01', agora, false).dados],
    ['corte apagado', a.apagarCorte(depois, id, corte(depois, 0)).dados], ['cliente apagado', a.apagarCliente(depois, id).dados],
  ];
  for (const [nome, d] of recentes) assert.equal(resultado(() => a.reporCliente(d, primeiro(antes), primeiro(depois))), 'mudou_entretanto', nome);
  // O que mudou noutro sítio fica.
  const outroTipo = a.guardarTipo(depois, null, 'Barba', 1000, 1).dados;
  assert.deepEqual(a.reporCliente(outroTipo, primeiro(antes), primeiro(depois)).dados.definicoes, outroTipo.definicoes);
});

test('regra 8 com a 2: Anular não devolve um telemóvel que entretanto passou a ser de outro cliente', () => {
  const agora = m('2026-01-05 10:00');
  const novo = { tipoId: 'cortes', pago: '2026-01-05', valorCentimos: 0, usados: 0 };
  const antes = a.criarCliente(vazio(), { nome: 'A', telemovel: '912345678', ...novo }, agora).dados;
  const depois = a.editarCliente(antes, primeiro(antes).id, 'A', null).dados;
  const outro = a.criarCliente(depois, { nome: 'B', telemovel: '912345678', ...novo }, agora).dados;
  assert.equal(resultado(() => a.reporCliente(outro, primeiro(antes), primeiro(depois))), 'telemovel_repetido');
});

test('regra 9: apagar um cliente tira os cortes e pagamentos dele, e só os dele', () => {
  const agora = m('2026-01-20 12:00');
  let d = cliente('2026-01-05', 1, 'nenhum', agora).dados;
  const id = primeiro(d).id;
  d = a.criarCliente(d, { nome: 'Zé', telemovel: null, tipoId: 'dois', pago: '2026-01-05', valorCentimos: 2800, usados: 1 }, agora).dados;
  assert.deepEqual(totais(diasDoMes(d.clientes, '2026-01')), { cortes: 2, pagamentos: 2, recebidoCentimos: 7800 });
  assert.deepEqual(totais(diasDoMes(a.apagarCliente(d, id).dados.clientes, '2026-01')), { cortes: 1, pagamentos: 1, recebidoCentimos: 2800 });
  assert.equal(resultado(() => a.apagarCliente(d, 'x')), 'cliente_apagado');
});

test('regra 10: somas em cêntimos não perdem nem ganham', () => {
  let d = vazio();
  for (let i = 0; i < 30; i++) d = a.criarCliente(d, { nome: `C${i}`, telemovel: null, tipoId: 'cortes', pago: '2026-01-05', valorCentimos: r.lerEuros('19,99'), usados: 0 }, m('2026-01-05 10:00')).dados;
  assert.equal(r.resumo(d.clientes, 'nenhum', '2026-01-31').recebidoCentimos, 59_970);
  assert.equal(totais(diasDoMes(d.clientes, '2026-01')).recebidoCentimos, 59_970);
  for (const v of [10.5, -1, NaN, Infinity, 1_000_000]) assert.equal(resultado(() => r.validarCentimos(v)), 'valor_invalido', String(v));
});

test('ecrã, cartão: o último corte é o mais recente, mesmo que seja do plano anterior', () => {
  let { dados, id } = cliente('2026-12-01', 1);
  dados = cortar(dados, '2026-12-08 10:00');
  dados = renovar(dados, '2026-12-10', '09:00');
  assert.equal(r.ultimoCorte(primeiro(dados).planos)?.dia, '2026-12-10');
  // O corte de dia 8 do plano antigo foi afinal a 15.
  dados = a.corrigirCorte(dados, id, corte(dados, 1), '2026-12-15', '10:00', m('2026-12-24 12:00'), false).dados;
  assert.ok(diasDoMes(dados.clientes, '2026-12').has('2026-12-15'), 'o calendário mostra-o');
  assert.equal(r.ultimoCorte(primeiro(dados).planos)?.dia, '2026-12-15');
});

test('ecrã, calendário: grelha de cada mês entre 2000 e 2040', () => {
  let semana = 5; // 1 de janeiro de 2000 foi um sábado; segunda é 0
  for (let ano = 2000; ano <= 2040; ano++) {
    for (let mes = 1; mes <= 12; mes++) {
      const bissexto = (ano % 4 === 0 && ano % 100 !== 0) || ano % 400 === 0;
      const n = mes === 2 ? (bissexto ? 29 : 28) : [4, 6, 9, 11].includes(mes) ? 30 : 31;
      const g = grelha(`${ano}-${String(mes).padStart(2, '0')}`);
      assert.equal(g.length % 7, 0);
      assert.equal(g.findIndex(Boolean), semana, `${ano}-${mes}`);
      assert.equal(g.filter(Boolean).length, n);
      semana = (semana + n) % 7;
    }
  }
});
