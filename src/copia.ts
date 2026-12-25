/** Cópia de segurança (ficheiro JSON), lembrete de cópia e folha de cálculo. Funções puras. */
import { ErroApp, PRIMEIRO_DIA, cortesPorOrdem } from './regras.ts';
import type { Dados, Momento } from './regras.ts';
import { validarDados, validarSemFuturo } from './validar.ts';

/** Contadores que só crescem: o que falta guardar é `alteracoes - guardadas`. */
export interface EstadoCopia {
  alteracoes: number;
  guardadas: number;
  /** Quando foi feita a última cópia, e desde quando há alterações por guardar (momentos em ISO). */
  ultima: string | null;
  porGuardarDesde: string | null;
}

export const COPIA_INICIAL: EstadoCopia = { alteracoes: 0, guardadas: 0, ultima: null, porGuardarDesde: null };
export const TAMANHO_MAXIMO = 50 * 1024 * 1024;
const APP = 'planos777';
const VERSAO_FORMATO = 1;
const DIA_MS = 86_400_000;

/** O que está no telemóvel tal como está, com os registos estragados: para reparar à mão (por isso com uma linha por campo) e depois restaurar. */
export function criarCopiaPorReparar(bruto: { definicoes: unknown; clientes: unknown[] }, agora: Date): string {
  return JSON.stringify({ app: APP, versao: VERSAO_FORMATO, criada: agora.toISOString(), definicoes: bruto.definicoes, clientes: bruto.clientes }, null, 1);
}

export function criarCopia(dados: Dados, agora: Date): string {
  return JSON.stringify({ app: APP, versao: VERSAO_FORMATO, criada: agora.toISOString(), ...dados });
}

const eMomentoIso = (s: string) => /^\d{4}-/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString() === s;

export interface CopiaLida { criada: string; dados: Dados }

/** Lê e verifica o ficheiro todo. Ou devolve dados que cumprem todas as regras, ou lança um ErroApp. */
export function lerCopia(texto: string, agora: Momento): CopiaLida {
  if (texto.length > TAMANHO_MAXIMO) throw new ErroApp('ficheiro_grande', 'O ficheiro é grande demais para ser uma cópia desta app.');
  let x: Record<string, unknown> | null;
  try {
    x = JSON.parse(texto.replace(/^\uFEFF/, ''));
  } catch {
    throw new ErroApp('ficheiro_invalido', 'Este ficheiro não é uma cópia desta app, ou está incompleto.');
  }
  if (typeof x !== 'object' || x === null || x.app !== APP) throw new ErroApp('ficheiro_invalido', 'Este ficheiro não é uma cópia desta app.');
  if (typeof x.versao === 'number' && x.versao > VERSAO_FORMATO) {
    throw new ErroApp('versao_nova', 'Esta cópia foi feita por uma versão mais recente da app. Atualiza a app e tenta outra vez.');
  }
  if (x.versao !== VERSAO_FORMATO) throw new ErroApp('ficheiro_invalido', 'A versão desta cópia é desconhecida.');
  if (typeof x.criada !== 'string' || !eMomentoIso(x.criada) || x.criada < PRIMEIRO_DIA) {
    throw new ErroApp('ficheiro_invalido', 'A cópia não diz bem quando foi feita.');
  }
  const dados = validarDados(x);
  validarSemFuturo(dados, agora);
  return { criada: x.criada, dados };
}

export function contar(dados: Dados): { clientes: number; planos: number; cortes: number; ultimoCorte: string | null } {
  const planos = dados.clientes.flatMap((c) => c.planos);
  const dias = planos.flatMap((p) => p.cortes.map((c) => c.dia ?? ''));
  return {
    clientes: dados.clientes.length,
    planos: planos.length,
    cortes: dias.length,
    ultimoCorte: dias.reduce((maior, d) => (d > maior ? d : maior), '') || null,
  };
}

export const porGuardar = (e: EstadoCopia) => Math.max(0, e.alteracoes - e.guardadas);

export function comAlteracao(e: EstadoCopia, agora: Date): EstadoCopia {
  return { ...e, alteracoes: e.alteracoes + 1, porGuardarDesde: e.porGuardarDesde ?? agora.toISOString() };
}

/** `alteracoes` e `criada` são os da cópia: o que mudou enquanto ele escolhia onde guardar continua por guardar. */
export function comCopiaFeita(e: EstadoCopia, alteracoes: number, criada: string): EstadoCopia {
  const guardadas = Math.max(e.guardadas, alteracoes);
  return { ...e, guardadas, ultima: criada, porGuardarDesde: e.alteracoes > guardadas ? criada : null };
}

export function deveLembrar(e: EstadoCopia, agora: Date): boolean {
  const n = porGuardar(e);
  return n > 20 || (n > 0 && e.porGuardarDesde !== null && agora.getTime() - Date.parse(e.porGuardarDesde) > 7 * DIA_MS);
}

/**
 * Um valor começado por = + - @ (também na versão larga) seria lido como fórmula pela folha de cálculo.
 * Leva um apóstrofo à frente. Todos os valores vão entre aspas, por causa de ; e de aspas nos nomes.
 */
export function celula(valor: string | number): string {
  const limpo = String(valor).replace(/[\t\r\n]/g, ' ').trim();
  const seguro = /^(['＇]|\s*[=+\-@＝＋－＠−])/.test(limpo) ? `'${limpo}` : limpo;
  return `"${seguro.replaceAll('"', '""')}"`;
}

/** CSV com ; e vírgula decimal, como o Excel em português espera. Uma linha por plano. */
export function criarFolha(dados: Dados): string {
  const linhas = dados.clientes.flatMap((c) => c.planos.map((p) => [
    c.nome, telemovelLegivel(c.telemovel), p.tipoNome, p.pago, (p.valorCentimos / 100).toFixed(2).replace('.', ','), p.total, p.cortes.length,
    cortesPorOrdem(p).map((x) => (x.dia ? `${x.dia} ${x.hora ?? 'sem hora'}` : 'sem data')).join(', '),
  ]));
  const cabecalho = ['Cliente', 'Telemóvel', 'Plano', 'Pago em', 'Valor', 'Cortes do plano', 'Usados', 'Cortes feitos'];
  // O BOM no início faz o Excel ler os acentos.
  return '\uFEFF' + [cabecalho, ...linhas].map((l) => l.map(celula).join(';')).join('\r\n') + '\r\n';
}

/** 351912345678 -> "912 345 678"; outros indicativos ficam com + à frente. */
export function telemovelLegivel(telemovel: string | null): string {
  if (!telemovel) return '';
  const portugues = /^351(\d{3})(\d{3})(\d{3})$/.exec(telemovel);
  return portugues ? portugues.slice(1).join(' ') : `+${telemovel}`;
}
