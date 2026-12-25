/** Ficha de um cliente: saldo, ações e histórico completo. */
import { cabecalhoVoltar } from './cabecalho.ts';
import { telemovelLegivel } from './copia.ts';
import { dataLonga, euros, fraseSaldo, html, ligacaoWhatsApp, navalhas, plural } from './formato.ts';
import type { Html } from './formato.ts';
import { abrirCorte, abrirCorteEsquecido, abrirEditarCliente, abrirPagamento, anularRenovacao, apagarCliente } from './formularios.ts';
import { acoes, cliente, hoje, prazo } from './nucleo.ts';
import type { Ecra } from './nucleo.ts';
import { cortesPorOrdem, planoAtual, podeAnularRenovacao, saldo } from './regras.ts';
import type { Plano } from './regras.ts';

export const ecraFicha: Ecra = {
  desenhar(zona, id) {
    const c = cliente(id);
    if (!c) {
      zona.innerHTML = html`${cabecalhoVoltar('Cliente')}<div class="wrap vazio"><h2>Este cliente já não existe</h2><a class="btn" href="#clientes">Ver clientes</a></div>`.texto;
      return;
    }
    const dia = hoje();
    const s = saldo(c.planos, prazo(), dia);
    const plano = planoAtual(c.planos);
    const whatsapp = ligacaoWhatsApp(c, prazo(), dia);
    const renovar = s.tipo === 'renovar';
    zona.innerHTML = html`${cabecalhoVoltar(c.nome)}
      <div class="wrap ficha">
        <section class="c ${renovar ? 'r' : ''}">
          <p class="soft">${plano.tipoNome}${s.fim && `, prazo até ${dataLonga(s.fim, dia)}`}</p>
          ${navalhas(s.usados, plano.total, `${s.usados} de ${plural(plano.total, 'corte usado', 'cortes usados')}`)}
          <div class="est"><b>${fraseSaldo(s)}</b></div>
          <button class="y" data-acao="${renovar ? 'renovar' : 'corte'}" data-id="${id}" data-k="principal">${renovar ? 'Renovar' : 'Registar corte'}</button>
        </section>
        <div class="fila">
          ${s.restam > 0 && html`<button data-acao="esquecido" data-id="${id}" data-k="esquecido">Corte esquecido</button>`}
          ${!renovar && s.podeRenovar && html`<button data-acao="renovar" data-id="${id}" data-k="renovar">Renovar já</button>`}
          ${whatsapp && html`<a class="btn" target="_blank" rel="noopener noreferrer" href="${whatsapp}" data-k="whatsapp">Enviar saldo por WhatsApp</a>`}
        </div>
        ${whatsapp && html`<p class="soft">O WhatsApp precisa de internet. O resto da app não.</p>`}
        <section class="bloco"><h2>Contacto</h2><p>${telemovelLegivel(c.telemovel) || 'Sem telemóvel'}</p>
          <div class="fila"><button data-acao="editar" data-id="${id}" data-k="editar">Editar nome ou telemóvel</button></div></section>
        <section class="bloco"><h2>Histórico</h2>${[...c.planos].reverse().map((p) => historico(p, id, dia))}</section>
        <div class="fila">${podeAnularRenovacao(c.planos) && html`<button data-acao="anular-renovacao" data-id="${id}" data-k="anular">Anular última renovação</button>`}
          <button data-acao="apagar-cliente" data-id="${id}" data-k="apagar">Apagar cliente</button></div>
      </div>`.texto;
  },
};

function historico(p: Plano, id: string, dia: string): Html {
  return html`<section class="plano"><div class="pago"><div><h3>${p.tipoNome}, ${euros(p.valorCentimos)}</h3>
    <p class="soft">Pago a ${dataLonga(p.pago, dia)}. ${plural(p.total, 'corte', 'cortes')}${p.extra > 0 && `, ${p.extra} do plano anterior`}.</p></div>
    <button data-acao="pagamento" data-id="${id}" data-plano="${p.id}" data-k="p-${p.id}">Corrigir pagamento<span class="so-leitor"> de ${dataLonga(p.pago, dia)}</span></button></div>
    ${p.cortes.length ? html`<ol class="hist">${cortesPorOrdem(p).map((x, i) => {
      const data = x.dia ? dataLonga(x.dia, dia) : 'Data não registada';
      return html`<li><span><b class="hora">${x.hora ?? '--:--'}</b><span>${data}<small class="soft">${i + 1}.º corte${x.dia && !x.hora && ', sem hora'}</small></span></span>
        <button data-acao="corte-aberto" data-id="${id}" data-corte="${x.id}" data-k="c-${x.id}">Corrigir<span class="so-leitor"> ${i + 1}.º corte, ${data}</span></button></li>`;
    })}</ol>` : html`<p class="soft">Ainda sem cortes.</p>`}</section>`;
}

const id = (b: HTMLElement) => b.dataset.id ?? '';
acoes.esquecido = (b) => abrirCorteEsquecido(id(b));
acoes.editar = (b) => abrirEditarCliente(id(b));
acoes['corte-aberto'] = (b) => abrirCorte(id(b), b.dataset.corte ?? '');
acoes.pagamento = (b) => abrirPagamento(id(b), b.dataset.plano ?? '');
acoes['anular-renovacao'] = (b) => anularRenovacao(id(b));
acoes['apagar-cliente'] = async (b) => { if (await apagarCliente(id(b))) location.replace('#clientes'); };
