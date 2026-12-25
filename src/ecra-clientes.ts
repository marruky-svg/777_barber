/** Separador Clientes: resumo, procura, filtros e um cartão por cliente. */
import { registarCorte } from './acoes.ts';
import { cabecalhoPrincipal } from './cabecalho.ts';
import { deveLembrar, porGuardar } from './copia.ts';
import { el, ha } from './dialogos.ts';
import { CUIDADO_REPARAR } from './ecra-definicoes.ts';
import { abrirNovoCliente, abrirRenovar } from './formularios.ts';
import { euros, fraseSaldo, html, navalhas, plural, quando } from './formato.ts';
import type { Html } from './formato.ts';
import { acoes, estado, gravarComAnular, hoje, prazo, vista } from './nucleo.ts';
import type { Ecra } from './nucleo.ts';
import { momento, planoAtual, resumo, saldo, ultimoCorte } from './regras.ts';
import type { Cliente, Saldo } from './regras.ts';

type Filtro = typeof vista.filtro;

const simples = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function corresponde(c: Cliente): boolean {
  const texto = simples(vista.procura.trim());
  const algarismos = texto.replace(/\D/g, '');
  return simples(c.nome).includes(texto) || (algarismos.length > 2 && (c.telemovel ?? '').includes(algarismos));
}

export const ecraClientes: Ecra = {
  desenhar(zona) {
    // O campo de procura não se redesenha: perdia-se o cursor a meio da escrita.
    if (!ha('#q', zona)) {
      zona.innerHTML = html`<div id="topo"></div>
        <div id="barra"><div class="wrap"><input id="q" type="search" placeholder="Procurar" aria-label="Procurar por nome ou telemóvel" autocomplete="off" autocapitalize="none" enterkeyhint="search">
          <button data-acao="novo" data-k="novo" class="y">Novo cliente</button><div id="filtros" role="group" aria-label="Filtrar"></div></div></div>
        <div id="lista" class="wrap"></div>`.texto;
      const q = el<HTMLInputElement>('#q', zona);
      q.oninput = () => { vista.procura = q.value; desenharLista(); };
    }
    const q = el<HTMLInputElement>('#q', zona);
    if (q.value !== vista.procura) q.value = vista.procura;
    const { dados, copia, comProblema } = estado();
    const r = resumo(dados.clientes, prazo(), hoje());
    el('#topo', zona).innerHTML = html`${cabecalhoPrincipal([
      { valor: r.ativos, legenda: r.ativos === 1 ? 'plano ativo' : 'planos ativos' },
      { valor: r.porRenovar, legenda: 'por renovar' },
      { valor: euros(r.recebidoCentimos), legenda: 'recebido este mês' },
    ])}${deveLembrar(copia, new Date()) && html`<div class="faixa" role="status"><div class="wrap">
      <p>${plural(porGuardar(copia), 'alteração ainda não está', 'alterações ainda não estão')} em nenhuma cópia. Se perderes o telemóvel, perdem-se.</p>
      <a class="btn" href="#definicoes">Fazer cópia</a></div></div>`}
    ${comProblema.length > 0 && html`<section class="faixa" aria-label="Com problema"><div class="wrap"><div class="problemas">
      <h2>${plural(comProblema.length, 'cliente com problema', 'clientes com problema')}</h2>
      <p>Os outros funcionam. ${comProblema.length === 1 ? 'Este não se apagou, mas não dá para usar' : 'Estes não se apagaram, mas não dão para usar'} até ser reparado. Guarda o ficheiro e envia-o a quem te fez a app. <b>Não apagues as cópias antigas.</b></p>
      <ul>${comProblema.map((x) => html`<li><b>${x.nome}</b> <small>${x.motivo}</small></li>`)}</ul><p>${CUIDADO_REPARAR}</p></div>
      <button data-acao="copia-por-reparar" data-k="reparar">Guardar ficheiro para reparar</button></div></section>`}`.texto;
    desenharLista();
  },
};

function desenharLista(): void {
  const dia = hoje();
  const todos = estado().dados.clientes
    .map((c) => ({ c, s: saldo(c.planos, prazo(), dia) }))
    .sort((a, b) => a.c.nome.localeCompare(b.c.nome, 'pt'));
  const quantos = (f: Filtro) => todos.filter((x) => f === 'todos' || x.s.tipo === f).length;
  const nomes: [Filtro, string][] = [['todos', 'Todos'], ['renovar', 'Por renovar'], ['ultimo', 'Resta 1']];
  el('#filtros').innerHTML = html`${nomes.map(([f, nome]) =>
    html`<button data-acao="filtrar" data-filtro="${f}" data-k="f-${f}" aria-pressed="${vista.filtro === f}">${nome} (${quantos(f)})</button>`)}`.texto;

  const visiveis = todos.filter((x) => (vista.filtro === 'todos' || x.s.tipo === vista.filtro) && corresponde(x.c));
  el('#lista').innerHTML = (visiveis.length
    ? html`<div class="cartoes">${visiveis.map((x) => cartao(x.c, x.s, dia))}</div>`
    : todos.length
      ? html`<div class="vazio"><h2>Nenhum cliente encontrado</h2><p class="soft">Muda a procura ou o filtro.</p></div>`
      : html`<div class="vazio">${navalhas(1, 4, 'Quatro cortes, um usado')}<h2>Ainda não há clientes</h2>
          <p class="soft">Toca em Novo cliente quando alguém pagar o plano. Para quem já vai a meio, indica quantos cortes usou.</p>
          <p class="soft">Mudaste de telemóvel? Traz os dados de uma cópia.</p><a class="btn" href="#definicoes">Restaurar uma cópia</a></div>`).texto;
}

function cartao(c: Cliente, s: Saldo, dia: string): Html {
  const plano = planoAtual(c.planos);
  const ultimo = ultimoCorte(c.planos);
  const renovar = s.tipo === 'renovar';
  return html`<article class="c ${renovar ? 'r' : ''}">
    <div><h2><a class="nome" href="#cliente/${c.id}" data-k="v-${c.id}">${c.nome}</a></h2><p class="soft">${plano.tipoNome}</p></div>
    ${navalhas(s.usados, plano.total, `${s.usados} de ${plural(plano.total, 'corte usado', 'cortes usados')}`)}
    <div class="est"><b>${fraseSaldo(s)}</b><span class="soft">${ultimo?.dia ? `Último: ${quando(ultimo.dia, ultimo.hora, dia)}` : 'Sem cortes com data'}</span>
      ${s.fim && !s.expirado && s.restam > 0 && html`<span class="soft">Prazo: ${quando(s.fim, null, dia)}</span>`}</div>
    <button class="y" data-acao="${renovar ? 'renovar' : 'corte'}" data-id="${c.id}" data-k="b-${c.id}">${renovar ? 'Renovar' : 'Registar corte'}<span class="so-leitor">, ${c.nome}</span></button>
  </article>`;
}

acoes.filtrar = (b) => { vista.filtro = b.dataset.filtro as Filtro; desenharLista(); ha(`[data-k="f-${vista.filtro}"]`)?.focus(); };
acoes.novo = () => abrirNovoCliente();
acoes.renovar = (b) => abrirRenovar(b.dataset.id ?? '');
acoes.corte = (b) => {
  const agora = momento(new Date()); // o momento do toque, mesmo que a pergunta de "mesmo dia" demore
  return gravarComAnular(
    (d, confirmar) => registarCorte(d, b.dataset.id ?? '', agora, agora, confirmar),
    (c) => {
      const s = saldo(c.planos, prazo(), agora.dia);
      return `Corte de ${c.nome} registado, hoje às ${agora.hora}. ${s.restam ? `${fraseSaldo(s)}.` : 'Era o último: no próximo renova.'}`;
    },
    true,
  );
};
