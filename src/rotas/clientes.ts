/**
 * Escritas sobre clientes. Cada uma é uma transação que começa por trancar a linha do cliente,
 * por isso dois pedidos ao mesmo tempo sobre o mesmo cliente fazem-se um a seguir ao outro.
 *
 * Os ids vêm do browser. Se a resposta se perder pelo caminho, ele repete o pedido com o mesmo id e
 * recebe o cliente como está, sem corte nem pagamento a dobrar. O mesmo id com outros dados é um erro.
 */
import type { FastifyInstance } from 'fastify';
import type { Contexto } from '../app.ts';
import { transacao, type Executor } from '../bd.ts';
import { lerCliente, lerDefinicoes } from '../dados.ts';
import { ErroApp, idRepetido } from '../erros.ts';
import {
  hojeEmLisboa, normalizarNome, normalizarTelemovel, planoAtual, primeiroPlano, renovacao,
  validarAnularCorte, validarAnularPlano, validarCorte, type Cliente, type Definicoes, type Plano,
} from '../regras.ts';
import { data, nome, precoCentimos, telemovel, uuid, verCliente } from './comum.ts';

interface NovoCliente { id: string; nome: string; telemovel?: string | null; plano: { id: string; pago: string; precoCentimos: number; cortes: string[] } }
interface EditarCliente { nome?: string; telemovel?: string | null }
interface NovoCorte { id: string; dia?: string; confirmar?: boolean }
interface NovoPlano { id: string; pago: string; precoCentimos: number; corteId?: string | null; confirmar?: boolean }
interface ApagarCliente { criacao?: { planoId: string; cortes: string[] } }
type DoCliente = { Params: { id: string } };

const objeto = (required: string[], properties: Record<string, object>) => ({ type: 'object', additionalProperties: false, required, properties });
const parametros = (...ids: string[]) => objeto(ids, Object.fromEntries(ids.map((i) => [i, uuid])));
const confirmar = { type: 'boolean' };
const listaCortes = { type: 'array', maxItems: 20, uniqueItems: true, items: uuid };

const esquemas = {
  criar: {
    body: objeto(['id', 'nome', 'plano'], {
      id: uuid, nome, telemovel,
      // "cortes" traz um id por cada corte já usado.
      plano: objeto(['id', 'pago', 'precoCentimos', 'cortes'], {
        id: uuid, pago: data, precoCentimos, cortes: listaCortes,
      }),
    }),
  },
  editar: { params: parametros('id'), body: { ...objeto([], { nome, telemovel }), minProperties: 1 } },
  // Com "criacao" é um Anular: só apaga se o cliente ainda tiver apenas o que foi criado com ele.
  apagar: { params: parametros('id'), body: objeto([], { criacao: objeto(['planoId', 'cortes'], { planoId: uuid, cortes: listaCortes }) }) },
  // Sem "dia" o corte é de hoje, e quem sabe que dia é hoje é o servidor.
  corte: { params: parametros('id'), body: objeto(['id'], { id: uuid, dia: data, confirmar }) },
  apagarCorte: { params: parametros('id', 'corteId') },
  plano: {
    params: parametros('id'),
    body: objeto(['id', 'pago', 'precoCentimos'], { id: uuid, pago: data, precoCentimos, corteId: { ...uuid, nullable: true }, confirmar }),
  },
  apagarPlano: { params: parametros('id', 'planoId') },
};

export function rotasClientes(api: FastifyInstance, { bd, agora }: Contexto): void {
  /** Tranca o cliente, corre "fazer" e devolve o cliente já atualizado. */
  const mudar = (id: string, fazer: (tx: Executor, cliente: Cliente, def: Definicoes, hoje: string) => Promise<void>) =>
    transacao(bd, async (tx) => {
      await tx.query('SELECT 1 FROM cliente WHERE id = $1 FOR UPDATE', [id]);
      const cliente = await lerCliente(tx, id);
      if (!cliente) throw new ErroApp('cliente_inexistente', 'Este cliente já foi apagado.', 404);
      const def = await lerDefinicoes(tx);
      const hoje = hojeEmLisboa(agora());
      await fazer(tx, cliente, def, hoje);
      return { cliente: verCliente((await lerCliente(tx, id))!, def, hoje) };
    });

  api.post<{ Body: NovoCliente }>('/clientes', { schema: esquemas.criar }, ({ body }) => transacao(bd, async (tx) => {
    const { plano } = body;
    const cliente = { id: body.id, nome: normalizarNome(body.nome), telemovel: normalizarTelemovel(body.telemovel) };
    const def = await lerDefinicoes(tx);
    const hoje = hojeEmLisboa(agora());
    // O mesmo pedido duas vezes ao mesmo tempo: o segundo espera aqui. Sem isto podia esbarrar primeiro no
    // telemóvel único e responder que o número já é de outro cliente.
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [cliente.id]);
    const { rowCount } = await tx.query(
      'INSERT INTO cliente (id, nome, telemovel) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING',
      [cliente.id, cliente.nome, cliente.telemovel],
    );
    if (rowCount) {
      const { total, extra } = primeiroPlano(def, hoje, plano.pago, plano.cortes.length);
      await inserirPlano(tx, cliente.id, 1, { ...plano, total, extra });
      // Só se sabe a data do primeiro corte; os outros ficam sem data, em vez de inventar uma.
      for (const [i, id] of plano.cortes.entries()) await inserirCorte(tx, plano.id, id, i === 0 ? plano.pago : null, true);
    }
    const guardado = await lerCliente(tx, cliente.id);
    const primeiro = guardado?.planos[0];
    if (!rowCount && !(guardado?.nome === cliente.nome && guardado.telemovel === cliente.telemovel && mesmoPlano(primeiro, plano, plano.cortes))) {
      throw idRepetido();
    }
    return { cliente: verCliente(guardado!, def, hoje) };
  }));

  api.patch<DoCliente & { Body: EditarCliente }>('/clientes/:id', { schema: esquemas.editar }, ({ params, body }) =>
    mudar(params.id, async (tx, cliente) => {
      const novoNome = body.nome === undefined ? cliente.nome : normalizarNome(body.nome);
      const novoTelemovel = body.telemovel === undefined ? cliente.telemovel : normalizarTelemovel(body.telemovel);
      await tx.query('UPDATE cliente SET nome = $2, telemovel = $3 WHERE id = $1', [cliente.id, novoNome, novoTelemovel]);
    }));

  // Os DELETE são idempotentes: apagar o que já não existe dá o mesmo resultado, para se poderem repetir.
  api.delete<DoCliente & { Body: ApagarCliente }>('/clientes/:id', { schema: esquemas.apagar }, ({ params, body }) => transacao(bd, async (tx) => {
    await tx.query('SELECT 1 FROM cliente WHERE id = $1 FOR UPDATE', [params.id]);
    const cliente = await lerCliente(tx, params.id);
    if (cliente && body.criacao && !soTemACriacao(cliente, body.criacao)) {
      throw new ErroApp('cliente_mudou', 'Não anulei: este cliente já tem outros registos.');
    }
    await tx.query('DELETE FROM cliente WHERE id = $1', [params.id]);
    return { cliente: null };
  }));

  api.post<DoCliente & { Body: NovoCorte }>('/clientes/:id/cortes', { schema: esquemas.corte }, ({ params, body }) =>
    mudar(params.id, async (tx, { planos }, def, hoje) => {
      const repetido = planos.flatMap((p) => p.cortes).find((c) => c.id === body.id);
      if (repetido) {
        if (body.dia !== undefined && body.dia !== repetido.dia) throw idRepetido();
        return;
      }
      const dia = body.dia ?? hoje;
      validarCorte(planos, def.prazo, hoje, dia, body.confirmar ?? false);
      await inserirCorte(tx, planoAtual(planos).id, body.id, dia, false);
    }));

  api.delete<{ Params: { id: string; corteId: string } }>('/clientes/:id/cortes/:corteId', { schema: esquemas.apagarCorte }, ({ params }) =>
    mudar(params.id, async (tx, { planos }) => {
      if (!planos.some((p) => p.cortes.some((c) => c.id === params.corteId))) {
        return recusarSeExistir(tx, 'SELECT 1 FROM corte WHERE id = $1', params.corteId);
      }
      validarAnularCorte(planos, params.corteId);
      await tx.query('DELETE FROM corte WHERE id = $1', [params.corteId]);
    }));

  api.post<DoCliente & { Body: NovoPlano }>('/clientes/:id/planos', { schema: esquemas.plano }, ({ params, body }) =>
    mudar(params.id, async (tx, { id, planos }, def, hoje) => {
      const cortes = body.corteId ? [body.corteId] : [];
      const repetido = planos.find((p) => p.id === body.id);
      if (repetido) {
        if (!mesmoPlano(repetido, body, cortes)) throw idRepetido();
        return;
      }
      const { total, extra } = renovacao(planos, def, hoje, body.pago, cortes.length > 0, body.confirmar ?? false);
      await inserirPlano(tx, id, planos.length + 1, { ...body, total, extra });
      for (const corteId of cortes) await inserirCorte(tx, body.id, corteId, body.pago, true);
    }));

  api.delete<{ Params: { id: string; planoId: string } }>('/clientes/:id/planos/:planoId', { schema: esquemas.apagarPlano }, ({ params }) =>
    mudar(params.id, async (tx, { planos }) => {
      if (!planos.some((p) => p.id === params.planoId)) {
        return recusarSeExistir(tx, 'SELECT 1 FROM plano WHERE id = $1', params.planoId);
      }
      validarAnularPlano(planos, params.planoId);
      await tx.query('DELETE FROM plano WHERE id = $1', [params.planoId]);
    }));
}

async function inserirPlano(tx: Executor, clienteId: string, ordem: number, p: Omit<Plano, 'cortes'>): Promise<void> {
  await tx.query(
    'INSERT INTO plano (id, cliente_id, ordem, pago, preco_centimos, total, extra) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [p.id, clienteId, ordem, p.pago, p.precoCentimos, p.total, p.extra],
  );
}

async function inserirCorte(tx: Executor, planoId: string, id: string, dia: string | null, inicial: boolean): Promise<void> {
  await tx.query('INSERT INTO corte (id, plano_id, dia, inicial) VALUES ($1, $2, $3, $4)', [id, planoId, dia, inicial]);
}

/** O plano guardado foi criado por um pedido igual a este? */
function mesmoPlano(guardado: Plano | undefined, pedido: { id: string; pago: string; precoCentimos: number }, cortes: string[]): boolean {
  const iniciais = guardado?.cortes.filter((c) => c.inicial).map((c) => c.id);
  return guardado?.id === pedido.id && guardado.pago === pedido.pago && guardado.precoCentimos === pedido.precoCentimos
    && iniciais?.join() === cortes.join();
}

function soTemACriacao({ planos }: Cliente, { planoId, cortes }: { planoId: string; cortes: string[] }): boolean {
  const atuais = planoAtual(planos).cortes.map((c) => c.id);
  return planos.length === 1 && planoAtual(planos).id === planoId && [...atuais].sort().join() === [...cortes].sort().join();
}

/** O id não é deste cliente. Se for de outro é um engano; se não existir, já tinha sido apagado. */
async function recusarSeExistir(tx: Executor, sql: string, id: string): Promise<void> {
  if ((await tx.query(sql, [id])).rowCount) throw new ErroApp('nao_encontrado', 'Esse registo não é deste cliente.', 404);
}
