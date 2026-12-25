/** Atalhos partilhados pelos testes da API, da concorrência e do modelo aleatório. */
import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import type { Ambiente } from './apoio.ts';

type Metodo = Parameters<Ambiente['pedir']>[0];
let contador = 0;

/** Cada pedido vem de um IP diferente, para o travão de 300 pedidos por minuto não entrar no que se está a testar. */
export function pedirSemTravao(a: Ambiente, metodo: Metodo, url: string, corpo?: unknown) {
  contador++;
  const ip = `10.${(contador >> 16) & 255}.${(contador >> 8) & 255}.${contador & 255}`;
  return a.pedir(metodo, url, corpo, { 'x-forwarded-for': ip });
}

export interface PedidoCliente {
  id: string; nome: string; telemovel: string | null;
  plano: { id: string; pago: string; precoCentimos: number; cortes: string[] };
}
export function pedidoCliente(pago: string, usados = 1, resto: Partial<PedidoCliente> = {}): PedidoCliente {
  return { id: id(), nome: 'Rui Exemplo', telemovel: null, plano: { id: id(), pago, precoCentimos: 5000, cortes: ids(usados) }, ...resto };
}
export const ids = (n: number): string[] => Array.from({ length: n }, () => id());

export function comum(a: Ambiente) {
  const pedir = (metodo: Metodo, url: string, corpo?: unknown) => pedirSemTravao(a, metodo, url, corpo);
  return {
    pedir,
    as: (instante: string) => { a.relogio.agora = new Date(instante); },
    estado: async () => (await pedir('GET', '/api/estado')).corpo,
    definir: async (prazo: string, cortes = 4, precoCentimos = 5000) => {
      assert.equal((await pedir('PUT', '/api/definicoes', { precoCentimos, cortes, prazo })).estado, 200);
    },
    criar: async (pago: string, usados = 1, resto: Partial<PedidoCliente> = {}) => {
      const p = pedidoCliente(pago, usados, resto);
      const r = await pedir('POST', '/api/clientes', p);
      assert.equal(r.estado, 200, JSON.stringify(r.corpo));
      return p;
    },
    cortar: (cliente: string, extra: object = {}) => pedir('POST', `/api/clientes/${cliente}/cortes`, { id: id(), ...extra }),
    renovar: (cliente: string, pago: string, extra: object = {}) =>
      pedir('POST', `/api/clientes/${cliente}/planos`, { id: id(), pago, precoCentimos: 5000, ...extra }),
  };
}

/** Verifica estado e código, e que o erro só traz os dois campos previstos. */
export function recusado(r: { estado: number; corpo: any }, estado: number, codigo: string, nota = ''): void {
  assert.deepEqual([r.estado, r.corpo.erro], [estado, codigo], nota);
  assert.deepEqual(Object.keys(r.corpo).sort(), ['erro', 'mensagem']);
  assert.ok(r.corpo.mensagem.length > 5);
}
