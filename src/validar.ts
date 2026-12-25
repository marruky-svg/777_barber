/**
 * Verifica dados de origem desconhecida: um ficheiro de cópia, ou o que está guardado no telemóvel.
 * Só trata da forma (tipos, ids, ligações entre planos); os limites e as regras são os de regras.ts.
 */
import * as r from './regras.ts';
import type { Cliente, Corte, Dados, Momento, Plano, Prazo, TipoPlano } from './regras.ts';
import { ErroApp } from './regras.ts';

type Objeto = Record<string, unknown>;

const estragado = (mensagem: string) => new ErroApp('dados_invalidos', mensagem);

function objeto(x: unknown): Objeto {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) throw estragado('Falta informação.');
  return x as Objeto;
}

function lista(x: unknown): unknown[] {
  if (!Array.isArray(x)) throw estragado('Falta uma lista.');
  return x;
}

function campo<T extends string | number | boolean>(o: Objeto, nome: string, exemplo: T): T extends string ? string : T extends number ? number : boolean {
  const valor = Object.hasOwn(o, nome) ? o[nome] : undefined;
  if (typeof valor !== typeof exemplo) throw estragado(`Falta ou está errado o campo "${nome}".`);
  return valor as never;
}

const texto = (o: Objeto, nome: string) => campo(o, nome, '');
const numero = (o: Objeto, nome: string) => campo(o, nome, 0);
const textoOuNada = (o: Objeto, nome: string) => (o[nome] === null ? null : texto(o, nome));

/** Diz em que parte dos dados está o problema. */
function em<T>(onde: string, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ErroApp) throw estragado(`${onde}: ${e.message}`);
    throw e;
  }
}

/** Um registo guardado que não passa na verificação. `bruto` é o que lá está, sem mexer. */
export interface ComProblema { nome: string; motivo: string; bruto: unknown }

/**
 * Verifica as definições e depois cada cliente por si: um registo estragado não impede de usar os outros.
 * Devolve uma cópia limpa dos bons, só com os campos conhecidos. Lança um ErroApp se o problema for nas definições.
 */
export function separarDados(x: unknown): { dados: Dados; comProblema: ComProblema[] } {
  const o = objeto(x);
  const def = objeto(o.definicoes);
  const usados = new Set<string>();
  /** Lê com ids próprios e só os junta aos usados se correr bem: um registo mau não estraga os seguintes. */
  const comIds = <T>(fn: (id: (de: Objeto) => string) => T): T => {
    const meus = new Set<string>();
    const lido = fn((de) => {
      const valor = texto(de, 'id');
      if (!/^[A-Za-z0-9-]{1,64}$/.test(valor)) throw estragado('Identificador inválido.');
      if (usados.has(valor) || meus.has(valor)) throw estragado('Identificador repetido.');
      meus.add(valor);
      return valor;
    });
    for (const i of meus) usados.add(i);
    return lido;
  };

  const prazo = texto(def, 'prazo') as Prazo;
  if (!['nenhum', 'perde', 'acumula'].includes(prazo)) throw estragado('O prazo dos planos é desconhecido.');
  const tipos = comIds((id) => lista(def.tipos).map((t, i) => em(`Tipo de plano n.º ${i + 1}`, () => lerTipo(objeto(t), id))));
  em('Tipos de plano', () => r.validarTipos(tipos));
  const tiposId = new Set(tipos.map((t) => t.id));

  const clientes: Cliente[] = [];
  const comProblema: ComProblema[] = [];
  const numeros = new Map<string, string>();
  for (const [i, bruto] of lista(o.clientes).entries()) {
    const nome = nomeDe(bruto, i);
    try {
      const cliente = comIds((id) => {
        const c = lerCliente(objeto(bruto), id, tiposId);
        const outro = c.telemovel && numeros.get(c.telemovel);
        if (outro) throw estragado(`Tem o mesmo telemóvel que ${outro}.`);
        return c;
      });
      if (cliente.telemovel) numeros.set(cliente.telemovel, cliente.nome);
      clientes.push(cliente);
    } catch (e) {
      if (!(e instanceof ErroApp)) throw e;
      comProblema.push({ nome, motivo: e.message, bruto });
    }
  }
  return { dados: { definicoes: { prazo, tipos }, clientes }, comProblema };
}

/** Um número novo não pode ser o de um cliente com problema: quando esse fosse reparado, ficavam dois iguais. */
export function validarTelemoveisNovos(antes: Cliente[], depois: Cliente[], comProblema: ComProblema[]): void {
  if (!comProblema.length) return;
  const velhos = new Map(antes.map((c) => [c.id, c.telemovel]));
  for (const { nome, bruto } of comProblema) {
    const numero = numeroDe(bruto);
    if (numero && depois.some((c) => c.telemovel === numero && velhos.get(c.id) !== numero)) {
      throw new ErroApp('telemovel_repetido', `Esse número já é de ${nome}, que está com problema.`);
    }
  }
}

function numeroDe(bruto: unknown): string | null {
  const telemovel = (bruto as { telemovel?: unknown } | null)?.telemovel;
  if (typeof telemovel !== 'string' && typeof telemovel !== 'number') return null;
  try {
    return r.normalizarTelemovel(String(telemovel));
  } catch {
    return null;
  }
}

/** Tudo ou nada: para ficheiros de cópia e para o que se vai gravar. Diz quais são os registos com problema. */
export function validarDados(x: unknown): Dados {
  const { dados, comProblema } = separarDados(x);
  if (comProblema.length) {
    const alguns = comProblema.slice(0, 3).map((p) => `${p.nome}: ${p.motivo}`).join(' ');
    throw estragado(comProblema.length > 3 ? `${alguns} E mais ${comProblema.length - 3}.` : alguns);
  }
  r.validarNumeroClientes(dados.clientes.length);
  return dados;
}

/**
 * Numa cópia, nada pode ter data no futuro. Há um dia de folga porque as horas são as do fuso do telemóvel:
 * quem voa para oeste e restaura no mesmo dia tem cortes "daqui a umas horas".
 */
export function validarSemFuturo(dados: Dados, agora: Momento): void {
  const limite = r.somarDias(agora.dia, 1);
  for (const c of dados.clientes) {
    em(`Cliente ${c.nome}`, () => {
      for (const p of c.planos) {
        r.validarPagamentoNoFuturo(p.pago, limite);
        for (const corte of p.cortes) {
          if (corte.dia !== null) r.validarCorteNoFuturo(corte.dia, null, { dia: limite, hora: agora.hora });
        }
      }
    });
  }
}

function nomeDe(c: unknown, i: number): string {
  const nome = (c as { nome?: unknown } | null)?.nome;
  return typeof nome === 'string' && nome.length <= 80 ? `Cliente ${nome}` : `Cliente n.º ${i + 1}`;
}

function nomeLimpo(o: Objeto, campoNome: string, maximo?: number): string {
  const nome = texto(o, campoNome);
  if (r.normalizarNome(nome, maximo) !== nome) throw estragado('O nome tem caracteres a mais.');
  return nome;
}

function lerTipo(o: Objeto, id: (o: Objeto) => string): TipoPlano {
  const tipo = {
    id: id(o), nome: nomeLimpo(o, 'nome', 40), precoCentimos: numero(o, 'precoCentimos'), cortes: numero(o, 'cortes'),
    arquivado: campo(o, 'arquivado', true),
  };
  r.validarCentimos(tipo.precoCentimos);
  r.validarNumeroCortes(tipo.cortes);
  return tipo;
}

function lerCliente(o: Objeto, id: (o: Objeto) => string, tiposId: Set<string>): Cliente {
  const cliente: Cliente = { id: id(o), nome: nomeLimpo(o, 'nome'), telemovel: textoOuNada(o, 'telemovel'), planos: [] };
  // "+351..." passaria a "351...": numa cópia o número já tem de estar normalizado, senão falhava a procura de repetidos.
  if (cliente.telemovel !== null && r.normalizarTelemovel(`+${cliente.telemovel}`) !== cliente.telemovel) {
    throw estragado('O telemóvel está mal escrito.');
  }
  for (const [i, p] of lista(o.planos).entries()) {
    cliente.planos.push(em(`plano n.º ${i + 1}`, () => lerPlano(objeto(p), id, tiposId, cliente.planos.at(-1))));
  }
  if (!cliente.planos.length) throw estragado('Não tem nenhum plano.');
  r.validarNumeroPlanos(cliente.planos.length);
  return cliente;
}

function lerPlano(o: Objeto, id: (o: Objeto) => string, tiposId: Set<string>, anterior: Plano | undefined): Plano {
  const plano: Plano = {
    id: id(o), tipoId: texto(o, 'tipoId'), tipoNome: nomeLimpo(o, 'tipoNome', 40), pago: texto(o, 'pago'),
    valorCentimos: numero(o, 'valorCentimos'), total: numero(o, 'total'), extra: numero(o, 'extra'), cortes: [],
  };
  if (!tiposId.has(plano.tipoId)) throw estragado('O tipo de plano não existe.');
  r.validarDia(plano.pago);
  if (anterior) r.validarOrdemPagamentos(plano.pago, anterior.pago);
  r.validarCentimos(plano.valorCentimos);
  r.validarNumeroCortes(plano.total - plano.extra);
  // O que vem do plano anterior é tudo o que sobrou, ou nada se na altura o prazo era "perde".
  const sobrou = anterior ? anterior.total - anterior.cortes.length : 0;
  if (plano.extra !== 0 && plano.extra !== sobrou) throw estragado('Os cortes que passaram do plano anterior não batem certo.');

  plano.cortes = lista(o.cortes).map((c, i) => em(`corte n.º ${i + 1}`, () => lerCorte(objeto(c), id, plano.pago, !anterior)));
  r.validarUsados(plano.cortes.length, plano.total);
  if (anterior && plano.cortes.filter((c) => c.inicial).length > 1) throw estragado('Uma renovação só pode criar um corte.');
  return plano;
}

function lerCorte(o: Objeto, id: (o: Objeto) => string, pago: string, primeiroPlano: boolean): Corte {
  const corte = { id: id(o), dia: textoOuNada(o, 'dia'), hora: textoOuNada(o, 'hora'), inicial: campo(o, 'inicial', true) };
  const jaIaAMeio = corte.inicial && primeiroPlano;
  if (corte.dia !== null) {
    r.validarDia(corte.dia);
    r.validarCorteDepoisDoPagamento(corte.dia, pago);
  } else if (!jaIaAMeio || corte.hora !== null) throw estragado('Falta a data.');
  if (corte.hora !== null) r.validarHora(corte.hora);
  else if (!jaIaAMeio) throw estragado('Falta a hora.');
  return corte;
}
