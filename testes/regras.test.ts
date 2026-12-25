import assert from 'node:assert/strict';
import { test } from 'node:test';
import { problemaDaPassword } from '../src/password.ts';
import { hojeEmLisboa, maisUmMes, normalizarNome, normalizarTelemovel, renovacao, saldo, validarAnularPlano, validarCorte, type Definicoes, type Plano } from '../src/regras.ts';

const def = (prazo: Definicoes['prazo']): Definicoes => ({ precoCentimos: 5000, cortes: 4, prazo });
let n = 0;
const plano = (pago: string, dias: (string | null)[], extra: Partial<Plano> = {}): Plano => ({
  id: `p${++n}`, pago, precoCentimos: 5000, total: 4, extra: 0, cortes: dias.map((dia) => ({ id: `c${++n}`, dia, inicial: false })), ...extra,
});
const codigo = (c: string) => (e: unknown) => (e as { codigo?: string }).codigo === c;

test('mais um mês fica no mesmo dia ou no fim do mês', () => {
  assert.equal(maisUmMes('2026-01-31'), '2026-02-28');
  assert.equal(maisUmMes('2028-01-31'), '2028-02-29');
  assert.equal(maisUmMes('2026-12-24'), '2027-01-24');
  assert.equal(maisUmMes('2026-02-28'), '2026-03-28');
});

test('hoje segue a hora de Lisboa, no inverno e no verão', () => {
  assert.equal(hojeEmLisboa(new Date('2026-12-24T23:59:00Z')), '2026-12-24');
  assert.equal(hojeEmLisboa(new Date('2026-07-01T23:30:00Z')), '2026-07-02');
});

test('o saldo conta-se a partir dos cortes', () => {
  const p = plano('2026-12-01', ['2026-12-01', null, null]);
  assert.deepEqual([saldo([p], 'nenhum', '2027-06-01').restam, saldo([p], 'nenhum', '2027-06-01').tipo], [1, 'ultimo']);
  assert.equal(saldo([p], 'perde', '2027-01-01').expirado, false);
  assert.equal(saldo([p], 'perde', '2027-01-02').tipo, 'renovar');
});

test('cortes: limites de datas, plano gasto, prazo e mesmo dia', () => {
  const p = [plano('2026-12-01', ['2026-12-01'])];
  assert.throws(() => validarCorte(p, 'nenhum', '2026-12-24', '2026-12-25', false), codigo('data_no_futuro'));
  assert.throws(() => validarCorte(p, 'nenhum', '2026-12-24', '2026-11-30', false), codigo('data_antes_do_plano'));
  assert.throws(() => validarCorte(p, 'nenhum', '2026-12-24', '2026-12-01', false), codigo('corte_no_mesmo_dia'));
  validarCorte(p, 'nenhum', '2026-12-24', '2026-12-01', true);
  assert.throws(() => validarCorte(p, 'acumula', '2027-02-01', '2027-02-01', false), codigo('plano_expirado'));
  validarCorte(p, 'acumula', '2027-02-01', '2027-01-01', false); // Esquecido, mas dentro do prazo.
  const gasto = [plano('2026-12-01', ['2026-12-01', null, null, null])];
  assert.throws(() => validarCorte(gasto, 'nenhum', '2026-12-24', '2026-12-24', true), codigo('plano_gasto'));
});

test('renovar: as sobras passam, menos no prazo que as perde', () => {
  const p = [plano('2026-12-01', ['2026-12-01'])];
  assert.deepEqual(renovacao(p, def('nenhum'), '2026-12-24', '2026-12-24', true, false), { total: 7, extra: 3 });
  assert.deepEqual(renovacao(p, def('acumula'), '2027-02-01', '2027-02-01', true, false), { total: 7, extra: 3 });
  assert.throws(() => renovacao(p, def('perde'), '2026-12-24', '2026-12-24', true, false), codigo('plano_por_gastar'));
  assert.deepEqual(renovacao(p, def('perde'), '2027-02-01', '2027-02-01', true, false), { total: 4, extra: 0 });
  // Em "perde", com cortes por usar, o pagamento tem de ser depois do último dia do plano antigo (1 de janeiro).
  assert.throws(() => renovacao(p, def('perde'), '2027-02-01', '2027-01-01', true, false), codigo('pagamento_no_prazo'));
  assert.equal(renovacao(p, def('perde'), '2027-02-01', '2027-01-02', true, false).total, 4);
  assert.equal(renovacao([plano('2026-12-01', ['2026-12-01', null, null, null])], def('perde'), '2026-12-24', '2026-12-20', true, false).total, 4);
  assert.equal(renovacao(p, def('acumula'), '2027-02-01', '2027-01-01', true, false).total, 7);
  assert.throws(() => renovacao(p, def('nenhum'), '2026-12-24', '2026-11-30', false, false), codigo('data_antes_do_plano'));
});

test('anular renovação: só a última, e só com o corte que veio com ela', () => {
  const a = plano('2026-11-01', ['2026-11-01']);
  const b = plano('2026-12-01', ['2026-12-01']);
  b.cortes[0]!.inicial = true;
  validarAnularPlano([a, b], b.id);
  assert.throws(() => validarAnularPlano([a, b], a.id), codigo('plano_antigo'));
  assert.throws(() => validarAnularPlano([a], a.id), codigo('primeiro_plano'));
  b.cortes.push({ id: 'x', dia: '2026-12-10', inicial: false });
  assert.throws(() => validarAnularPlano([a, b], b.id), codigo('plano_com_cortes'));
});

test('nomes e telemóveis normalizados', () => {
  assert.equal(normalizarNome('  Zé   Silva '), 'Zé Silva');
  assert.throws(() => normalizarNome('  - '), codigo('nome_vazio'));
  for (const invisivel of ['\u200b', '\u202e', '\u0007']) assert.throws(() => normalizarNome(`Rui${invisivel}`), codigo('nome_invalido'));
  for (const t of ['912 345 678', '+351 912345678', '00351912345678', '351912345678', '\u202a+351 912 345 678\u202c']) assert.equal(normalizarTelemovel(t), '351912345678');
  assert.equal(normalizarTelemovel(' '), null);
  for (const t of ['12345', '91234567a', '912345678901234567', '0912345678', '+0351912345678', '+912345678', '00912345678']) assert.throws(() => normalizarTelemovel(t), codigo('telemovel_invalido'));
});

test('passwords previsíveis são recusadas', () => {
  for (const ma of ['curta', 'aaaaaaaaaaaaaaaa', 'corte e navalha 777', 'a minha BARBearia', 'xx-Password-xx', 'azul 123456 verde', 'qwerty e mais', 'sou o joão silva']) {
    assert.ok(problemaDaPassword(ma, 'joao'), ma);
  }
  assert.equal(problemaDaPassword('tesoura azul no telhado', 'joao'), null);
});

test('folha de cálculo: nenhum valor é lido como fórmula', async () => {
  const caminho = '../public/folha.js'; // Numa variável, porque é JavaScript sem tipos.
  const { celula } = await import(caminho);
  for (const mau of ['=1+1', ' =1', '\t=1', '+1', '-1', '@A', '"=1"', "'=1", '＝1', '＋1', '－1', '＠A']) assert.equal(celula(mau)[0], "'", mau);
  assert.equal(celula('Zé\tSilva'), 'Zé Silva');
  assert.equal(celula('50,00'), '50,00');
  assert.equal(celula(null), '');
});
