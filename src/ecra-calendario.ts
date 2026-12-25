/** Separador Calendário: o mês em grelha e os cortes e pagamentos do dia escolhido. */
import { cabecalhoPrincipal } from './cabecalho.ts';
import { cortesSemData, diasDoMes, grelha, mudarMes, totais, ultimoMes } from './calendario.ts';
import type { Dia } from './calendario.ts';
import { ha } from './dialogos.ts';
import { dataLonga, diaDaSemana, euros, html, navalhas, nomeDoMes, plural } from './formato.ts';
import type { Html } from './formato.ts';
import { acoes, dados, hoje } from './nucleo.ts';
import type { Ecra } from './nucleo.ts';
import { PRIMEIRO_DIA } from './regras.ts';

/** null é "hoje", para continuar certo se a app ficar aberta de um dia para o outro. */
let escolhido: string | null = null;

const VAZIO: Dia = { cortes: [], pagamentos: [] };

export const ecraCalendario: Ecra = {
  desenhar(zona) {
    const { clientes } = dados();
    const agora = hoje();
    const dia = escolhido ?? agora;
    const mes = dia.slice(0, 7);
    const dias = diasDoMes(clientes, mes);
    const t = totais(dias);
    const semData = cortesSemData(clientes);
    zona.innerHTML = html`${cabecalhoPrincipal([
      { valor: t.cortes, legenda: t.cortes === 1 ? 'corte no mês' : 'cortes no mês' },
      { valor: t.pagamentos, legenda: t.pagamentos === 1 ? 'pagamento' : 'pagamentos' },
      { valor: euros(t.recebidoCentimos), legenda: 'recebido no mês' },
    ])}
    <div class="wrap calendario">
      <div class="mes"><h2 aria-live="polite">${nomeDoMes(mes)} <span>${mes.slice(0, 4)}</span></h2>
        <button data-acao="mes" data-n="-1" data-k="mes-" aria-label="Mês anterior" ${mes <= PRIMEIRO_DIA.slice(0, 7) && html`disabled`}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4l-8 8 8 8"/></svg></button>
        <button data-acao="hoje" data-k="hoje">Hoje</button>
        <button data-acao="mes" data-n="1" data-k="mes+" aria-label="Mês seguinte" ${mes >= ultimoMes(clientes, agora) && html`disabled`}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4l8 8-8 8"/></svg></button></div>
      <div class="semana" aria-hidden="true">${['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'].map((d) => html`<span>${d}</span>`)}</div>
      <div class="grelha" role="group" aria-label="Dias de ${nomeDoMes(mes)}">${grelha(mes).map((d) => (d ? casa(d, dias.get(d) ?? VAZIO, d === agora, d === dia, d > agora) : html`<span></span>`))}</div>
      <p class="soft legenda"><b>5</b> cortes nesse dia <b>€</b> houve pagamento</p>
      ${detalhe(dia, dias.get(dia) ?? VAZIO, agora)}
      ${semData > 0 && html`<p class="soft nota">${plural(semData, 'corte não tem data e não aparece', 'cortes não têm data e não aparecem')} no calendário. São de clientes que já iam a meio do plano. Podes pôr a data na ficha.</p>`}
    </div>`.texto;
  },
};

function casa(d: string, { cortes, pagamentos }: Dia, eHoje: boolean, marcado: boolean, futuro: boolean): Html {
  const n = cortes.length;
  const descricao = [
    `${diaDaSemana(d)}, ${dataLonga(d, d)}`, eHoje && 'hoje', n ? plural(n, 'corte', 'cortes') : 'sem cortes',
    pagamentos.length > 0 && plural(pagamentos.length, 'pagamento', 'pagamentos'),
  ].filter(Boolean).join(', ');
  return html`<button data-acao="dia" data-dia="${d}" data-k="${d}" class="${eHoje && 'e-hoje'} ${futuro && 'futuro'}" aria-pressed="${marcado}" aria-label="${descricao}">
    <span class="topo"><i>${Number(d.slice(8))}</i>${pagamentos.length > 0 && html`<em>€</em>`}</span><b>${n || ''}</b></button>`;
}

function detalhe(d: string, { cortes, pagamentos }: Dia, agora: string): Html {
  const partesTitulo = [cortes.length > 0 && plural(cortes.length, 'corte', 'cortes'), pagamentos.length > 0 && plural(pagamentos.length, 'pagamento', 'pagamentos')].filter(Boolean);
  return html`<section class="dia" aria-live="polite"><h2>${d === agora ? 'Hoje' : diaDaSemana(d)}, ${dataLonga(d, agora)}</h2>
    <p class="soft">${partesTitulo.join(' e ') || 'Sem cortes nem pagamentos.'}</p>
    ${cortes.length > 0 && html`<ol>${cortes.map(({ cliente: c, plano, corte, ordem }) => html`<li>
      <b class="hora">${corte.hora ?? '--:--'}</b><div><a href="#cliente/${c.id}" data-k="d-${corte.id}">${c.nome}</a>
      <p class="soft">${plano.tipoNome}, ${ordem}.º de ${plano.total}${!corte.hora && ', sem hora'}</p></div>${plano.total <= 6 && navalhas(ordem, plano.total, '')}</li>`)}</ol>`}
    ${pagamentos.length > 0 && html`<h3>Pagamentos</h3><ul>${pagamentos.map(({ cliente: c, plano, renovacao }) => html`<li>
      <b class="hora">${euros(plano.valorCentimos)}</b><div><a href="#cliente/${c.id}" data-k="p-${plano.id}">${c.nome}</a>
      <p class="soft">${plano.tipoNome}, ${renovacao ? 'renovação' : 'plano novo'}</p></div></li>`)}</ul>`}</section>`;
}

const redesenhar = () => {
  const zona = ha('#ecra');
  if (zona) ecraCalendario.desenhar(zona, '');
};
acoes.dia = (b) => { escolhido = b.dataset.dia === hoje() ? null : b.dataset.dia ?? null; redesenhar(); ha(`[data-k="${b.dataset.dia}"]`)?.focus({ preventScroll: true }); };
acoes.hoje = () => { escolhido = null; redesenhar(); ha('[data-k="hoje"]')?.focus({ preventScroll: true }); };
acoes.mes = (b) => {
  const mes = mudarMes((escolhido ?? hoje()).slice(0, 7), Number(b.dataset.n));
  // Noutro mês mostra o último dia com registos; se for o de hoje, mostra hoje.
  const comRegistos = [...diasDoMes(dados().clientes, mes).keys()].sort().at(-1);
  escolhido = mes === hoje().slice(0, 7) ? null : comRegistos ?? `${mes}-01`;
  redesenhar();
  const botao = ha<HTMLButtonElement>(`[data-k="${b.dataset.k}"]`);
  (botao?.disabled ? ha('[data-k="hoje"]') : botao)?.focus({ preventScroll: true });
};
