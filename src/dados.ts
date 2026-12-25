/** Leituras partilhadas pelas rotas. As datas saem da base de dados já como texto, dentro do JSON. */
import type { Executor } from './bd.ts';
import type { Cliente, Definicoes } from './regras.ts';

export async function lerDefinicoes(bd: Executor): Promise<Definicoes> {
  const { rows } = await bd.query<Definicoes>('SELECT preco_centimos AS "precoCentimos", cortes, prazo FROM definicoes');
  return rows[0]!;
}

// Uma só instrução, para que clientes, planos e cortes sejam todos do mesmo instante.
// Dentro de json_build_object, uma coluna date sai como "AAAA-MM-DD".
// Com $1 = null lê todos os clientes; com um id lê só esse.
const SQL_CLIENTES = `
  SELECT c.id, c.nome, c.telemovel,
         (SELECT json_agg(json_build_object(
                   'id', p.id, 'pago', p.pago, 'precoCentimos', p.preco_centimos, 'total', p.total, 'extra', p.extra,
                   'cortes', coalesce(
                     (SELECT json_agg(json_build_object('id', k.id, 'dia', k.dia, 'inicial', k.inicial) ORDER BY k.n)
                      FROM corte k WHERE k.plano_id = p.id), '[]'::json)
                 ) ORDER BY p.ordem)
          FROM plano p WHERE p.cliente_id = c.id) AS planos
  FROM cliente c
  WHERE $1::uuid IS NULL OR c.id = $1
  ORDER BY c.nome, c.id`;

export async function lerClientes(bd: Executor): Promise<Cliente[]> {
  return (await bd.query<Cliente>(SQL_CLIENTES, [null])).rows;
}

export async function lerCliente(bd: Executor, id: string): Promise<Cliente | undefined> {
  return (await bd.query<Cliente>(SQL_CLIENTES, [id])).rows[0];
}
