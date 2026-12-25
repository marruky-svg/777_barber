/** Janelas de formulário e de confirmação, e o aviso em baixo. */
import { ErroApp, momento } from './regras.js';
import { dataLonga, html } from './formato.js';
import { mudouComOToque } from './toques.js';
/** Um toque ou tecla logo a seguir a abrir não pode confirmar nem anular o que ainda não foi lido. */
const ESPERA_MS = 450;
export const ha = (seletor, em = document) => em.querySelector(seletor);
/** Elemento que tem de existir. */
export function el(seletor, em = document) {
    const e = em.querySelector(seletor);
    if (!e)
        throw new Error(`Falta o elemento ${seletor}`);
    return e;
}
export const mensagemDe = (e) => {
    if (e instanceof ErroApp)
        return e.message;
    console.error(e);
    return 'Algo correu mal. Fecha a app, abre de novo e confirma antes de repetir.';
};
let contador = 0;
function criarDialogo(titulo, corpo, botoes) {
    const d = document.createElement('dialog');
    const idTitulo = `titulo${++contador}`;
    const origem = document.activeElement?.dataset?.k;
    d.setAttribute('aria-labelledby', idTitulo);
    d.innerHTML = html `<form novalidate><h2 id="${idTitulo}" tabindex="-1">${titulo}</h2>${corpo}
    <div class="estado" role="status"></div><p class="erro" role="alert"></p><div class="fila">${botoes}</div></form>`.texto;
    document.body.append(d);
    d.addEventListener('close', () => {
        d.remove();
        mudouComOToque();
        // Quem abriu a janela pode já ter sido desenhado de novo, e o navegador perdia o foco.
        if (document.activeElement === document.body && origem && !haDialogoAberto()) {
            (ha(`#ecra [data-k="${CSS.escape(origem)}"]`) ?? el('#ecra')).focus({ preventScroll: true });
        }
    });
    return d;
}
/** Pergunta de sim ou não. Fechar de outra forma (Esc, botão de voltar) é não. `antes` é um botão a mais, que não fecha. */
export function perguntar(titulo, texto, sim, nao = 'Cancelar', antes) {
    const d = criarDialogo(titulo, html `<p>${texto}</p>${antes && html `<button type="button" data-antes>${antes.nome}</button>`}`, html `<button type="button" data-nao>${nao}</button><button class="y">${sim}</button>`);
    const aberto = performance.now();
    return new Promise((resolver) => {
        let resposta = false;
        d.addEventListener('close', () => resolver(resposta));
        el('[data-nao]', d).onclick = () => d.close();
        if (antes)
            el('[data-antes]', d).onclick = () => antes.fazer();
        el('form', d).onsubmit = (ev) => {
            ev.preventDefault();
            if (performance.now() - aberto < ESPERA_MS)
                return;
            resposta = true;
            d.close();
        };
        d.showModal();
        mudouComOToque();
        el('h2', d).focus();
    });
}
export function abrirFormulario(f) {
    const d = criarDialogo(f.titulo, f.corpo, html `<button type="button" data-fechar>Cancelar</button><button class="y">${f.guardar}</button>`);
    const form = el('form', d);
    const erro = el('.erro', d);
    el('[data-fechar]', d).onclick = () => d.close();
    form.onsubmit = async (ev) => {
        ev.preventDefault();
        erro.textContent = '';
        if (acertarDia(d))
            return; // a data mudou agora mesmo: tem de a ver antes de confirmar
        try {
            const valores = new FormData(form);
            const valor = (nome) => String(valores.get(nome) ?? '');
            if (await f.aoGuardar(valor, (nome) => valor(nome) !== String(iniciais.get(nome) ?? '')))
                d.close();
        }
        catch (e) {
            erro.textContent = mensagemDe(e);
            if (eSemLigacao(e))
                avisar('', { reabrir: true });
            erro.scrollIntoView({ block: 'nearest' });
        }
    };
    d.dataset.dia = momento(new Date()).dia;
    f.preparar?.(d);
    const iniciais = new FormData(form);
    d.showModal();
    mudouComOToque();
    return d;
}
/**
 * Passou da meia-noite com o formulário aberto. Os campos com data-hoje que ainda têm a data de ontem, posta pela app,
 * passam para hoje, e os limites também. Devolve true se mexeu em alguma coisa.
 */
export function acertarDia(d) {
    const hoje = momento(new Date()).dia;
    const antes = d.dataset.dia;
    if (!antes || antes === hoje)
        return false;
    d.dataset.dia = hoje;
    let mudou = false;
    for (const campo of d.querySelectorAll('input[type=date]')) {
        if (campo.max === antes)
            campo.max = hoje;
        if ('hoje' in campo.dataset && campo.value === antes) {
            campo.value = hoje;
            mudou = true;
        }
        campo.dispatchEvent(new Event('change'));
    }
    if (mudou)
        avisar(`O dia mudou com o formulário aberto. A data passou para hoje, ${dataLonga(hoje, hoje)}. Confirma se está certa.`);
    return mudou;
}
export const haDialogoAberto = () => ha('dialog[open]') !== null;
// Aviso em baixo
export const eSemLigacao = (e) => e instanceof ErroApp && e.codigo === 'sem_ligacao';
let relogio;
const botaoReabrir = () => html `<button type="button" data-acao="reabrir">Reabrir</button>`;
export function fecharAviso() {
    clearTimeout(relogio);
    el('#aviso').replaceChildren();
    for (const e of document.querySelectorAll('dialog .estado'))
        e.replaceChildren();
}
let relogioRepetido;
/** Diz que ignorou um toque repetido. Em cima: em baixo tapava o botão em que ele tem de tocar outra vez, ou o Anular. */
export function avisarRepetido(alvo) {
    const texto = `Toque repetido ignorado. Toca outra vez se era mesmo para ${alvo.matches('[data-acao=corte]') ? 'registar' : 'continuar'}.`;
    if (haDialogoAberto())
        return avisar(texto);
    const zona = el('#repetido');
    zona.textContent = texto;
    clearTimeout(relogioRepetido);
    relogioRepetido = setTimeout(() => zona.replaceChildren(), 5000);
}
/** Mostra uma mensagem em baixo e, se houver uma janela aberta (que tapa o resto), também dentro dela. */
export function avisar(texto, { anular, whatsapp, reabrir, fica } = {}) {
    fecharAviso();
    const janela = [...document.querySelectorAll('dialog[open]')].at(-1);
    if (janela) {
        const zona = el('.estado', janela);
        zona.innerHTML = html `${texto && html `<p>${texto}</p>`}${reabrir && botaoReabrir()}`.texto;
        zona.scrollIntoView({ block: 'nearest' });
    }
    if (!texto)
        return;
    const zona = el('#aviso');
    zona.innerHTML = html `<div class="wrap ${(anular || whatsapp || reabrir) && 'com-botoes'}"><p>${texto}</p>
    ${whatsapp && html `<a class="btn" target="_blank" rel="noopener noreferrer" href="${whatsapp}">Enviar saldo</a>`}
    ${anular && html `<button data-anular>Anular</button>`}${reabrir && botaoReabrir()}
    ${!fica && html `<button data-fechar-aviso aria-label="Fechar aviso">✕</button>`}</div>`.texto;
    const aberto = performance.now();
    const botao = ha('[data-anular]', zona);
    if (botao) {
        botao.onclick = () => {
            if (performance.now() - aberto < ESPERA_MS)
                return;
            fecharAviso();
            anular?.();
        };
    }
    const fechar = ha('[data-fechar-aviso]', zona);
    if (fechar)
        fechar.onclick = fecharAviso;
    if (!fica)
        relogio = setTimeout(fecharAviso, anular || reabrir ? 15_000 : 8_000);
}
