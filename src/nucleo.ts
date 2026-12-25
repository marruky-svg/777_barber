/** O que os ecrãs partilham: os dados em memória, gravar alterações com aviso e Anular, e os botões. */
import { reporCliente } from './acoes.ts';
import type { Resultado } from './acoes.ts';
import * as bd from './dados.ts';
import { avisar, eSemLigacao, fecharAviso, mensagemDe, perguntar } from './dialogos.ts';
import { ligacaoWhatsApp } from './formato.ts';
import { ErroApp, momento } from './regras.ts';
import type { Cliente, Dados } from './regras.ts';
import { lembrarToque, semDedoPousado } from './toques.ts';

export interface Ecra {
  /** Desenha o ecrã em `zona`. Volta a ser chamado sempre que os dados mudam. */
  desenhar(zona: HTMLElement, parametro: string): void;
}

/** O que está escolhido no separador Clientes. */
export const vista: { filtro: 'todos' | 'renovar' | 'ultimo'; procura: string } = { filtro: 'todos', procura: '' };

let registo: bd.Registo | null = null;
let aoMudar = () => {};
/** Avisa as outras janelas da app para voltarem a ler. */
const canal = 'BroadcastChannel' in globalThis ? new BroadcastChannel('planos777') : null;

export const temDados = () => registo !== null;
export function estado(): bd.Registo {
  if (!registo) throw new Error('Os dados ainda não foram lidos.');
  return registo;
}
export const dados = () => estado().dados;
export const prazo = () => dados().definicoes.prazo;
export const hoje = () => momento(new Date()).dia;
export const cliente = (id: string) => dados().clientes.find((c) => c.id === id);

let diaDesenhado = '';
/** `depois` corre a seguir a desenhar, que pode esperar por um dedo pousado no ecrã. */
export function redesenhar(depois?: () => void): void {
  semDedoPousado(() => {
    diaDesenhado = hoje();
    aoMudar();
    depois?.();
  });
}

export function ligar(desenhar: () => void): void {
  aoMudar = desenhar;
  if (canal) canal.onmessage = () => { void tentar(recarregar); };
}

export async function recarregar(): Promise<void> {
  const novo = await bd.ler();
  // Voltar à app relê sempre, mas só se redesenha se alguma coisa mudou.
  const igual = registo !== null && diaDesenhado === hoje() && JSON.stringify(novo) === JSON.stringify(registo);
  registo = novo;
  if (!igual) redesenhar();
}

export async function mudouTudo(): Promise<void> {
  canal?.postMessage('mudou');
  await recarregar();
}

let ocupado = false;
export const estaAGuardar = () => ocupado;

let demorada = false;
let esperaVisivel = false;
function mostrarEspera(): void {
  esperaVisivel = true;
  if (demorada) avisar('Está a demorar a guardar. Se não acabar, reabre a app e vê na ficha do cliente antes de repetir.', { fica: true, reabrir: true });
  else avisar('A guardar… Não feches a app.', { fica: true });
}

/** Mostra "A guardar…" se demorar, e o que fazer se nunca mais acabar. */
async function comEspera<T>(gravacao: Promise<T>): Promise<T> {
  const pouco = setTimeout(mostrarEspera, 500);
  const muito = setTimeout(() => { demorada = true; mostrarEspera(); }, 8000);
  try {
    return await gravacao;
  } finally {
    clearTimeout(pouco);
    clearTimeout(muito);
    if (esperaVisivel) fecharAviso();
    demorada = esperaVisivel = false;
  }
}

/** Uma gravação de cada vez. Se já houver uma a decorrer, diz isso e devolve null. */
export async function aGuardar<T>(fn: (espera: typeof comEspera) => Promise<T>): Promise<T | null> {
  if (ocupado) {
    mostrarEspera();
    return null;
  }
  ocupado = true;
  try {
    return await fn(comEspera);
  } catch (e) {
    // Não se repete sozinho: o ecrã volta a ler e mostra o que está mesmo guardado. Se nem ler dá, é isso que se diz.
    if (registo) await comEspera(recarregar()).catch((outro) => { if (eSemLigacao(outro)) throw outro; });
    throw e;
  } finally {
    ocupado = false;
  }
}

/**
 * Corre uma ação e grava. Devolve null se ele desistiu, ou se ainda se está a gravar o toque anterior.
 * Se o cliente já tem um corte nesse dia, pergunta e repete com `confirmar`.
 */
export function gravar(acao: (d: Dados, confirmar: boolean) => Resultado): Promise<{ antes: Dados; resultado: Resultado } | null> {
  return aGuardar(async (espera) => {
    let mostrou = lembrarToque();
    const feito = await espera(bd.alterar((d) => acao(d, false), new Date())).catch(async (e: unknown) => {
      if (!(e instanceof ErroApp) || e.codigo !== 'corte_no_mesmo_dia') throw e;
      mostrou();
      if (!await perguntar('Dois cortes no mesmo dia?', `${e.message} Queres mesmo ficar com outro no mesmo dia?`, 'Sim, são dois')) return null;
      mostrou = lembrarToque();
      return espera(bd.alterar((d) => acao(d, true), new Date()));
    });
    if (!feito) return null;
    registo = feito.registo;
    canal?.postMessage('mudou');
    redesenhar(mostrou);
    return feito;
  });
}

/** Como `gravar`, e no fim avisa com o botão Anular. Devolve false se ele desistiu. */
export async function gravarComAnular(
  acao: (d: Dados, confirmar: boolean) => Resultado, texto: (c: Cliente) => string, saldo = false,
): Promise<boolean> {
  const feito = await gravar(acao);
  const depois = feito?.resultado.cliente;
  if (!feito || !depois) return false;
  const antes = feito.antes.clientes.find((c) => c.id === depois.id);
  avisar(texto(depois), {
    whatsapp: saldo ? ligacaoWhatsApp(depois, prazo(), hoje()) : '',
    anular: () => tentar(async () => {
      if (await gravar((d) => reporCliente(d, antes, depois))) avisar('Anulado.');
    }),
  });
  return true;
}

export async function tentar(fn: () => unknown): Promise<void> {
  try {
    await fn();
  } catch (e) {
    avisar(mensagemDe(e), { reabrir: eSemLigacao(e) });
  }
}

/** Botões com data-acao="nome". Um só ouvinte serve todos, mesmo os que são desenhados depois. */
export const acoes: Record<string, (botao: HTMLElement) => unknown> = { reabrir: () => location.reload() };

export function ouvirBotoes(): void {
  document.addEventListener('click', (ev) => {
    const botao = (ev.target as Element).closest<HTMLElement>('[data-acao]');
    const acao = botao && acoes[botao.dataset.acao ?? ''];
    if (acao) void tentar(() => acao(botao));
  });
}
