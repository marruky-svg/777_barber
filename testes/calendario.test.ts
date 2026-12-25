import assert from 'node:assert/strict';
import { test } from 'node:test';
import { corrigirPagamento, renovar } from '../src/acoes.ts';
import { cortesSemData, diasDoMes, grelha, mudarMes, totais, ultimoMes } from '../src/calendario.ts';
import { planoAtual } from '../src/regras.ts';
import { AGORA, comRui, cortar, primeiro } from './apoio.ts';

test('grelha começa à segunda e tem semanas completas', () => {
  const dez = grelha('2026-12'); // 1 de dezembro de 2026 é terça
  assert.deepEqual(dez.slice(0, 3), [null, '2026-12-01', '2026-12-02']);
  assert.equal(dez.length, 35);
  assert.equal(dez[31], '2026-12-31');
  assert.equal(grelha('2026-02').length, 35); // começa a um domingo
  assert.equal(grelha('2026-02')[6], '2026-02-01');
  assert.equal(grelha('2027-02').length, 28); // cabe em quatro semanas certas
  assert.equal(grelha('2028-02').filter(Boolean).length, 29);
});

test('andar entre meses passa o ano', () => {
  assert.equal(mudarMes('2026-12', 1), '2027-01');
  assert.equal(mudarMes('2026-01', -1), '2025-12');
});

test('dias com cortes por hora, ordem no plano e pagamentos', () => {
  let { dados, id } = comRui({ usados: 2 });
  dados = cortar(dados, id, '2026-12-20', '18:00');
  dados = cortar(dados, id, '2026-12-10', '09:30');
  const p = planoAtual(primeiro(dados).planos);
  dados = renovar(dados, id, { planoId: p.id, tipoId: 'dois', pago: '2026-12-20', valorCentimos: 2800, horaCorte: '09:00' }, AGORA, true).dados;
  const dias = diasDoMes(dados.clientes, '2026-12');
  assert.deepEqual([...dias.keys()].sort(), ['2026-12-01', '2026-12-10', '2026-12-20']);
  const d20 = dias.get('2026-12-20');
  assert.deepEqual(d20?.cortes.map((c) => [c.corte.hora, c.plano.tipoNome, c.ordem, c.plano.total]), [['09:00', 'Dois cortes', 1, 2], ['18:00', 'Cortes', 4, 4]]);
  assert.deepEqual(d20?.pagamentos.map((x) => [x.plano.valorCentimos, x.renovacao]), [[2800, true]]);
  assert.equal(dias.get('2026-12-10')?.cortes[0]?.ordem, 3);
  assert.deepEqual(totais(dias), { cortes: 4, pagamentos: 2, recebidoCentimos: 7800 });
  assert.equal(cortesSemData(dados.clientes), 1);
  assert.equal(diasDoMes(dados.clientes, '2026-11').size, 0);
  assert.equal(ultimoMes(dados.clientes, '2026-12-24'), '2026-12');
  assert.equal(ultimoMes(dados.clientes, '2026-10-01'), '2026-12', 'registos à frente do relógio continuam visíveis');
});

test('corrigir um pagamento muda-o de dia e de mês, com o corte sem hora desse dia', () => {
  const { dados, id } = comRui({ usados: 1 });
  const d = corrigirPagamento(dados, id, planoAtual(primeiro(dados).planos).id, '2026-11-30', 4550, AGORA, false).dados;
  assert.equal(diasDoMes(d.clientes, '2026-12').size, 0);
  assert.deepEqual(totais(diasDoMes(d.clientes, '2026-11')), { cortes: 1, pagamentos: 1, recebidoCentimos: 4550 });
});
