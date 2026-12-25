import type { FastifyInstance } from 'fastify';
import type { Contexto } from '../app.ts';
import { transacao } from '../bd.ts';
import { lerClientes, lerDefinicoes } from '../dados.ts';
import { hojeEmLisboa, resumo, type Definicoes } from '../regras.ts';
import { precoCentimos, verCliente } from './comum.ts';

const esquemaDefinicoes = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['precoCentimos', 'cortes', 'prazo'],
    properties: {
      precoCentimos,
      cortes: { type: 'integer', minimum: 1, maximum: 20 },
      prazo: { enum: ['nenhum', 'perde', 'acumula'] },
    },
  },
};

export function rotasEstado(api: FastifyInstance, { bd, agora }: Contexto): void {
  // O Docker chama isto de 30 em 30 segundos: só aparece nos logs se falhar.
  api.get('/saude', { config: { publica: true }, logLevel: 'error' }, async () => {
    await bd.query('SELECT 1');
    return { ok: true };
  });

  api.get('/estado', async () => transacao(bd, async (tx) => {
    // Uma só fotografia da base de dados para as definições e os clientes.
    await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const definicoes = await lerDefinicoes(tx);
    const clientes = await lerClientes(tx);
    const hoje = hojeEmLisboa(agora());
    return {
      hoje,
      definicoes,
      resumo: resumo(clientes, definicoes.prazo, hoje),
      clientes: clientes.map((c) => verCliente(c, definicoes, hoje)),
    };
  }));

  api.put<{ Body: Definicoes }>('/definicoes', { schema: esquemaDefinicoes }, async ({ body }) => {
    await bd.query('UPDATE definicoes SET preco_centimos = $1, cortes = $2, prazo = $3', [body.precoCentimos, body.cortes, body.prazo]);
    return { definicoes: await lerDefinicoes(bd) };
  });
}
