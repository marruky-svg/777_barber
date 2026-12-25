/**
 * IndexedDB: a base de dados que vive no telemóvel. É o único ficheiro que lhe toca.
 *
 * Tudo o que grava passa por `transacao`: lê, valida e grava numa só transação do navegador. Se algo falhar a meio,
 * o navegador desfaz tudo. Duas janelas abertas ficam em fila, por isso cada uma parte sempre dos dados mais recentes.
 */
import { COPIA_INICIAL, comAlteracao, comCopiaFeita, criarCopiaPorReparar } from './copia.ts';
import type { EstadoCopia } from './copia.ts';
import { ErroApp } from './regras.ts';
import type { Cliente, Dados, Definicoes } from './regras.ts';
import { separarDados, validarDados, validarTelemoveisNovos } from './validar.ts';
import type { ComProblema } from './validar.ts';

const NOME = 'planos777';
const VERSAO = 1;
const DEFINICOES_INICIAIS: Definicoes = {
  prazo: 'nenhum',
  tipos: [{ id: 'cortes', nome: 'Cortes', precoCentimos: 5000, cortes: 4, arquivado: false }],
};

/** `comProblema`: registos estragados. Mostram-se, mas nunca se gravam por cima nem se apagam. */
export interface Registo { dados: Dados; comProblema: ComProblema[]; copia: EstadoCopia }

let ligacao: IDBDatabase | null = null;

function largar(bd: IDBDatabase): void {
  bd.close();
  if (ligacao === bd) ligacao = null;
}

/** Para mudar o esquema: sobe VERSAO e acrescenta um `if (anterior < N)`. Nunca alteres os passos já publicados. */
function criarEsquema(bd: IDBDatabase, tx: IDBTransaction, anterior: number): void {
  if (anterior < 1) {
    bd.createObjectStore('clientes', { keyPath: 'id' });
    bd.createObjectStore('geral');
    tx.objectStore('geral').put(DEFINICOES_INICIAIS, 'definicoes');
    tx.objectStore('geral').put(COPIA_INICIAL, 'copia');
  }
}

function abrir(): Promise<IDBDatabase> {
  return new Promise((resolver, rejeitar) => {
    if (!globalThis.indexedDB) throw new ErroApp('sem_armazenamento', 'Este navegador não deixa guardar dados. Sai do modo privado e abre no Safari ou no Chrome.');
    const pedido = indexedDB.open(NOME, VERSAO);
    pedido.onupgradeneeded = (ev) => criarEsquema(pedido.result, pedido.transaction as IDBTransaction, ev.oldVersion);
    pedido.onblocked = () => rejeitar(new ErroApp('bloqueado', 'A app está aberta noutra janela com uma versão antiga. Fecha as outras janelas e abre de novo.'));
    pedido.onerror = () => rejeitar(traduzir(pedido.error));
    pedido.onsuccess = () => {
      const bd = pedido.result;
      ligacao = bd;
      bd.onversionchange = () => largar(bd); // outra janela com uma versão mais nova precisa de mudar o esquema
      bd.onclose = () => largar(bd);
      resolver(bd);
    };
  });
}

/** O iPhone corta às vezes a ligação quando a app fica em segundo plano. Nada foi lido nem gravado: é seguro abrir outra. */
async function novaTransacao(modo: IDBTransactionMode): Promise<IDBTransaction> {
  // strict: a transação só termina depois de os dados estarem mesmo no disco.
  const comecar = (bd: IDBDatabase) => bd.transaction(['clientes', 'geral'], modo, { durability: 'strict' });
  try {
    return comecar(ligacao ?? await abrir());
  } catch (e) {
    if (e instanceof ErroApp) throw e;
    if (ligacao) largar(ligacao);
    return comecar(await abrir());
  }
}

/** O que está guardado, tal como está, sem verificar. */
interface Bruto { clientes: unknown[]; definicoes: unknown; copia: unknown }

/** Sem `mudar`, só lê. `mudar` corre dentro da transação, por isso não pode esperar por nada (nem ser async). */
async function transacao(modo: IDBTransactionMode, mudar?: (b: Bruto, tx: IDBTransaction) => void): Promise<Bruto> {
  const tx = await novaTransacao(modo);
  return new Promise((resolver, rejeitar) => {
    let falha: unknown = null;
    let bruto: Bruto;
    tx.oncomplete = () => resolver(bruto);
    tx.onabort = () => {
      const erro = traduzir(falha ?? tx.error);
      // Uma falha que não é nossa nem falta de espaço pode ser a ligação morta: a próxima tentativa abre outra.
      if (erro.codigo === 'falhou') largar(tx.db);
      rejeitar(erro);
    };
    const clientes = tx.objectStore('clientes').getAll();
    const definicoes = tx.objectStore('geral').get('definicoes');
    const copia = tx.objectStore('geral').get('copia');
    // Os pedidos respondem por ordem: quando o último chega, já estão os três.
    copia.onsuccess = () => {
      bruto = { clientes: clientes.result, definicoes: definicoes.result, copia: copia.result };
      try {
        mudar?.(bruto, tx);
      } catch (e) {
        falha = e;
        tx.abort();
      }
    };
  });
}

/** Ler outra vez não faz mal nenhum. Gravar outra vez podia repetir um corte: isso nunca se tenta sozinho. */
async function lerBruto(): Promise<Bruto> {
  try {
    return await transacao('readonly');
  } catch (e) {
    if (!(e instanceof ErroApp) || e.codigo !== 'falhou') throw e;
  }
  try {
    return await transacao('readonly');
  } catch (e) {
    if (e instanceof ErroApp && e.codigo !== 'falhou') throw e;
    throw new ErroApp('sem_ligacao', 'O telemóvel não está a deixar ler os dados. Reabre a app. Se continuar, reinicia o telemóvel.');
  }
}

function verificar({ clientes, definicoes, copia }: Bruto): Registo {
  const c = copia as Partial<EstadoCopia> | undefined;
  const copiaBoa = c && Number.isSafeInteger(c.alteracoes) && Number.isSafeInteger(c.guardadas);
  try {
    return { ...separarDados({ clientes, definicoes }), copia: copiaBoa ? c as EstadoCopia : COPIA_INICIAL };
  } catch (e) {
    if (e instanceof ErroApp) throw new ErroApp('dados_estragados', e.message);
    throw e;
  }
}

export async function ler(): Promise<Registo> {
  return verificar(await lerBruto());
}

/** Tudo o que está guardado, bom e estragado, num ficheiro que se pode reparar. */
export async function lerPorReparar(agora: Date): Promise<string> {
  return criarCopiaPorReparar(await lerBruto(), agora);
}

/** Corre uma ação sobre os dados mais recentes e grava o que mudou. Só termina com tudo guardado. */
export async function alterar<R extends { dados: Dados }>(acao: (dados: Dados) => R, agora: Date): Promise<{ registo: Registo; antes: Dados; resultado: R }> {
  let saida: { registo: Registo; antes: Dados; resultado: R } | undefined;
  await transacao('readwrite', (bruto, tx) => {
    const antes = verificar(bruto);
    const resultado = acao(antes.dados);
    const { dados } = resultado;
    validarDados(dados); // segunda rede: uma ação com defeito não consegue gravar dados que depois não se restauram
    validarTelemoveisNovos(antes.dados.clientes, dados.clientes, antes.comProblema);
    const copia = comAlteracao(antes.copia, agora);

    const clientes = tx.objectStore('clientes');
    // Só se toca nos clientes que mudaram: os registos com problema ficam como estão.
    const velhos = new Map(antes.dados.clientes.map((c) => [c.id, c]));
    for (const c of dados.clientes) {
      if (velhos.get(c.id) !== c) clientes.put(c satisfies Cliente);
      velhos.delete(c.id);
    }
    for (const id of velhos.keys()) clientes.delete(id);
    if (dados.definicoes !== antes.dados.definicoes) tx.objectStore('geral').put(dados.definicoes, 'definicoes');
    tx.objectStore('geral').put(copia, 'copia');
    saida = { registo: { ...antes, dados, copia }, antes: antes.dados, resultado };
  });
  return saida as NonNullable<typeof saida>;
}

export async function marcarCopia(alteracoes: number, criada: string): Promise<void> {
  await transacao('readwrite', (bruto, tx) => {
    tx.objectStore('geral').put(comCopiaFeita(verificar(bruto).copia, alteracoes, criada), 'copia');
  });
}

/**
 * Substitui tudo por uma cópia já validada. `alteracoesVistas` é o contador que estava no ecrã quando ele confirmou
 * (null se os dados estavam estragados): se entretanto mudou, o resumo que leu já não era verdade.
 */
export async function restaurar(dados: Dados, criada: string, alteracoesVistas: number | null): Promise<void> {
  await transacao('readwrite', (bruto, tx) => {
    const atual = (bruto.copia as Partial<EstadoCopia> | undefined)?.alteracoes ?? 0;
    if (alteracoesVistas !== null && atual !== alteracoesVistas) {
      throw new ErroApp('mudou_entretanto', 'Os dados mudaram entretanto noutra janela. Nada foi substituído. Tenta outra vez.');
    }
    const clientes = tx.objectStore('clientes');
    clientes.clear();
    for (const c of dados.clientes) clientes.put(c);
    const n = atual + 1;
    // Uma cópia feita com o relógio adiantado não pode calar os lembretes até lá.
    const agora = new Date().toISOString();
    const copia: EstadoCopia = { alteracoes: n, guardadas: n, ultima: criada < agora ? criada : agora, porGuardarDesde: null };
    tx.objectStore('geral').put(dados.definicoes, 'definicoes');
    tx.objectStore('geral').put(copia, 'copia');
  });
}

function traduzir(e: unknown): ErroApp {
  if (e instanceof ErroApp) return e;
  console.error(e);
  const nome = (e as { name?: string } | null)?.name;
  if (nome === 'QuotaExceededError') return new ErroApp('cheio', 'O telemóvel está sem espaço. Nada foi guardado. Liberta espaço e tenta outra vez.');
  if (nome === 'VersionError') return new ErroApp('versao_antiga', 'Os dados são de uma versão mais recente da app. Liga-te à internet, fecha a app e abre de novo.');
  if (nome === 'SecurityError' || nome === 'InvalidStateError') return new ErroApp('sem_armazenamento', 'O telemóvel não deixou a app guardar dados. Sai do modo privado, ou autoriza os dados deste site nas definições do navegador.');
  return new ErroApp('falhou', 'O telemóvel não confirmou que guardou. Vê na ficha do cliente antes de repetir.');
}
