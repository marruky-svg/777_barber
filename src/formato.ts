/** Texto e HTML para mostrar: datas por extenso, dinheiro, navalhas e mensagem de WhatsApp. */
import { partes, planoAtual, saldo, somarDias } from './regras.ts';
import type { Cliente, Prazo, Saldo } from './regras.ts';

/** HTML já seguro. Só `html` o cria, e escapa tudo o que não for outro Html. */
export class Html {
  readonly texto: string;
  constructor(texto: string) { this.texto = texto; }
}

const escapar = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function paraHtml(v: unknown): string {
  if (v instanceof Html) return v.texto;
  if (Array.isArray(v)) return v.map(paraHtml).join('');
  return v === null || v === undefined || v === false ? '' : escapar(String(v));
}

/** html`<b>${nome}</b>`: o nome sai escapado, venha de onde vier. Todo o HTML da app passa por aqui. */
export function html(pedacos: TemplateStringsArray, ...valores: unknown[]): Html {
  return new Html(pedacos.map((p, i) => p + (i < valores.length ? paraHtml(valores[i]) : '')).join(''));
}

export const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function euros(centimos: number): string {
  return new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', minimumFractionDigits: centimos % 100 ? 2 : 0 }).format(centimos / 100);
}

export const eurosParaCampo = (centimos: number) => (centimos / 100).toFixed(centimos % 100 ? 2 : 0).replace('.', ',');

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** "17 de dezembro", com o ano se não for o de hoje. */
export function dataLonga(dia: string, hoje: string): string {
  const [ano, mes, d] = partes(dia);
  return `${d} de ${MESES[mes - 1]}${dia.slice(0, 4) === hoje.slice(0, 4) ? '' : ` de ${ano}`}`;
}

export function diaDaSemana(dia: string): string {
  const [ano, mes, d] = partes(dia);
  return SEMANA[new Date(Date.UTC(ano, mes - 1, d)).getUTCDay()] ?? '';
}

export function nomeDoMes(mes: string): string {
  const nome = MESES[partes(mes)[1] - 1] ?? '';
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)}`;
}

/** "hoje às 17:39", "ontem às 10:05", "17 de dezembro às 15:30". */
export function quando(dia: string, hora: string | null, hoje: string): string {
  const data = dia === hoje ? 'hoje' : dia === somarDias(hoje, -1) ? 'ontem' : dataLonga(dia, hoje);
  return hora ? `${data} às ${hora}` : data;
}

export function navalhas(usados: number, total: number, legenda: string): Html {
  if (total > 40) return html`<p>${legenda}</p>`; // já não se contavam à vista
  // Sem legenda é só decoração: o texto ao lado já diz o mesmo.
  return html`<div class="car" ${legenda ? html`role="img" aria-label="${legenda}"` : html`aria-hidden="true"`}>${Array.from({ length: total }, (_, i) =>
    html`<svg class="${i < usados ? 'u' : ''}" aria-hidden="true"><use href="#n"/></svg>`)}</div>`;
}

export function fraseSaldo(s: Saldo): string {
  if (s.restam === 0) return 'Plano gasto';
  if (s.expirado) return 'Acabou o prazo';
  return s.restam === 1 ? 'Resta 1 corte' : `Restam ${s.restam} cortes`;
}

/** Ligação que abre o WhatsApp com o saldo já escrito. Vazia se o cliente não tem telemóvel. */
export function ligacaoWhatsApp(c: Cliente, prazo: Prazo, hoje: string): string {
  if (!c.telemovel) return '';
  const s = saldo(c.planos, prazo, hoje);
  const { total } = planoAtual(c.planos);
  const inicio = `Boas ${c.nome.split(' ')[0]}! `;
  let texto: string;
  if (s.restam === 0) texto = `Já usaste ${total === 1 ? 'o corte' : `os ${total} cortes`} do teu plano. Na próxima visita é só renovar.`;
  else if (s.expirado && s.fim) texto = `O teu plano de cortes acabou a ${dataLonga(s.fim, hoje)}. Na próxima visita é só renovar.`;
  else {
    texto = `Já usaste ${s.usados} de ${plural(total, 'corte', 'cortes')} do teu plano. ${s.restam === 1 ? 'Resta 1.' : `Restam ${s.restam}.`}`;
    if (s.fim) texto += ` Podes usar até ${dataLonga(s.fim, hoje)}.`;
  }
  return `https://wa.me/${c.telemovel}?text=${encodeURIComponent(`${inicio}${texto} 777 Barber House`)}`;
}
