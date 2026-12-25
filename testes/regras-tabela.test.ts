/** Tabelas de casos tiradas da especificação, uma por regra de negócio. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  hojeEmLisboa, maisUmMes, normalizarTelemovel, primeiroPlano, renovacao, resumo, saldo, validarAnularCorte, validarAnularPlano, validarCorte,
  type Definicoes, type Plano, type Prazo,
} from '../src/regras.ts';

let n = 0;
const def = (prazo: Prazo, cortes = 4): Definicoes => ({ precoCentimos: 5000, cortes, prazo });
const plano = (pago: string, dias: (string | null)[], resto: Partial<Plano> = {}): Plano => ({
  id: `p${++n}`, pago, precoCentimos: 5000, total: 4, extra: 0, cortes: dias.map((dia) => ({ id: `c${++n}`, dia, inicial: false })), ...resto,
});
/** 'ok' ou o código do erro. */
function tentar(fazer: () => unknown): string {
  try { fazer(); return 'ok'; } catch (e) {
    const { codigo } = e as { codigo?: string };
    if (!codigo) throw e;
    return codigo;
  }
}

test('regra 4: o último dia válido é o mesmo dia do mês seguinte, limitado ao fim do mês', () => {
  const casos: [string, string][] = [
    ['2026-01-01', '2026-02-01'], ['2026-01-28', '2026-02-28'], ['2026-01-29', '2026-02-28'], ['2026-01-30', '2026-02-28'], ['2026-01-31', '2026-02-28'],
    ['2028-01-28', '2028-02-28'], ['2028-01-29', '2028-02-29'], ['2028-01-30', '2028-02-29'], ['2028-01-31', '2028-02-29'],
    ['2026-02-28', '2026-03-28'], ['2028-02-28', '2028-03-28'], ['2028-02-29', '2028-03-29'], ['2026-03-31', '2026-04-30'], ['2026-03-30', '2026-04-30'],
    ['2026-04-30', '2026-05-30'], ['2026-05-31', '2026-06-30'], ['2026-07-31', '2026-08-31'], ['2026-08-31', '2026-09-30'], ['2026-10-31', '2026-11-30'],
    ['2026-11-30', '2026-12-30'], ['2026-12-01', '2027-01-01'], ['2026-12-31', '2027-01-31'], ['2027-12-31', '2028-01-31'],
    ['2000-01-31', '2000-02-29'], ['2100-01-31', '2100-02-28'],
  ];
  for (const [pago, fim] of casos) assert.equal(maisUmMes(pago), fim, pago);
});

test('regra 4: último dia válido e dia seguinte, nos três prazos', () => {
  // pago, último dia, dia seguinte
  const datas: [string, string, string][] = [
    ['2026-12-24', '2027-01-24', '2027-01-25'], ['2027-01-31', '2027-02-28', '2027-03-01'], ['2028-01-31', '2028-02-29', '2028-03-01'],
    ['2028-01-30', '2028-02-29', '2028-03-01'], ['2027-03-31', '2027-04-30', '2027-05-01'], ['2026-11-30', '2026-12-30', '2026-12-31'], ['2026-12-31', '2027-01-31', '2027-02-01'],
  ];
  for (const [pago, ultimo, seguinte] of datas) {
    const p = [plano(pago, [pago])];
    for (const prazo of ['perde', 'acumula'] as const) {
      const nota = `${prazo} ${pago}`;
      assert.deepEqual([saldo(p, prazo, ultimo).fim, saldo(p, prazo, ultimo).expirado, saldo(p, prazo, ultimo).restam], [ultimo, false, 3], nota);
      assert.equal(saldo(p, prazo, seguinte).expirado, true, nota);
      assert.equal(tentar(() => validarCorte(p, prazo, ultimo, ultimo, false)), 'ok', nota);
      assert.equal(tentar(() => validarCorte(p, prazo, seguinte, seguinte, false)), 'plano_expirado', nota);
      assert.equal(tentar(() => validarCorte(p, prazo, seguinte, ultimo, false)), 'ok', `esquecido, ${nota}`);
    }
    assert.deepEqual([saldo(p, 'nenhum', '2099-01-01').fim, saldo(p, 'nenhum', '2099-01-01').expirado], [null, false]);
    assert.equal(tentar(() => validarCorte(p, 'nenhum', '2099-01-01', '2099-01-01', false)), 'ok');
  }
});

test('regra 4: o corte esquecido dentro do prazo só entra se houver saldo', () => {
  const cheio = [plano('2026-11-10', ['2026-11-10', '2026-11-12', '2026-11-20', '2026-12-01'])];
  for (const prazo of ['perde', 'acumula'] as const) assert.equal(tentar(() => validarCorte(cheio, prazo, '2026-12-24', '2026-12-05', true)), 'plano_gasto');
});

test('regra 6: renovar com sobras, tabela por prazo, uso e data', () => {
  const sobra = (usados: number, total = 4) => [plano('2026-12-01', Array<null>(usados).fill(null), { total, extra: total - 4 })];
  const casos: [Prazo, number, string, string, number][] = [
    // prazo, usados, hoje, resultado, extra
    ['nenhum', 0, '2026-12-01', 'ok', 4], ['nenhum', 1, '2026-12-20', 'ok', 3], ['nenhum', 3, '2027-12-20', 'ok', 1], ['nenhum', 4, '2026-12-20', 'ok', 0],
    ['acumula', 0, '2026-12-20', 'ok', 4], ['acumula', 1, '2027-01-01', 'ok', 3], ['acumula', 1, '2027-01-02', 'ok', 3], ['acumula', 2, '2027-09-01', 'ok', 2], ['acumula', 4, '2026-12-20', 'ok', 0],
    ['perde', 0, '2026-12-20', 'plano_por_gastar', 0], ['perde', 3, '2027-01-01', 'plano_por_gastar', 0], ['perde', 3, '2027-01-02', 'ok', 0],
    ['perde', 0, '2027-01-02', 'ok', 0], ['perde', 4, '2026-12-01', 'ok', 0],
  ];
  for (const [prazo, usados, hoje, resultado, extra] of casos) {
    const nota = `${prazo}, ${usados} usados, ${hoje}`;
    const p = sobra(usados);
    assert.equal(tentar(() => renovacao(p, def(prazo), hoje, hoje, false, false)), resultado, nota);
    assert.equal(saldo(p, prazo, hoje).podeRenovar, resultado === 'ok', nota);
    if (resultado === 'ok') {
      assert.deepEqual(renovacao(p, def(prazo), hoje, hoje, false, false), { total: 4 + extra, extra }, nota);
      assert.equal(saldo(p, prazo, hoje).transitam, extra, nota);
    }
  }
});

test('regras 5 e 6: sobras em cadeia, com as definições a mudar pelo meio', () => {
  const planos = [plano('2026-01-31', ['2026-01-31'])];
  const passos: [Definicoes, string, number, number, number][] = [
    // definições, dia da renovação (sempre com corte), extra esperado, total esperado, cortes gastos antes da renovação seguinte
    [def('nenhum'), '2026-02-10', 3, 7, 2], // sobram 5
    [def('acumula', 6), '2026-05-10', 5, 11, 1], // sobram 10
    [def('nenhum', 1), '2026-06-10', 10, 11, 11], // sobram 0
    [def('perde', 4), '2026-06-11', 0, 4, 1], // sobram 3
    [def('perde', 4), '2026-07-12', 0, 4, 1], // o anterior expirou a 11 de julho: perdem-se
    [def('acumula', 4), '2026-09-30', 3, 7, 1],
  ];
  for (const [d, dia, extra, total, gastos] of passos) {
    const r = renovacao(planos, d, dia, dia, true, false);
    assert.deepEqual(r, { total, extra }, dia);
    planos.push(plano(dia, [dia, ...Array<null>(gastos - 1).fill(null)], r));
    assert.equal(saldo(planos, 'nenhum', dia).restam, total - gastos, dia);
  }
  assert.deepEqual(planos.map((p) => p.total), [4, 7, 11, 11, 4, 4, 7]);
});

test('regra 4: mudar o prazo a meio vale já para os planos abertos, nos dois sentidos', () => {
  const p = [plano('2026-11-10', ['2026-11-10'])];
  const ver = (prazo: Prazo) => { const s = saldo(p, prazo, '2026-12-24'); return [s.expirado, s.tipo, s.transitam, s.restam]; };
  assert.deepEqual(ver('nenhum'), [false, 'ativo', 3, 3]);
  assert.deepEqual(ver('perde'), [true, 'renovar', 0, 3]);
  assert.deepEqual(ver('acumula'), [true, 'renovar', 3, 3]);
  assert.deepEqual(ver('nenhum'), [false, 'ativo', 3, 3]);
});

test('regras 7 e 8: datas do corte e repetição no mesmo dia, também contra planos antigos', () => {
  const antigo = plano('2026-12-01', ['2026-12-01', '2026-12-10', null, null]);
  const p = [antigo, plano('2026-12-10', [], { total: 4 })];
  const casos: [string, boolean, string][] = [
    ['2026-12-09', true, 'data_antes_do_plano'], ['2026-12-10', false, 'corte_no_mesmo_dia'], ['2026-12-10', true, 'ok'],
    ['2026-12-11', false, 'ok'], ['2026-12-24', false, 'ok'], ['2026-12-25', true, 'data_no_futuro'],
  ];
  for (const [dia, confirmar, resultado] of casos) assert.equal(tentar(() => validarCorte(p, 'nenhum', '2026-12-24', dia, confirmar)), resultado, `${dia} ${confirmar}`);
  assert.equal(tentar(() => renovacao([antigo], def('nenhum'), '2026-12-24', '2026-12-10', true, false)), 'corte_no_mesmo_dia');
  assert.equal(tentar(() => renovacao([antigo], def('nenhum'), '2026-12-24', '2026-12-10', false, false)), 'ok', 'renovar sem corte não repete corte');
  assert.equal(tentar(() => renovacao([antigo], def('nenhum'), '2026-12-24', '2026-12-25', false, false)), 'data_no_futuro');
});

test('regra 9: cliente a meio, de 0 ao total, e nem mais um', () => {
  for (const cortes of [1, 4, 20]) {
    for (let usados = 0; usados <= cortes; usados++) assert.deepEqual(primeiroPlano(def('nenhum', cortes), '2026-12-24', '2026-12-24', usados), { total: cortes, extra: 0 });
    assert.equal(tentar(() => primeiroPlano(def('nenhum', cortes), '2026-12-24', '2026-12-24', cortes + 1)), 'cortes_a_mais');
  }
  assert.equal(tentar(() => primeiroPlano(def('nenhum'), '2026-12-24', '2026-12-25', 0)), 'data_no_futuro');
});

test('regra 10: que cortes e que renovações se podem anular', () => {
  const p1 = plano('2026-11-01', ['2026-11-01']), p2 = plano('2026-12-01', ['2026-12-01']), p3 = plano('2026-12-10', []);
  p2.cortes[0]!.inicial = true;
  const corte = (p: Plano) => p.cortes[0]!.id;
  assert.equal(tentar(() => validarAnularCorte([p1, p2], corte(p2))), 'ok');
  assert.equal(tentar(() => validarAnularCorte([p1, p2], corte(p1))), 'plano_antigo');
  assert.equal(tentar(() => validarAnularPlano([p1, p2], p2.id)), 'ok');
  assert.equal(tentar(() => validarAnularPlano([p1, p2, p3], p2.id)), 'plano_antigo');
  assert.equal(tentar(() => validarAnularPlano([p1, p2, p3], p3.id)), 'ok');
  assert.equal(tentar(() => validarAnularPlano([p1], p1.id)), 'primeiro_plano');
  // O corte da renovação foi apagado e entrou outro: já não é "o corte criado com a renovação".
  p2.cortes = [{ id: 'outro', dia: '2026-12-05', inicial: false }];
  assert.equal(tentar(() => validarAnularPlano([p1, p2], p2.id)), 'plano_com_cortes');
});

test('regra 12: telemóveis', () => {
  const bons: [string | null | undefined, string | null][] = [
    ['912345678', '351912345678'], ['+351 912 345 678', '351912345678'], ['(+351) 912-345-678', '351912345678'], ['+44 7911 123456', '447911123456'],
    ['253123456', '351253123456'], ['', null], ['   ', null], [null, null], [undefined, null],
  ];
  for (const [t, certo] of bons) assert.equal(tentar(() => assert.equal(normalizarTelemovel(t), certo, String(t))), 'ok', String(t));
  for (const t of ['91234567', '9123 45', 'abc', '91234567x', '١٢٣٤٥٦٧٨٩', '+', '1234567890123456']) assert.equal(tentar(() => normalizarTelemovel(t)), 'telemovel_invalido', t);
});

test('regra 13: só contam os planos pagos no mês corrente, incluindo os que já não são o atual', () => {
  const cliente = (planos: Plano[]) => ({ id: 'x', nome: 'X', telemovel: null, planos });
  const lista = [
    cliente([plano('2026-11-30', [], { precoCentimos: 1 }), plano('2026-12-01', [null, null, null, null], { precoCentimos: 10 }), plano('2026-12-31', [], { precoCentimos: 100 })]),
    cliente([plano('2025-12-15', [null, null, null, null], { precoCentimos: 1000 })]),
  ];
  assert.deepEqual(resumo(lista, 'nenhum', '2026-12-31'), { ativos: 1, porRenovar: 1, recebidoCentimos: 110 });
  assert.equal(resumo(lista, 'nenhum', '2027-01-01').recebidoCentimos, 0);
  assert.equal(resumo(lista, 'nenhum', '2026-11-30').recebidoCentimos, 1);
});

test('regra 8: hoje em Lisboa à volta da meia-noite e das mudanças de hora', () => {
  const casos: [string, string][] = [
    ['2026-12-31T23:59:59Z', '2026-12-31'], ['2027-01-01T00:00:00Z', '2027-01-01'],
    ['2027-03-27T23:59:59Z', '2027-03-27'], ['2027-03-28T00:30:00Z', '2027-03-28'], ['2027-03-28T22:59:59Z', '2027-03-28'], ['2027-03-28T23:00:00Z', '2027-03-29'],
    ['2027-10-30T22:59:59Z', '2027-10-30'], ['2027-10-30T23:00:00Z', '2027-10-31'], ['2027-10-31T23:59:59Z', '2027-10-31'], ['2027-11-01T00:00:00Z', '2027-11-01'],
    ['2028-02-29T12:00:00Z', '2028-02-29'],
  ];
  for (const [instante, dia] of casos) assert.equal(hojeEmLisboa(new Date(instante)), dia, instante);
});
