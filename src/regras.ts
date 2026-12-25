/**
 * Regras do negócio: funções puras, sem base de dados, sem relógio e sem HTTP.
 * As datas são sempre texto AAAA-MM-DD, que se compara com < e > sem surpresas de fuso horário.
 */
import { ErroApp } from './erros.ts';

export type Prazo = 'nenhum' | 'perde' | 'acumula';
export interface Definicoes { precoCentimos: number; cortes: number; prazo: Prazo }
export interface Corte { id: string; dia: string | null; inicial: boolean }
export interface Plano { id: string; pago: string; precoCentimos: number; total: number; extra: number; cortes: Corte[] }
export interface Cliente { id: string; nome: string; telemovel: string | null; planos: Plano[] }
export interface Saldo {
  usados: number;
  restam: number;
  /** Último dia em que o plano aceita cortes, ou null se não há prazo. */
  fim: string | null;
  expirado: boolean;
  tipo: 'ativo' | 'ultimo' | 'renovar';
  podeRenovar: boolean;
  /** Cortes que passam para o plano novo se renovar agora. */
  transitam: number;
}

const PRIMEIRO_DIA = '2000-01-01';
const formatoLisboa = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' });

export function hojeEmLisboa(agora: Date): string {
  const partes = Object.fromEntries(formatoLisboa.formatToParts(agora).map((p) => [p.type, p.value]));
  return `${partes.year}-${partes.month}-${partes.day}`;
}

/** O mesmo dia do mês seguinte; se não existir, o último dia desse mês (31 jan -> 28 ou 29 fev). */
export function maisUmMes(dia: string): string {
  const [ano, mes, d] = dia.split('-').map(Number) as [number, number, number];
  // Em Date.UTC os meses começam em 0, por isso "mes" já é o mês seguinte. O dia 0 é o último do mês anterior.
  const ultimo = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  return new Date(Date.UTC(ano, mes, Math.min(d, ultimo))).toISOString().slice(0, 10);
}

export function planoAtual(planos: Plano[]): Plano {
  const plano = planos.at(-1);
  if (!plano) throw new Error('Cliente sem planos: não devia ser possível.');
  return plano;
}

export function saldo(planos: Plano[], prazo: Prazo, hoje: string): Saldo {
  const plano = planoAtual(planos);
  const usados = plano.cortes.length;
  const restam = Math.max(0, plano.total - usados);
  const fim = prazo === 'nenhum' ? null : maisUmMes(plano.pago);
  const expirado = fim !== null && hoje > fim;
  const tipo = restam === 0 || expirado ? 'renovar' : restam === 1 ? 'ultimo' : 'ativo';
  return {
    usados, restam, fim, expirado, tipo,
    podeRenovar: prazo !== 'perde' || tipo === 'renovar',
    transitam: prazo === 'perde' ? 0 : restam,
  };
}

function validarPagamento(pago: string, minimo: string, hoje: string): void {
  if (pago > hoje) throw new ErroApp('data_no_futuro', 'A data do pagamento não pode ser no futuro.', 400);
  if (pago < minimo) {
    throw minimo === PRIMEIRO_DIA
      ? new ErroApp('data_invalida', 'A data do pagamento é demasiado antiga.', 400)
      : new ErroApp('data_antes_do_plano', 'A data é anterior ao plano atual.', 400);
  }
}

function validarMesmoDia(planos: Plano[], dia: string, confirmar: boolean): void {
  if (!confirmar && planos.some((p) => p.cortes.some((c) => c.dia === dia))) {
    throw new ErroApp('corte_no_mesmo_dia', 'Este cliente já tem um corte registado nesse dia.');
  }
}

/** Primeiro plano de um cliente, que pode já ir a meio. */
export function primeiroPlano(def: Definicoes, hoje: string, pago: string, usados: number): { total: number; extra: number } {
  validarPagamento(pago, PRIMEIRO_DIA, hoje);
  if (usados > def.cortes) throw new ErroApp('cortes_a_mais', `O plano tem ${def.cortes} cortes, não podem estar mais usados.`, 400);
  return { total: def.cortes, extra: 0 };
}

export function validarCorte(planos: Plano[], prazo: Prazo, hoje: string, dia: string, confirmar: boolean): void {
  const plano = planoAtual(planos);
  const { restam, fim } = saldo(planos, prazo, hoje);
  if (dia > hoje) throw new ErroApp('data_no_futuro', 'A data do corte não pode ser no futuro.', 400);
  if (dia < plano.pago) throw new ErroApp('data_antes_do_plano', 'A data do corte é anterior ao pagamento do plano.', 400);
  if (restam === 0) throw new ErroApp('plano_gasto', 'Este plano já não tem cortes. Renova primeiro.');
  // Conta a data do corte e não a de hoje: um corte esquecido dentro do prazo ainda entra.
  if (fim !== null && dia > fim) throw new ErroApp('plano_expirado', 'O prazo deste plano já acabou. Renova primeiro.');
  validarMesmoDia(planos, dia, confirmar);
}

export function renovacao(
  planos: Plano[], def: Definicoes, hoje: string, pago: string, corta: boolean, confirmar: boolean,
): { total: number; extra: number } {
  const { podeRenovar, transitam, restam, fim } = saldo(planos, def.prazo, hoje);
  validarPagamento(pago, planoAtual(planos).pago, hoje);
  if (!podeRenovar) throw new ErroApp('plano_por_gastar', 'Este plano ainda tem cortes para usar. Só dá para renovar quando acabar.');
  // Em "perde", um pagamento com data dentro do prazo antigo apagava cortes que nesse dia ainda valiam.
  if (def.prazo === 'perde' && restam > 0 && fim !== null && pago <= fim) {
    const [ano, mes, dia] = fim.split('-');
    throw new ErroApp('pagamento_no_prazo', `O plano atual ainda valia até ${dia}/${mes}/${ano}. O pagamento tem de ser depois desse dia.`, 400);
  }
  if (corta) validarMesmoDia(planos, pago, confirmar);
  return { total: def.cortes + transitam, extra: transitam };
}

export function validarAnularCorte(planos: Plano[], corteId: string): void {
  if (!planoAtual(planos).cortes.some((c) => c.id === corteId)) {
    throw new ErroApp('plano_antigo', 'Só dá para apagar cortes do plano atual.');
  }
}

export function validarAnularPlano(planos: Plano[], planoId: string): void {
  const plano = planoAtual(planos);
  if (plano.id !== planoId) throw new ErroApp('plano_antigo', 'Só dá para anular a última renovação.');
  if (planos.length === 1) throw new ErroApp('primeiro_plano', 'O primeiro plano não se anula. Podes apagar o cliente.');
  if (plano.cortes.some((c) => !c.inicial)) {
    throw new ErroApp('plano_com_cortes', 'Esta renovação já tem cortes registados. Apaga-os primeiro.');
  }
}

/** Nome sem espaços a mais. Tem de ter pelo menos uma letra ou algarismo. */
export function normalizarNome(nome: string): string {
  // Caracteres de controlo e de formato são invisíveis: dois nomes iguais à vista seriam diferentes.
  if (/[\p{Cc}\p{Cf}]/u.test(nome)) throw new ErroApp('nome_invalido', 'O nome tem caracteres invisíveis. Apaga-o e escreve-o à mão.', 400);
  const limpo = nome.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!/[\p{L}\p{N}]/u.test(limpo)) throw new ErroApp('nome_vazio', 'Escreve o nome do cliente.', 400);
  if ([...limpo].length > 80) throw new ErroApp('nome_longo', 'O nome é demasiado comprido.', 400);
  return limpo;
}

/** Só algarismos, com indicativo. 9 algarismos sem + nem 00 são um número português. Vazio passa a null. */
export function normalizarTelemovel(telemovel: string | null | undefined): string | null {
  // Um número copiado dos contactos traz às vezes marcas de direção do texto (\p{Cf}), que não se veem.
  const texto = (telemovel ?? '').replace(/\p{Cf}/gu, '').replace(/[\s().-]/g, '');
  if (!texto) return null;
  const algarismos = texto.replace(/^(\+|00)/, '');
  const numero = algarismos === texto && texto.length === 9 ? `351${texto}` : algarismos;
  if (!/^[1-9][0-9]{9,14}$/.test(numero)) {
    throw new ErroApp('telemovel_invalido', 'O telemóvel deve ter 9 algarismos, ou indicativo e número.', 400);
  }
  return numero;
}

export function resumo(clientes: Cliente[], prazo: Prazo, hoje: string) {
  const mes = hoje.slice(0, 7);
  const porRenovar = clientes.filter((c) => saldo(c.planos, prazo, hoje).tipo === 'renovar').length;
  const recebidoCentimos = clientes
    .flatMap((c) => c.planos)
    .filter((p) => p.pago.startsWith(mes))
    .reduce((soma, p) => soma + p.precoCentimos, 0);
  return { ativos: clientes.length - porRenovar, porRenovar, recebidoCentimos };
}
