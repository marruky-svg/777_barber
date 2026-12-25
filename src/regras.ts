/**
 * Regras do negócio: funções puras, sem ecrã, sem base de dados e sem relógio (o momento atual vem sempre
 * como argumento). As mesmas verificações servem o uso normal e a leitura de uma cópia (validar.ts).
 *
 * Datas são texto AAAA-MM-DD e horas são texto HH:MM, no fuso do telemóvel. Comparam-se com < e > e não
 * mudam de dia por causa de fusos horários.
 */

export type Prazo = 'nenhum' | 'perde' | 'acumula';
export interface TipoPlano { id: string; nome: string; precoCentimos: number; cortes: number; arquivado: boolean }
/** `inicial`: criado juntamente com o plano. `dia` e `hora` só são null em cortes de quem já ia a meio. */
export interface Corte { id: string; dia: string | null; hora: string | null; inicial: boolean }
/** Nome do tipo, valor e cortes ficam copiados: mudar o tipo depois não muda planos já vendidos. */
export interface Plano {
  id: string; tipoId: string; tipoNome: string; pago: string; valorCentimos: number;
  /** Todos os cortes a que tem direito, já com os `extra` que vieram do plano anterior. */
  total: number; extra: number; cortes: Corte[];
}
export interface Cliente { id: string; nome: string; telemovel: string | null; planos: Plano[] }
export interface Definicoes { prazo: Prazo; tipos: TipoPlano[] }
export interface Dados { definicoes: Definicoes; clientes: Cliente[] }
export interface Momento { dia: string; hora: string }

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

/** Erro com uma mensagem pronta a mostrar ao barbeiro. Os outros erros são defeitos do programa. */
export class ErroApp extends Error {
  readonly codigo: string;
  constructor(codigo: string, mensagem: string) {
    super(mensagem);
    this.codigo = codigo;
  }
}

export const PRIMEIRO_DIA = '2000-01-01';
export const MAX_CORTES = 20;
export const MAX_CLIENTES = 3000;
export const MAX_PLANOS = 300;
const MAX_TIPOS = 100;
const MAX_CENTIMOS = 999_999;

// Datas e horas

const dois = (n: number) => String(n).padStart(2, '0');

/** Dia e hora no fuso do telemóvel. */
export function momento(d: Date): Momento {
  return {
    dia: `${String(d.getFullYear()).padStart(4, '0')}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`,
    hora: `${dois(d.getHours())}:${dois(d.getMinutes())}`,
  };
}

export function somarDias(dia: string, n: number): string {
  const [a, m, d] = partes(dia);
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
}

/** O mesmo dia do mês seguinte; se não existir, o último dia desse mês (31 jan -> 28 ou 29 fev). */
export function maisUmMes(dia: string): string {
  const [ano, mes, d] = partes(dia);
  // Em Date.UTC os meses começam em 0, por isso "mes" já é o mês seguinte. O dia 0 é o último do mês anterior.
  const ultimo = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  return new Date(Date.UTC(ano, mes, Math.min(d, ultimo))).toISOString().slice(0, 10);
}

export function partes(dia: string): [number, number, number] {
  return dia.split('-').map(Number) as [number, number, number];
}

export function diaPt(dia: string): string {
  return dia.split('-').reverse().join('/');
}

export function validarDia(dia: string): void {
  // somarDias(x, 0) devolve outra data se o dia não existir no calendário (30 de fevereiro).
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || !/-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(dia) || somarDias(dia, 0) !== dia) {
    throw new ErroApp('data_invalida', 'Escolhe uma data válida.');
  }
  if (dia < PRIMEIRO_DIA) throw new ErroApp('data_invalida', 'A data é demasiado antiga.');
}

export function validarHora(hora: string): void {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) throw new ErroApp('hora_invalida', 'Escolhe a hora do corte.');
}

// Campos

/** Nome sem espaços a mais nem caracteres invisíveis. Tem de ter pelo menos uma letra ou algarismo. */
export function normalizarNome(nome: string, maximo = 80): string {
  // Um nome copiado dos contactos traz às vezes marcas invisíveis (\p{Cf}): dois nomes iguais à vista seriam diferentes.
  const limpo = nome.replace(/[\p{Cf}\p{Cs}]/gu, '').replace(/\p{Cc}/gu, ' ').normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!/[\p{L}\p{N}]/u.test(limpo)) throw new ErroApp('nome_vazio', 'Escreve o nome.');
  if ([...limpo].length > maximo) throw new ErroApp('nome_longo', 'O nome é demasiado comprido.');
  return limpo;
}

/** Só algarismos, com indicativo. 9 algarismos sem + nem 00 são um número português. Vazio passa a null. */
export function normalizarTelemovel(telemovel: string | null): string | null {
  const texto = (telemovel ?? '').replace(/\p{Cf}/gu, '').replace(/[\s().-]/g, '');
  if (!texto) return null;
  const algarismos = texto.replace(/^(\+|00)/, '');
  const numero = algarismos === texto && texto.length === 9 ? `351${texto}` : algarismos;
  if (!/^[1-9][0-9]{9,14}$/.test(numero)) {
    throw new ErroApp('telemovel_invalido', 'O telemóvel deve ter 9 algarismos, ou indicativo e número.');
  }
  return numero;
}

export function validarCentimos(centimos: number): void {
  if (!Number.isInteger(centimos) || centimos < 0 || centimos > MAX_CENTIMOS) {
    throw new ErroApp('valor_invalido', 'Escreve o valor em euros, até 9999,99.');
  }
}

/** "50", "50,5", "50.50" ou "50 €" para cêntimos, sem passar por números com vírgula. */
export function lerEuros(texto: string): number {
  const partesValor = /^(\d{1,4})(?:[.,](\d{1,2}))?$/.exec(texto.replace(/[\s€]/g, ''));
  if (!partesValor) throw new ErroApp('valor_invalido', 'Escreve o valor em euros, até 9999,99.');
  return Number(partesValor[1]) * 100 + Number((partesValor[2] ?? '').padEnd(2, '0'));
}

export function validarNumeroCortes(n: number): void {
  if (!Number.isInteger(n) || n < 1 || n > MAX_CORTES) {
    throw new ErroApp('cortes_invalidos', `O plano tem de ter entre 1 e ${MAX_CORTES} cortes.`);
  }
}

export function validarUsados(usados: number, total: number): void {
  if (!Number.isInteger(usados) || usados < 0 || usados > total) {
    throw new ErroApp('cortes_a_mais', `O plano tem ${total} cortes, não podem estar mais usados.`);
  }
}

export function validarNumeroClientes(n: number): void {
  if (n > MAX_CLIENTES) throw new ErroApp('clientes_a_mais', `A app aguenta até ${MAX_CLIENTES} clientes. Apaga os que já não vêm.`);
}

export function validarNumeroPlanos(n: number): void {
  if (n > MAX_PLANOS) throw new ErroApp('planos_a_mais', `Um cliente pode ter até ${MAX_PLANOS} planos.`);
}

export function validarTelemovelUnico(clientes: Cliente[], telemovel: string | null, menosId?: string): void {
  const igual = telemovel && clientes.find((c) => c.telemovel === telemovel && c.id !== menosId);
  if (igual) throw new ErroApp('telemovel_repetido', `Esse número já é de ${igual.nome}.`);
}

export function validarTipos(tipos: TipoPlano[]): void {
  if (tipos.length > MAX_TIPOS) throw new ErroApp('tipos_a_mais', `Pode haver até ${MAX_TIPOS} tipos de plano. Edita um dos que já tens.`);
  const ativos = tipos.filter((t) => !t.arquivado);
  if (!ativos.length) throw new ErroApp('sem_tipos', 'Tem de haver pelo menos um tipo de plano ativo.');
  if (new Set(ativos.map((t) => t.nome.toLowerCase())).size < ativos.length) {
    throw new ErroApp('tipo_repetido', 'Já há um tipo de plano ativo com esse nome.');
  }
}

// Planos e cortes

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

/**
 * Os cortes do plano pela ordem em que foram feitos (um corte esquecido entra no seu lugar).
 * Os cortes sem hora do dia do pagamento, e os sem data, são anteriores aos registados na app.
 */
export function cortesPorOrdem(plano: Plano): Corte[] {
  const chave = (c: Corte) => `${c.dia ?? plano.pago} ${c.dia === null ? '1' : c.hora === null ? '0' : `2${c.hora}`}`;
  return [...plano.cortes].sort((a, b) => (chave(a) < chave(b) ? -1 : chave(a) > chave(b) ? 1 : 0));
}

/** O corte com a data mais recente, seja de que plano for. */
export function ultimoCorte(planos: Plano[]): Corte | undefined {
  const chave = (c: Corte) => `${c.dia} ${c.hora ?? ''}`;
  return planos.flatMap((p) => p.cortes).filter((c) => c.dia !== null)
    .reduce<Corte | undefined>((maior, c) => (!maior || chave(c) >= chave(maior) ? c : maior), undefined);
}

export function validarPagamentoNoFuturo(pago: string, hoje: string): void {
  if (pago > hoje) throw new ErroApp('data_no_futuro', 'A data do pagamento não pode ser no futuro.');
}

export function validarOrdemPagamentos(pago: string, anterior: string): void {
  if (pago < anterior) throw new ErroApp('data_antes_do_plano', `O plano anterior foi pago a ${diaPt(anterior)}. O novo não pode ser antes.`);
}

export function validarCorteNoFuturo(dia: string, hora: string | null, agora: Momento): void {
  if (dia > agora.dia || (dia === agora.dia && hora !== null && hora > agora.hora)) {
    throw new ErroApp('data_no_futuro', 'O corte não pode ser no futuro.');
  }
}

export function validarCorteDepoisDoPagamento(dia: string, pago: string): void {
  if (dia < pago) throw new ErroApp('data_antes_do_plano', `Este plano foi pago a ${diaPt(pago)}. O corte não pode ser antes.`);
}

export function validarDentroDoPrazo(dia: string, pago: string, prazo: Prazo): void {
  const fim = prazo === 'nenhum' ? null : maisUmMes(pago);
  // Conta a data do corte e não a de hoje: um corte esquecido dentro do prazo ainda entra.
  if (fim !== null && dia > fim) throw new ErroApp('plano_expirado', `O prazo deste plano acabou a ${diaPt(fim)}.`);
}

/** Dois cortes no mesmo dia são possíveis, mas costumam ser engano: o ecrã pergunta e repete com `confirmar`. */
export function validarMesmoDia(planos: Plano[], dia: string, confirmar: boolean, menosId?: string): void {
  if (!confirmar && planos.some((p) => p.cortes.some((c) => c.dia === dia && c.id !== menosId))) {
    throw new ErroApp('corte_no_mesmo_dia', `Já há um corte registado a ${diaPt(dia)}.`);
  }
}

/** Em "perde", um pagamento com data dentro do prazo do plano anterior apagava cortes que nesse dia ainda valiam. */
export function validarPagamentoDepoisDoPrazo(anterior: Plano, prazo: Prazo, pago: string): void {
  const fim = maisUmMes(anterior.pago);
  if (prazo === 'perde' && anterior.cortes.length < anterior.total && pago <= fim) {
    throw new ErroApp('pagamento_no_prazo', `O plano anterior ainda valia até ${diaPt(fim)}. O pagamento tem de ser depois desse dia.`);
  }
}

/** Valida a renovação e devolve quantos cortes passam para o plano novo. */
export function validarRenovacao(planos: Plano[], prazo: Prazo, hoje: string, pago: string): number {
  const { podeRenovar, transitam } = saldo(planos, prazo, hoje);
  validarDia(pago);
  validarPagamentoNoFuturo(pago, hoje);
  validarOrdemPagamentos(pago, planoAtual(planos).pago);
  if (!podeRenovar) throw new ErroApp('plano_por_gastar', 'Este plano ainda tem cortes para usar. Só dá para renovar quando acabar.');
  validarPagamentoDepoisDoPrazo(planoAtual(planos), prazo, pago);
  return transitam;
}

export function podeAnularRenovacao(planos: Plano[]): boolean {
  return planos.length > 1 && !planoAtual(planos).cortes.some((c) => !c.inicial);
}

/** Quem fica com o plano fora do prazo se o prazo mudar, e quantos cortes por usar perdem com isso. */
export function efeitoDoPrazo(clientes: Cliente[], prazo: Prazo, hoje: string): { expirados: number; cortesPerdidos: number } {
  const fora = clientes.map((c) => saldo(c.planos, prazo, hoje)).filter((s) => s.expirado && s.restam > 0);
  return { expirados: fora.length, cortesPerdidos: fora.reduce((n, s) => n + s.restam - s.transitam, 0) };
}

export function resumo(clientes: Cliente[], prazo: Prazo, hoje: string): { ativos: number; porRenovar: number; recebidoCentimos: number } {
  const porRenovar = clientes.filter((c) => saldo(c.planos, prazo, hoje).tipo === 'renovar').length;
  const recebidoCentimos = clientes
    .flatMap((c) => c.planos)
    .filter((p) => p.pago.startsWith(hoje.slice(0, 7)))
    .reduce((soma, p) => soma + p.valorCentimos, 0);
  return { ativos: clientes.length - porRenovar, porRenovar, recebidoCentimos };
}
