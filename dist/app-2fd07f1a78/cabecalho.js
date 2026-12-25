/** Cabeçalhos dos ecrãs. */
import { html } from './formato.js';
export function cabecalhoPrincipal(numeros) {
    const logotipo = document.querySelector('#logotipo')?.href;
    return html `<header><div class="wrap"><img src="${logotipo}" alt="777 Barber House" width="62" height="49"><h1>Planos</h1>
    <a class="btn" href="#definicoes" data-k="def">Definições</a></div></header>
    <section class="resumo" aria-label="Resumo"><div class="wrap">${numeros.map((n) => html `<p><b>${n.valor}</b><span>${n.legenda}</span></p>`)}</div></section>`;
}
export const cabecalhoVoltar = (titulo) => html `<header><div class="wrap"><button data-acao="voltar" data-k="voltar">Voltar</button><h1 tabindex="-1">${titulo}</h1></div></header>`;
