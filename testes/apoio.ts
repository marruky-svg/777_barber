import assert from 'node:assert/strict';
import { criarCliente, registarCorte } from '../src/acoes.ts';
import { ErroApp } from '../src/regras.ts';
import type { Cliente, Dados, Momento, Prazo } from '../src/regras.ts';

export const AGORA: Momento = { dia: '2026-12-24', hora: '17:39' };

export const vazio = (prazo: Prazo = 'nenhum'): Dados => ({
  definicoes: {
    prazo,
    tipos: [
      { id: 'cortes', nome: 'Cortes', precoCentimos: 5000, cortes: 4, arquivado: false },
      { id: 'dois', nome: 'Dois cortes', precoCentimos: 2800, cortes: 2, arquivado: false },
    ],
  },
  clientes: [],
});

export function comRui(mais: Partial<Parameters<typeof criarCliente>[1]> = {}, prazo: Prazo = 'nenhum', agora = AGORA): { dados: Dados; id: string } {
  const r = criarCliente(vazio(prazo), {
    nome: 'Rui', telemovel: '912345678', tipoId: 'cortes', pago: '2026-12-01', valorCentimos: 5000, usados: 1, ...mais,
  }, agora);
  return { dados: r.dados, id: (r.cliente as Cliente).id };
}

export function cortar(dados: Dados, id: string, dia: string, hora = '10:00'): Dados {
  return registarCorte(dados, id, { dia, hora }, AGORA, false).dados;
}

export function falha(fn: () => unknown, codigo: string): void {
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof ErroApp, String(e));
    assert.equal(e.codigo, codigo, e.message);
    return true;
  });
}

export const primeiro = (d: Dados): Cliente => d.clientes[0] as Cliente;
