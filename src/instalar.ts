/** Explicação de como instalar, mostrada num telemóvel enquanto a app não está instalada. */
import { html } from './formato.ts';
import type { Html } from './formato.ts';

interface PedidoInstalacao extends Event { prompt(): Promise<unknown> }
let pedido: PedidoInstalacao | null = null;
const CHAVE = 'continuar-sem-instalar';

export const instalada = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
// O iPad diz que é um Mac, mas tem ecrã tátil.
const eApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const eTelemovel = () => eApple() || /Android/.test(navigator.userAgent);

/** O Chrome no Android avisa quando dá para instalar com um botão. */
export function ouvirInstalacao(): void {
  addEventListener('beforeinstallprompt', (ev) => {
    ev.preventDefault();
    pedido = ev as PedidoInstalacao;
    const botao = document.querySelector<HTMLElement>('#instalar');
    if (botao) botao.hidden = false;
  });
}

export function precisaDeInstalar(): boolean {
  try {
    return eTelemovel() && !instalada() && sessionStorage.getItem(CHAVE) === null;
  } catch {
    return false; // armazenamento bloqueado: a abertura dos dados logo explica
  }
}

export function mostrarInstalacao(zona: HTMLElement, continuar: () => void): void {
  const iphone = html`<section><h2>No iPhone</h2><ol>
    <li>Abre esta página no <b>Safari</b>.</li>
    <li>Toca em <b>Partilhar</b>, o quadrado com uma seta para cima. Se não o vires, está dentro do botão com três pontos.</li>
    <li>Escolhe <b>Adicionar ao ecrã principal</b> e depois <b>Adicionar</b>.</li>
    <li>Fecha o Safari e abre a app pelo ícone <b>Planos 777</b>.</li></ol>
    <p>No iPhone, o que registares aqui no Safari <b>não passa</b> para a app instalada, e o iPhone pode apagá-lo ao fim de uns dias.</p></section>`;
  const android = html`<section><h2>No Android</h2>
    <button id="instalar" class="y" hidden>Instalar agora</button><ol>
    <li>Abre esta página no <b>Chrome</b>.</li>
    <li>Toca nos <b>três pontos</b>, em cima à direita.</li>
    <li>Escolhe <b>Adicionar ao ecrã principal</b> ou <b>Instalar app</b>.</li>
    <li>Abre a app pelo ícone <b>Planos 777</b>.</li></ol></section>`;
  const passos: Html[] = eApple() ? [iphone, android] : [android, iphone];
  zona.innerHTML = html`<div class="wrap instalar"><img src="${document.querySelector<HTMLLinkElement>('#logotipo')?.href}" alt="777 Barber House" width="150" height="118">
    <h1>Primeiro, instala a app</h1>
    <p>Os clientes e os cortes ficam guardados só neste telemóvel. Instalada, a app abre sem internet e os dados ficam mais seguros.</p>
    <p><b>Depois de instalar, abre-a uma vez com internet.</b> A partir daí já funciona sem rede.</p>
    ${passos}<button id="continuar">Continuar mesmo assim</button></div>`.texto;
  const botao = zona.querySelector<HTMLElement>('#instalar') as HTMLElement;
  botao.hidden = pedido === null;
  botao.onclick = () => { void pedido?.prompt(); };
  (zona.querySelector('#continuar') as HTMLElement).onclick = () => {
    sessionStorage.setItem(CHAVE, 'sim');
    continuar();
  };
}
