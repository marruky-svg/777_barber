/** Formulários sobre clientes, cortes e renovações. */
import * as a from './acoes.js';
import { telemovelLegivel } from './copia.js';
import { abrirFormulario, el, perguntar } from './dialogos.js';
import { dataLonga, euros, eurosParaCampo, fraseSaldo, html, plural, quando } from './formato.js';
import { cliente, dados, gravar, gravarComAnular, hoje, prazo, redesenhar, tentar, vista } from './nucleo.js';
import { avisar } from './dialogos.js';
import { ErroApp, lerEuros, maisUmMes, momento, planoAtual, saldo } from './regras.js';
const agoraMesmo = () => momento(new Date());
function obter(id) {
    const c = cliente(id);
    if (!c)
        throw new ErroApp('cliente_apagado', 'Este cliente já foi apagado.');
    return c;
}
/** O registo como está agora na base de dados, para completar os campos em que ele não mexeu. */
function atual(x, id) {
    const c = x.clientes.find((y) => y.id === id);
    if (!c)
        throw new ErroApp('cliente_apagado', 'Este cliente já foi apagado.');
    return c;
}
const tiposAtivos = () => dados().definicoes.tipos.filter((t) => !t.arquivado);
const tipoEscolhido = (d) => tiposAtivos().find((t) => t.id === el('[name=tipo]', d).value);
const campoTipo = (escolhido) => html `<label>Tipo de plano<select name="tipo">${tiposAtivos().map((t) => html `<option value="${t.id}" ${t.id === escolhido && html `selected`}>${t.nome}: ${plural(t.cortes, 'corte', 'cortes')}, ${euros(t.precoCentimos)}</option>`)}</select></label>`;
const camposPagamento = () => html `<label>Pagou em<input name="pago" type="date" data-hoje min="2000-01-01" max="${hoje()}" value="${hoje()}"></label>
  <label>Valor pago (€)<input name="valor" inputmode="decimal" autocomplete="off" maxlength="10"></label>`;
const camposContacto = (c) => html `<label>Nome<input name="nome" autocomplete="off" autocapitalize="words" maxlength="100" value="${c?.nome}"></label>
  <label>Telemóvel (se quiseres enviar o saldo)<input name="telemovel" type="tel" autocomplete="off" maxlength="30" value="${telemovelLegivel(c?.telemovel ?? null)}"></label>`;
export function abrirNovoCliente() {
    const d = abrirFormulario({
        titulo: 'Novo cliente',
        guardar: 'Guardar cliente',
        corpo: html `${camposContacto()}${campoTipo()}
      <div class="fila">${camposPagamento()}<label>Cortes já usados<select name="usados"></select></label></div>
      <p class="soft" data-nota></p>`,
        preparar(dialogo) {
            const usados = el('[name=usados]', dialogo);
            const pago = el('[name=pago]', dialogo);
            const nota = () => {
                const n = Number(usados.value);
                el('[data-nota]', dialogo).textContent = n === 0 ? 'Ainda não cortou com este plano.'
                    : pago.value !== hoje() ? `O primeiro corte fica com o dia do pagamento, sem hora.${n > 1 ? ' Os outros ficam sem data.' : ''} Podes corrigir na ficha.`
                        : n === 1 ? 'O corte de hoje já conta e fica registado com a hora de agora.'
                            : 'O primeiro corte fica com a data de hoje, sem hora. Os outros ficam sem data. Podes corrigir na ficha.';
            };
            const mudouTipo = () => {
                const tipo = tipoEscolhido(dialogo);
                const antes = usados.value || '1';
                el('[name=valor]', dialogo).value = eurosParaCampo(tipo.precoCentimos);
                usados.innerHTML = html `${Array.from({ length: tipo.cortes + 1 }, (_, i) => html `<option>${i}</option>`)}`.texto;
                usados.value = String(Math.min(Number(antes), tipo.cortes));
                nota();
            };
            el('[name=tipo]', dialogo).onchange = mudouTipo;
            usados.onchange = nota;
            pago.onchange = nota;
            mudouTipo();
        },
        aoGuardar: async (v) => {
            const agora = agoraMesmo();
            const guardou = await gravarComAnular((x) => a.criarCliente(x, {
                nome: v('nome'), telemovel: v('telemovel'), tipoId: v('tipo'), pago: v('pago'), valorCentimos: lerEuros(v('valor')), usados: Number(v('usados')),
            }, agora), (c) => `${c.nome} ficou com o plano ${planoAtual(c.planos).tipoNome}. ${fraseSaldo(saldo(c.planos, prazo(), hoje()))}.`, true);
            if (guardou && (vista.procura || vista.filtro !== 'todos')) {
                // Com uma procura ou um filtro, o cliente novo podia não aparecer na lista.
                Object.assign(vista, { procura: '', filtro: 'todos' });
                redesenhar();
            }
            return guardou;
        },
    });
    el('[name=nome]', d).focus();
}
export function abrirEditarCliente(id) {
    abrirFormulario({
        titulo: 'Editar cliente',
        guardar: 'Guardar',
        corpo: camposContacto(obter(id)),
        aoGuardar: (v, mudou) => gravarComAnular((x) => {
            const c = atual(x, id);
            return a.editarCliente(x, id, mudou('nome') ? v('nome') : c.nome, mudou('telemovel') ? v('telemovel') : c.telemovel && `+${c.telemovel}`);
        }, (c) => `Dados de ${c.nome} guardados.`),
    });
}
export function abrirPagamento(id, planoId) {
    const c = obter(id);
    const plano = c.planos.find((p) => p.id === planoId);
    if (!plano)
        throw new ErroApp('plano_apagado', 'Este pagamento já foi anulado.');
    abrirFormulario({
        titulo: 'Corrigir pagamento',
        guardar: 'Guardar correção',
        corpo: html `<p>${plano.tipoNome}, de ${c.nome}. Registado: ${euros(plano.valorCentimos)} a ${dataLonga(plano.pago, hoje())}.</p>
      <div class="fila"><label>Pagou em<input name="pago" type="date" min="2000-01-01" max="${hoje()}" value="${plano.pago}"></label>
        <label>Valor pago (€)<input name="valor" inputmode="decimal" autocomplete="off" maxlength="10" value="${eurosParaCampo(plano.valorCentimos)}"></label></div>
      ${prazo() !== 'nenhum' && html `<p class="soft">O prazo do plano conta a partir desta data.</p>`}`,
        aoGuardar: (v, mudou) => {
            const valor = lerEuros(v('valor'));
            return gravarComAnular((x, confirmar) => {
                const p = atual(x, id).planos.find((y) => y.id === planoId);
                return a.corrigirPagamento(x, id, planoId, mudou('pago') || !p ? v('pago') : p.pago, mudou('valor') || !p ? valor : p.valorCentimos, agoraMesmo(), confirmar);
            }, (novo) => {
                const p = novo.planos.find((y) => y.id === planoId) ?? plano;
                return `Pagamento corrigido: ${euros(p.valorCentimos)} a ${dataLonga(p.pago, hoje())}.`;
            });
        },
    });
}
export function abrirRenovar(id) {
    const c = obter(id);
    const plano = planoAtual(c.planos);
    const s = saldo(c.planos, prazo(), hoje());
    abrirFormulario({
        titulo: `Renovar ${c.nome}`,
        guardar: 'Confirmar pagamento',
        corpo: html `${campoTipo(plano.tipoId)}<div class="fila">${camposPagamento()}</div>
      <label class="visto"><input type="checkbox" name="corta" value="sim" ${s.tipo === 'renovar' && html `checked`}><span>Cortou no dia do pagamento (conta como 1.º corte)</span></label>
      <label data-hora>Hora do corte<input type="time" name="hora"></label>
      <p data-nota></p>${s.restam > 0 && html `<p class="soft">Falta registar algum corte? Regista-o antes de renovar.</p>`}`,
        preparar(d) {
            const corta = el('[name=corta]', d);
            const pago = el('[name=pago]', d);
            const mostrar = () => {
                // Hoje usa-se a hora do toque em Confirmar. Noutro dia só ele a sabe.
                el('[data-hora]', d).hidden = !corta.checked || pago.value === hoje();
                const extra = s.transitam;
                const perde = s.restam - s.transitam;
                const restam = tipoEscolhido(d).cortes + extra - (corta.checked ? 1 : 0);
                el('[data-nota]', d).textContent = `Fica com ${plural(restam, 'corte', 'cortes')} por usar${extra ? `, a contar com ${plural(extra, 'que sobrou', 'que sobraram')} do plano atual` : ''}.${perde ? ` ${perde === 1 ? 'Perde-se 1 corte' : `Perdem-se ${perde} cortes`} do plano atual.` : ''}`;
            };
            const mudouTipo = () => {
                el('[name=valor]', d).value = eurosParaCampo(tipoEscolhido(d).precoCentimos);
                mostrar();
            };
            el('[name=tipo]', d).onchange = mudouTipo;
            corta.onchange = mostrar;
            pago.onchange = mostrar;
            mudouTipo();
        },
        aoGuardar: (v) => {
            const agora = agoraMesmo();
            const pago = v('pago');
            const horaCorte = v('corta') !== 'sim' ? null : pago === agora.dia ? agora.hora : v('hora').slice(0, 5);
            return gravarComAnular((x, confirmar) => a.renovar(x, id, { planoId: plano.id, tipoId: v('tipo'), pago, valorCentimos: lerEuros(v('valor')), horaCorte }, agora, confirmar), (novo) => {
                const p = planoAtual(novo.planos);
                return `Plano de ${novo.nome} renovado: ${p.tipoNome}, ${euros(p.valorCentimos)}. ${fraseSaldo(saldo(novo.planos, prazo(), hoje()))}.`;
            }, true);
        },
    });
}
export function abrirCorteEsquecido(id) {
    const c = obter(id);
    const { pago } = planoAtual(c.planos);
    const fim = prazo() === 'nenhum' ? null : maisUmMes(pago);
    const max = fim !== null && fim < hoje() ? fim : hoje();
    abrirFormulario({
        titulo: 'Corte esquecido',
        guardar: 'Registar corte',
        corpo: html `<p>Quando foi o corte de ${c.nome}? Entre ${dataLonga(pago, hoje())} e ${dataLonga(max, hoje())}.</p>
      <div class="fila"><label>Dia<input type="date" name="dia" min="${pago}" max="${max}"></label><label>Hora<input type="time" name="hora"></label></div>`,
        aoGuardar: (v) => {
            const corte = { dia: v('dia'), hora: v('hora').slice(0, 5) };
            return gravarComAnular((x, confirmar) => a.registarCorte(x, id, corte, agoraMesmo(), confirmar), (novo) => `Corte de ${novo.nome} registado: ${quando(corte.dia, corte.hora, hoje())}. ${fraseSaldo(saldo(novo.planos, prazo(), hoje()))}.`, true);
        },
    });
}
export function abrirCorte(id, corteId) {
    const c = obter(id);
    const indice = c.planos.findIndex((p) => p.cortes.some((x) => x.id === corteId));
    const plano = c.planos[indice];
    const corte = plano?.cortes.find((x) => x.id === corteId);
    if (!plano || !corte)
        throw new ErroApp('corte_apagado', 'Este corte já foi apagado.');
    const semHora = a.podeNaoTerHora(corte, indice);
    const d = abrirFormulario({
        titulo: 'Corrigir corte',
        guardar: 'Guardar correção',
        corpo: html `<p>Registado: ${corte.dia ? `${dataLonga(corte.dia, hoje())}${corte.hora ? ` às ${corte.hora}` : ''}` : 'sem data'}${corte.dia && !corte.hora && ', sem hora'}.</p>
      <div class="fila"><label>Dia<input type="date" name="dia" min="${plano.pago}" max="${hoje()}" value="${corte.dia}"></label>
        <label>Hora${semHora && ' (se souberes)'}<input type="time" name="hora" value="${corte.hora}"></label></div>
      ${indice === c.planos.length - 1
            ? html `<button type="button" data-apagar>Apagar este corte</button>`
            : html `<p class="soft">É de um plano antigo: dá para corrigir a data, mas não para apagar.</p>`}`,
        aoGuardar: (v, mudou) => gravarComAnular((x, confirmar) => {
            const agora = atual(x, id).planos.flatMap((p) => p.cortes).find((y) => y.id === corteId);
            const dia = mudou('dia') ? v('dia') : agora?.dia ?? '';
            const hora = mudou('hora') ? v('hora').slice(0, 5) || null : agora?.hora ?? null;
            return a.corrigirCorte(x, id, corteId, dia, hora, agoraMesmo(), confirmar);
        }, (novo) => {
            const x = novo.planos.flatMap((p) => p.cortes).find((y) => y.id === corteId);
            return `Corte corrigido: ${quando(x?.dia ?? '', x?.hora ?? null, hoje())}.`;
        }),
    });
    const apagar = d.querySelector('[data-apagar]');
    if (apagar)
        apagar.onclick = () => tentar(async () => {
            if (!await perguntar('Apagar este corte?', `${c.nome} volta a ficar com mais um corte por usar.`, 'Apagar corte'))
                return;
            d.close();
            await gravarComAnular((x) => a.apagarCorte(x, id, corteId), (novo) => `Corte apagado. ${fraseSaldo(saldo(novo.planos, prazo(), hoje()))}.`);
        });
}
export async function anularRenovacao(id) {
    const c = obter(id);
    const plano = planoAtual(c.planos);
    if (!await perguntar('Anular a última renovação?', `Sai o pagamento de ${euros(plano.valorCentimos)} de ${dataLonga(plano.pago, hoje())}${plano.cortes.length ? ' e o corte registado com ele' : ''}. ${c.nome} volta ao plano anterior.`, 'Anular renovação'))
        return;
    await gravarComAnular((x) => a.anularRenovacao(x, id, plano.id), (novo) => `Renovação de ${novo.nome} anulada.`);
}
export async function apagarCliente(id) {
    const c = obter(id);
    const cortes = c.planos.reduce((n, p) => n + p.cortes.length, 0);
    const { restam } = saldo(c.planos, prazo(), hoje());
    const sim = await perguntar(`Apagar ${c.nome}?`, `Perdes o contacto, ${plural(cortes, 'corte', 'cortes')} e ${plural(c.planos.length, 'pagamento', 'pagamentos')}, que também saem do calendário e das contas.${restam ? ` Ainda tem ${plural(restam, 'corte', 'cortes')} por usar.` : ''} Não dá para recuperar.`, 'Apagar de vez');
    if (!sim || !await gravar((x) => a.apagarCliente(x, id)))
        return false;
    avisar(`${c.nome} foi apagado.`);
    return true;
}
