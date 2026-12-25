/** Definições: cópias, tipos de plano, prazo e estado do armazenamento. */
import { arquivarTipo, guardarTipo, mudarPrazo } from './acoes.js';
import { prepararSemInternet, prontaSemInternet } from './atualizar.js';
import { cabecalhoVoltar } from './cabecalho.js';
import { TAMANHO_MAXIMO, contar, criarCopia, criarFolha, lerCopia, porGuardar } from './copia.js';
import * as bd from './dados.js';
import { abrirFormulario, avisar, el, ha, perguntar } from './dialogos.js';
import { entregar, podePartilhar } from './ficheiros.js';
import { dataLonga, euros, eurosParaCampo, html, plural, quando } from './formato.js';
import { instalada } from './instalar.js';
import { aGuardar, acoes, dados, estado, gravar, hoje, mudouTudo, temDados, tentar } from './nucleo.js';
import { ErroApp, efeitoDoPrazo, lerEuros, momento } from './regras.js';
const PRAZOS = {
    nenhum: 'Sem prazo, só contam os cortes',
    perde: 'Um mês, o que sobra perde-se',
    acumula: 'Um mês, o que sobra passa para o plano seguinte',
};
/** O telemóvel prometeu não apagar os dados sozinho? null enquanto não se sabe. */
let protegido = null;
export async function pedirProtecao() {
    try {
        protegido = await navigator.storage.persisted() || await navigator.storage.persist();
    }
    catch {
        protegido = false;
    }
}
const quandoIso = (iso) => {
    const m = momento(new Date(iso));
    return quando(m.dia, m.hora, hoje());
};
// .txt e não .json: o Chrome no Android não deixa partilhar ficheiros .json.
const ficheiroCopia = () => {
    const agora = new Date();
    return { nome: `planos777-copia-${momento(agora).dia}.txt`, tipo: 'text/plain', texto: criarCopia(dados(), agora) };
};
export const ecraDefinicoes = {
    desenhar(zona) {
        const { definicoes } = dados();
        const { copia, comProblema } = estado();
        const falta = porGuardar(copia);
        const partilha = podePartilhar({ nome: 'copia.txt', tipo: 'text/plain', texto: '{}' });
        const ativos = definicoes.tipos.filter((t) => !t.arquivado).length;
        zona.innerHTML = html `${cabecalhoVoltar('Definições')}<div class="wrap ficha">
      <section class="bloco"><h2>Cópia de segurança</h2>
        <p><b>${copia.ultima ? `Última cópia: ${quandoIso(copia.ultima)}.` : 'Ainda não fizeste nenhuma cópia.'}</b>
          ${falta ? `Tens ${plural(falta, 'alteração', 'alterações')} por guardar.` : copia.ultima && !comProblema.length ? 'Está tudo guardado.' : ''}</p>
        <p class="soft">Os dados só existem neste telemóvel. Guarda o ficheiro fora dele, por exemplo no iCloud ou no Google Drive. Tem nomes e telemóveis dos clientes: deixa-o num sítio privado.</p>
        ${comProblema.length > 0 && html `<p><b>${foraDaCopia()}</b> Para o guardar também, usa o ficheiro para reparar. Não apagues as cópias antigas.</p><p class="soft">${CUIDADO_REPARAR}</p><button data-acao="copia-por-reparar" data-k="reparar">Guardar ficheiro para reparar</button>`}
        <div class="fila"><button class="y" data-acao="copia" data-partilhar="${partilha ? 'sim' : ''}" data-k="copia">Guardar cópia</button>
          ${partilha && html `<button data-acao="copia" data-partilhar="" data-k="transferir">Transferir ficheiro</button>`}</div>
        <div class="fila"><button data-acao="restaurar" data-k="restaurar">Restaurar uma cópia</button><button data-acao="folha" data-k="folha">Exportar para Excel</button></div></section>
      <section class="bloco"><h2>Tipos de plano</h2>
        <ul class="hist">${definicoes.tipos.map((t) => html `<li><span class="tipo ${t.arquivado && 'soft'}"><b>${t.nome}</b><small class="soft">${euros(t.precoCentimos)}, ${plural(t.cortes, 'corte', 'cortes')}${t.arquivado && ', arquivado'}</small></span>
          <span class="botoes"><button data-acao="tipo" data-id="${t.id}" data-k="t-${t.id}">Editar<span class="so-leitor"> ${t.nome}</span></button>
          ${(t.arquivado || ativos > 1) && html `<button data-acao="arquivar" data-id="${t.id}" data-para="${t.arquivado ? '' : 'sim'}" data-k="a-${t.id}">${t.arquivado ? 'Reativar' : 'Arquivar'}<span class="so-leitor"> ${t.nome}</span></button>`}</span></li>`)}</ul>
        <p class="soft">Mudar ou arquivar um tipo não mexe nos planos já vendidos.</p>
        <div class="fila"><button data-acao="tipo" data-k="t-novo">Novo tipo de plano</button></div></section>
      <section class="bloco"><h2>Prazo dos planos</h2><p>${PRAZOS[definicoes.prazo]}.</p>
        <div class="fila"><button data-acao="prazo" data-k="prazo">Mudar prazo</button></div></section>
      <section class="bloco"><h2>Neste telemóvel</h2>
        <p id="offline">Pronta a usar sem internet: a verificar…</p><button data-acao="preparar-offline" data-k="offline" hidden>Tentar outra vez</button>
        <p>${instalada() ? 'A app está instalada.' : 'Estás a usar a app no navegador, sem a instalar.'}
          ${protegido ? 'O telemóvel comprometeu-se a não apagar os dados sozinho.' : 'O telemóvel não garante que guarda os dados para sempre: se ficar sem espaço, pode apagá-los. Faz cópias com frequência.'}</p>
        <p class="soft">Apagar a app, ou os dados do navegador, apaga os clientes. Versão ${document.querySelector('meta[name=versao]')?.content}.</p></section>
    </div>`.texto;
        void prontaSemInternet().then(mostrarOffline);
    },
};
function mostrarOffline(pronta) {
    const p = ha('#offline');
    if (!p)
        return; // entretanto mudou de ecrã
    p.innerHTML = html `Pronta a usar sem internet: <b>${pronta ? 'sim' : 'não'}</b>.${!pronta && ' Liga-te à internet e tenta outra vez.'}`.texto;
    el('[data-acao=preparar-offline]').hidden = pronta;
}
acoes['preparar-offline'] = async () => {
    avisar('A guardar a app neste telemóvel…');
    const resultado = await prepararSemInternet();
    mostrarOffline(resultado === 'pronta');
    avisar({
        pronta: 'Já funciona sem internet.',
        'versao-nova': 'Há uma versão nova da app. Toca em Atualizar para a usar sem internet.',
        falhou: 'Não consegui. Vê a ligação à internet e tenta outra vez.',
    }[resultado]);
};
const foraDaCopia = () => {
    const n = estado().comProblema.length;
    return n ? `${plural(n, 'cliente com problema fica', 'clientes com problema ficam')} de fora desta cópia.` : '';
};
/** Ao lado do botão, aqui e no ecrã dos clientes. */
export const CUIDADO_REPARAR = 'O ficheiro para reparar tem os dados de todos os clientes. Envia-o só a quem o vai reparar, e apaga-o depois.';
const TIRAR_DO_TELEMOVEL = 'Passa-o agora para fora do telemóvel: para o Google Drive, ou num e-mail para ti. Já lá está?';
acoes.copia = (b) => fazerCopia(b.dataset.partilhar === 'sim');
async function fazerCopia(partilhar) {
    // Tudo o que está antes de entregar() é imediato: a partilha só abre se vier logo a seguir ao toque.
    const { alteracoes } = estado().copia;
    const f = ficheiroCopia();
    const { criada } = JSON.parse(f.texto);
    let problema = '';
    try {
        lerCopia(f.texto, momento(new Date()));
    }
    catch (e) {
        if (!(e instanceof ErroApp))
            throw e;
        problema = e.message;
    }
    const fora = foraDaCopia();
    if (!await entregar(f, partilhar, TIRAR_DO_TELEMOVEL))
        return avisar('A cópia não ficou feita.');
    if (problema)
        return avisar(`O ficheiro foi guardado, mas a app não o vai aceitar de volta. ${problema} Corrige e faz outra cópia.`);
    if (await aGuardar(async (espera) => { await espera(bd.marcarCopia(alteracoes, criada)); return true; }) === null)
        return;
    await mudouTudo();
    avisar(`Cópia feita. ${fora || 'Confirma que o ficheiro está num sítio privado.'}`);
}
acoes.folha = async () => {
    const f = { nome: `planos777-${hoje()}.csv`, tipo: 'text/csv', texto: criarFolha(dados()) };
    await entregar(f, podePartilhar(f));
    if (foraDaCopia())
        avisar(foraDaCopia().replace('desta cópia', 'desta folha'));
};
/** Há registos que não passam na verificação: guarda tudo tal como está. Depois de reparado, este ficheiro restaura-se. */
acoes['copia-por-reparar'] = guardarPorReparar;
async function guardarPorReparar() {
    const f = { nome: `planos777-copia-por-reparar-${hoje()}.txt`, tipo: 'text/plain', texto: await bd.lerPorReparar(new Date()) };
    const guardou = await entregar(f, podePartilhar(f), TIRAR_DO_TELEMOVEL);
    avisar(guardou ? 'Ficheiro guardado. Mostra-o a quem te fez a app. Enquanto não for reparado, não dá para o restaurar.' : 'O ficheiro não ficou guardado.');
}
acoes.restaurar = () => {
    const campo = document.createElement('input');
    campo.type = 'file';
    campo.hidden = true;
    // Sem "accept": alguns telemóveis mostram os .json a cinzento e não deixam escolher.
    campo.onchange = () => {
        const ficheiro = campo.files?.[0];
        campo.remove();
        if (ficheiro)
            void tentar(() => restaurar(ficheiro));
    };
    campo.oncancel = () => campo.remove();
    document.body.append(campo); // o iPhone ignora por vezes campos que não estão na página
    campo.click();
};
async function restaurar(ficheiro) {
    if (ficheiro.size > TAMANHO_MAXIMO)
        throw new ErroApp('ficheiro_grande', 'O ficheiro é grande demais para ser uma cópia desta app. Nada mudou.');
    let texto;
    try {
        texto = await ficheiro.text();
    }
    catch {
        throw new ErroApp('ficheiro_invalido', 'Não consegui ler o ficheiro. Nada mudou.');
    }
    let copia;
    try {
        copia = lerCopia(texto, momento(new Date()));
    }
    catch (e) {
        if (e instanceof ErroApp)
            throw new ErroApp(e.codigo, `${e.message} Nada mudou.`);
        throw e;
    }
    const c = contar(copia.dados);
    const resumo = `Cópia de ${quandoIso(copia.criada)}: ${plural(c.clientes, 'cliente', 'clientes')}, ${plural(c.planos, 'plano', 'planos')} e ${plural(c.cortes, 'corte', 'cortes')}${c.ultimoCorte ? `, o último de ${dataLonga(c.ultimoCorte, hoje())}` : ''}.${copia.criada > new Date().toISOString() ? ' A data desta cópia está no futuro: o relógio de um dos telemóveis está errado.' : ''}`;
    let aviso = 'Os dados estragados que estão no telemóvel são substituídos.';
    const vistas = temDados() ? estado().copia.alteracoes : null;
    if (temDados()) {
        const a = contar(dados());
        const falta = porGuardar(estado().copia);
        aviso = a.clientes
            ? `Substitui tudo o que está agora no telemóvel: ${plural(a.clientes, 'cliente', 'clientes')} e ${plural(a.cortes, 'corte', 'cortes')}.${falta ? ` ${plural(falta, 'alteração não está', 'alterações não estão')} em nenhuma cópia e ${falta === 1 ? 'perde-se' : 'perdem-se'}.` : ''}`
            : 'Agora não há clientes no telemóvel, por isso não se perde nenhum.';
        const maus = estado().comProblema.length;
        if (maus)
            aviso = `${a.clientes ? aviso : ''} ${plural(maus, 'cliente com problema também sai', 'clientes com problema também saem')} do telemóvel.`;
    }
    const haDados = !temDados() || dados().clientes.length + estado().comProblema.length > 0;
    if (!await perguntar('Restaurar esta cópia?', `${resumo} ${aviso}`, 'Substituir tudo', 'Cancelar', haDados ? {
        nome: 'Guardar cópia do que está agora',
        fazer: () => tentar(() => (!temDados() || estado().comProblema.length ? guardarPorReparar() : fazerCopia(podePartilhar(ficheiroCopia())))),
    } : undefined))
        return;
    if (await aGuardar(async (espera) => { await espera(bd.restaurar(copia.dados, copia.criada, vistas)); return true; }) === null)
        return;
    await mudouTudo();
    avisar(`Cópia restaurada: ${plural(c.clientes, 'cliente', 'clientes')} e ${plural(c.cortes, 'corte', 'cortes')}.`);
    location.hash = '#clientes';
}
acoes.tipo = (b) => {
    const t = dados().definicoes.tipos.find((x) => x.id === b.dataset.id);
    const corpo = html `<label>Nome<input name="nome" autocomplete="off" maxlength="60" value="${t?.nome}"></label>
    <div class="fila"><label>Preço (€)<input name="preco" inputmode="decimal" autocomplete="off" maxlength="10" value="${t && eurosParaCampo(t.precoCentimos)}"></label>
    <label>Número de cortes<input name="cortes" inputmode="numeric" autocomplete="off" maxlength="2" value="${t?.cortes}"></label></div>
    <p class="soft">${t ? 'Só vale para os próximos planos. Os já vendidos ficam como estão.' : 'Fica disponível em clientes novos e nas renovações.'}</p>`;
    abrirFormulario({
        titulo: t ? 'Editar tipo de plano' : 'Novo tipo de plano',
        guardar: 'Guardar',
        corpo,
        aoGuardar: async (v, mudou) => {
            const preco = lerEuros(v('preco'));
            const cortes = /^\d+$/.test(v('cortes').trim()) ? Number(v('cortes')) : NaN;
            const feito = await gravar((d) => {
                const atual = t && d.definicoes.tipos.find((x) => x.id === t.id);
                return guardarTipo(d, t?.id ?? null, atual && !mudou('nome') ? atual.nome : v('nome'), atual && !mudou('preco') ? atual.precoCentimos : preco, atual && !mudou('cortes') ? atual.cortes : cortes);
            });
            if (!feito)
                return false;
            avisar('Tipo de plano guardado.');
            return true;
        },
    });
};
acoes.arquivar = async (b) => {
    const arquivado = b.dataset.para === 'sim';
    if (await gravar((d) => arquivarTipo(d, b.dataset.id ?? '', arquivado)))
        avisar(arquivado ? 'Tipo arquivado. Já não aparece em planos novos.' : 'Tipo reativado.');
};
acoes.prazo = () => {
    const atual = dados().definicoes.prazo;
    const d = abrirFormulario({
        titulo: 'Prazo dos planos',
        guardar: 'Guardar',
        corpo: html `<fieldset><legend class="so-leitor">Prazo</legend>${Object.entries(PRAZOS).map(([k, nome]) => html `<label class="visto"><input type="radio" name="prazo" value="${k}" ${k === atual && html `checked`}><span>${nome}</span></label>`)}</fieldset>
      <p class="soft">Vale já para todos os clientes. O mês conta a partir do dia do pagamento.</p><p data-efeito aria-live="polite"></p>`,
        preparar(janela) {
            const mostrar = () => {
                const novo = el('input:checked', janela).value;
                const { expirados, cortesPerdidos } = efeitoDoPrazo(dados().clientes, novo, hoje());
                el('[data-efeito]', janela).textContent = novo === atual ? '' : expirados === 0 ? 'Nenhum cliente fica fora do prazo.'
                    : `${plural(expirados, 'cliente fica', 'clientes ficam')} já fora do prazo e só ${expirados === 1 ? 'pode' : 'podem'} renovar. ${cortesPerdidos ? `${cortesPerdidos === 1 ? 'Perde-se 1 corte' : `Perdem-se ${cortesPerdidos} cortes`} por usar.` : 'Os cortes por usar passam para o plano seguinte.'}`;
            };
            el('fieldset', janela).onchange = mostrar;
        },
        aoGuardar: async (v) => {
            if (!await gravar((x) => mudarPrazo(x, v('prazo'))))
                return false;
            avisar('Prazo guardado.');
            return true;
        },
    });
    el('input:checked', d).focus();
};
