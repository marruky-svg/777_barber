/** Arranque: instalação, abertura dos dados, escolha do ecrã pelo endereço (#clientes, #calendario, ...). */
import { ligarServiceWorker } from './atualizar.js';
import { acertarDia, avisarRepetido, el, ha, haDialogoAberto, mensagemDe } from './dialogos.js';
import { ecraCalendario } from './ecra-calendario.js';
import { ecraClientes } from './ecra-clientes.js';
import { CUIDADO_REPARAR, ecraDefinicoes, pedirProtecao } from './ecra-definicoes.js';
import { ecraFicha } from './ecra-ficha.js';
import { html } from './formato.js';
import { mostrarInstalacao, ouvirInstalacao, precisaDeInstalar } from './instalar.js';
import { acoes, hoje, ligar, ouvirBotoes, recarregar, redesenhar, temDados, tentar } from './nucleo.js';
import { ErroApp } from './regras.js';
import { ligarToques, mudouComOToque } from './toques.js';
const ECRAS = { clientes: ecraClientes, calendario: ecraCalendario, cliente: ecraFicha, definicoes: ecraDefinicoes };
const zona = el('#ecra');
let rota = '';
let diaDesenhado = '';
let passos = 0;
const posicoes = new Map();
function desenhar() {
    if (!temDados())
        return;
    const [nome = '', parametro = ''] = location.hash.slice(1).split('/');
    const ecra = Object.hasOwn(ECRAS, nome) ? ECRAS[nome] : ecraClientes;
    const nova = location.hash || '#clientes';
    const mudou = nova !== rota;
    const foco = document.activeElement?.dataset?.k;
    if (mudou) {
        zona.replaceChildren();
        rota = nova;
    }
    diaDesenhado = hoje();
    ecra.desenhar(zona, parametro);
    el('#separadores').hidden = false;
    for (const a of document.querySelectorAll('#separadores a')) {
        const aqui = a.hash === (ecra === ecraCalendario ? '#calendario' : '#clientes') && ecra !== ecraDefinicoes;
        if (aqui)
            a.setAttribute('aria-current', 'page');
        else
            a.removeAttribute('aria-current');
    }
    if (mudou) {
        scrollTo(0, posicoes.get(rota) ?? 0);
        ha('h1[tabindex]', zona)?.focus({ preventScroll: true });
    }
    else if (foco && !haDialogoAberto()) {
        ha(`[data-k="${CSS.escape(foco)}"]`, zona)?.focus({ preventScroll: true });
    }
}
function mostrarFalha(e) {
    const codigo = e instanceof ErroApp ? e.codigo : '';
    const estragados = codigo === 'dados_estragados';
    el('#separadores').hidden = true;
    rota = '';
    zona.innerHTML = html `<div class="wrap vazio"><h1>${estragados ? 'Os dados guardados têm um problema' : 'Não consegui abrir os dados'}</h1>
    <p>${mensagemDe(e)}</p>
    ${estragados
        ? html `<p>Nada foi apagado. Guarda primeiro um ficheiro com o que existe e mostra-o a quem te fez a app. Depois podes restaurar esse ficheiro reparado, ou a última cópia boa. Não apagues as cópias antigas.</p><p>${CUIDADO_REPARAR}</p>
        <button class="y" data-acao="copia-por-reparar">Guardar o que existe</button><button data-acao="restaurar">Restaurar uma cópia</button>`
        : codigo === 'sem_ligacao' || codigo === 'demora' ? html `<button class="y" data-acao="reabrir">Reabrir</button>`
            : html `<button class="y" data-acao="tentar-abrir">Tentar outra vez</button>`}</div>`.texto;
}
async function abrirDados() {
    zona.innerHTML = html `<div class="wrap vazio"><h1>A abrir…</h1></div>`.texto;
    const demora = setTimeout(() => mostrarFalha(new ErroApp('demora', 'O telemóvel está a demorar a responder. Reabre a app. Se continuar, reinicia o telemóvel.')), 10_000);
    try {
        await recarregar();
        void pedirProtecao().then(desenharSeDefinicoes);
    }
    catch (e) {
        mostrarFalha(e);
    }
    finally {
        clearTimeout(demora);
    }
}
const desenharSeDefinicoes = () => { if (rota === '#definicoes')
    desenhar(); };
acoes['tentar-abrir'] = abrirDados;
acoes.voltar = () => { if (passos > 0)
    history.back();
else
    location.replace('#clientes'); };
addEventListener('scroll', () => { if (rota === '#clientes' || rota === '#calendario')
    posicoes.set(rota, scrollY); }, { passive: true });
addEventListener('hashchange', () => { passos++; desenhar(); mudouComOToque(); });
// Ao voltar à app, ou à meia-noite com ela aberta, "hoje", os prazos e o mês podem ter mudado.
document.addEventListener('visibilitychange', () => {
    if (!document.hidden && temDados())
        void tentar(recarregar);
});
setInterval(() => {
    if (!temDados() || hoje() === diaDesenhado)
        return;
    redesenhar();
    document.querySelectorAll('dialog[open]').forEach(acertarDia);
}, 20_000);
const fundo = el('#fundo');
new ResizeObserver(() => document.documentElement.style.setProperty('--fundo', `${fundo.offsetHeight}px`)).observe(fundo);
history.scrollRestoration = 'manual';
ouvirInstalacao();
ligarToques(avisarRepetido);
ouvirBotoes();
ligar(desenhar);
void ligarServiceWorker();
if (precisaDeInstalar())
    mostrarInstalacao(zona, abrirDados);
else
    void abrirDados();
