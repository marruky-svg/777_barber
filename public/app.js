/* O servidor é que sabe as regras e faz as contas. Aqui só se mostra o que ele responde e se enviam pedidos. */
import { linhasParaFolha } from './folha.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const plural = (n, um, varios) => n + ' ' + (n === 1 ? um : varios);
const simples = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const novoId = () => crypto.randomUUID();

let est = null;            // Última resposta de GET /api/estado, ou null antes de abrir.
let sessao = 0;            // Sobe ao sair, para uma resposta atrasada não mexer no ecrã de entrada.
let versao = 0;            // Sobe no início e no fim de cada escrita, para ignorar leituras feitas a meio.
const ocupados = new Set(); // Ids dos clientes com uma escrita a decorrer. Também 'novo' e 'definicoes'.
let filtro = 'todos';
let aberto = null;         // Id do cliente com a ficha aberta.

const dados = (id) => est?.clientes.find((c) => c.id === id);
const planoAtual = (c) => c.planos[c.planos.length - 1];

function euro(centimos) {
  return new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', minimumFractionDigits: centimos % 100 ? 2 : 0 }).format(centimos / 100);
}
function data(dia) {
  const [a, m, d] = dia.split('-').map(Number);
  const outroAno = dia.slice(0, 4) !== est.hoje.slice(0, 4);
  return new Date(a, m - 1, d).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', ...(outroAno && { year: 'numeric' }) });
}
function verTelemovel(t) {
  if (!t) return '';
  return /^351\d{9}$/.test(t) ? t.slice(3).replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3') : '+' + t;
}
/**
 * O dia de um corte feito agora. A página pode estar aberta desde ontem e sem rede, por isso vale o mais recente
 * entre o dia que o servidor disse e o do telemóvel, visto em Lisboa (sv-SE escreve AAAA-MM-DD).
 */
function diaDeHoje() {
  const telemovel = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Lisbon' });
  return telemovel > est.hoje ? telemovel : est.hoje;
}
/** Euros escritos no campo para cêntimos, ou null se não for um valor aceitável. */
function lerPreco(texto) {
  const n = Number(texto);
  return texto !== '' && n >= 0 && n < 10000 ? Math.round(n * 100) : null;
}

/* PEDIDOS */
class Falha extends Error {
  constructor(codigo, mensagem, incerto) {
    super(mensagem);
    this.codigo = codigo;
    this.incerto = incerto; // Não se sabe se ficou guardado: vale a pena repetir com o mesmo id.
  }
}
const SEM_RESPOSTA = 'Não consegui confirmar que ficou guardado. Vê a internet e repete: não fica a dobrar.';

async function pedir(metodo, caminho, corpo) {
  const s = sessao;
  let resposta, dadosResposta;
  try {
    // Não usar mode: 'same-origin': com Referrer-Policy no-referrer o browser enviaria "Origin: null".
    resposta = await fetch('/api' + caminho, {
      method: metodo,
      ...(corpo && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) }),
      signal: AbortSignal.timeout(15000),
    });
    dadosResposta = await resposta.json();
  } catch {
    throw new Falha('sem_resposta', SEM_RESPOSTA, true);
  }
  if (resposta.ok) return dadosResposta;
  if (dadosResposta.erro === 'sem_sessao' && s === sessao) {
    const porConfirmar = metodo !== 'GET' || pendentes.size || rascunhos.size;
    mostrarEntrada(!est ? '' : 'A sessão acabou. Entra outra vez' + (porConfirmar ? ' e confirma se o último registo ficou guardado.' : '.'));
  }
  if (resposta.status >= 500) throw new Falha('erro_interno', SEM_RESPOSTA, true);
  throw new Falha(dadosResposta.erro, dadosResposta.mensagem, false);
}

async function carregar() {
  const v = versao, inicio = Date.now();
  try {
    const novoEstado = await pedir('GET', '/estado');
    if (v !== versao) return; // Houve uma escrita entretanto; quando ela acabar lê-se outra vez.
    const mudou = JSON.stringify(novoEstado) !== JSON.stringify(est);
    est = novoEstado;
    reverAnulacoes();
    $('velho').hidden = true;
    if (mudou) desenhar();
    assentar(inicio);
  } catch (e) {
    if (e.codigo === 'sem_sessao' || v !== versao) return;
    if (est) { $('velho').hidden = false; return; }
    $('vT').textContent = 'Não consegui abrir o registo';
    $('vP').textContent = 'Vê a ligação à internet. O que já estava guardado continua lá.';
    $('bTentar').hidden = false;
  }
}

/** Corre fn com o cliente trancado: o cartão dele mostra "A guardar..." e os outros continuam a funcionar. */
async function trancar(chave, fn) {
  ocupados.add(chave);
  versao++;
  desenhar();
  try {
    return await fn();
  } finally {
    ocupados.delete(chave);
    versao++;
    desenhar();
    if (est) carregar(); // Totais, e o que realmente ficou guardado se isto falhou.
  }
}

/** Envia uma escrita e guarda logo o cliente que o servidor devolveu. */
async function escrever(metodo, caminho, corpo = {}, idApagado) {
  const r = await pedir(metodo, caminho, corpo);
  if (est && (r.cliente || idApagado)) {
    est.clientes = est.clientes.filter((c) => c.id !== (idApagado ?? r.cliente.id)).concat(r.cliente ?? []);
  }
  if (r.cliente) reverAnulacoes();
  if (est && r.definicoes) est.definicoes = r.definicoes;
  return r;
}

/** Escrita fora de um formulário: se não houver resposta, oferece Repetir exatamente o mesmo pedido. */
async function fazer(id, chaveAviso, pedido, aoConseguir, anulacao) {
  try {
    const r = await trancar(id, pedido);
    if (r && est) aoConseguir(r);
  } catch (e) {
    if (!est) return;
    if (aberto === id) $('dC').close(); // Os avisos só aparecem sem janelas abertas.
    const nome = dados(id)?.nome;
    avisar((nome ? nome + ': ' : '') + (e.incerto && anulacao ? anulacao.semResposta : e.message), {
      chave: chaveAviso, id, fica: e.incerto, anulacao: e.incerto ? anulacao : null,
      acao: e.incerto && ['Repetir', () => fazer(id, chaveAviso, pedido, aoConseguir, anulacao)],
    });
  }
}

/* ANULAR E APAGAR: repetir um destes mais tarde pode levar o que se registou entretanto, por isso o aviso só vale enquanto o cliente estiver igual. */
const ANULAR = { semResposta: 'Não consegui confirmar que ficou anulado. Repetir volta a tentar anular.', feito: 'Anulado.', largado: 'Não anulei: entretanto registaste mais coisas.' };
const APAGAR = { semResposta: 'Não consegui confirmar que ficou apagado. Repetir volta a tentar apagar.', feito: 'Apagado.', largado: 'Não apaguei: entretanto registaste mais coisas.' };
const retrato = (c) => c && JSON.stringify([c.nome, c.telemovel, c.planos]);

/** Pede um DELETE. "existe" diz se o que se quer apagar ainda está no cliente. */
function desfazer(id, { chave, caminho = '', corpo, existe, textos, aoConseguir }) {
  const apagaCliente = caminho === '';
  fazer(id, chave, () => escrever('DELETE', '/clientes/' + id + caminho, corpo, apagaCliente ? id : undefined), aoConseguir,
    { ...textos, existe, antes: retrato(dados(id)) });
}

/** Com dados novos, resolve os avisos de anulações por confirmar: ou já aconteceram, ou deixaram de se poder repetir. */
function reverAnulacoes() {
  for (const a of avisos.filter((x) => x.anulacao)) {
    const { existe, antes, feito, largado } = a.anulacao, c = dados(a.id);
    if (!c || !existe(c)) avisar(feito, { chave: a.chave, id: a.id });
    else if (retrato(c) !== antes) avisar(c.nome + ': ' + largado[0].toLowerCase() + largado.slice(1), { chave: a.chave, id: a.id, fica: true });
  }
}
const temCorte = (corteId) => (c) => c.planos.some((p) => p.cortes.some((k) => k.id === corteId));
const temPlano = (planoId) => (c) => c.planos.some((p) => p.id === planoId);

/*
 * POR CONFIRMAR: pedidos que ficaram sem resposta. Podem ter sido guardados, por isso repetem-se sempre com
 * os mesmos ids, mesmo que se feche a janela ou se toque outra vez no botão do cartão.
 */
const pendentes = new Map();  // Cortes: id do cliente + dia -> { corteId, idCliente, dia, confirmar, incerto }
const rascunhos = new Map();  // Formulários: id do cliente a renovar, ou 'novo' -> { ids, valores, titulo, quando }
const TEMPO_PARA_ASSENTAR = 20000; // Mais do que o servidor demora a desistir de um pedido.

/** Com o estado acabado de ler, resolve o que estava por confirmar. */
function assentar(inicio) {
  for (const [chave, p] of pendentes) {
    const c = dados(p.idCliente);
    if (!p.incerto || (c && !temCorte(p.corteId)(c))) continue;
    pendentes.delete(chave);
    if (c) avisarCorte(c, p.corteId, chave); else tirarAviso(chave);
  }
  for (const [chave, r] of rascunhos) {
    const guardado = est.clientes.some(temPlano(r.ids.planoId));
    const aberta = $('dN').open && novo === r.ids || $('dR').open && renovar === r.ids;
    if (!guardado && (aberta || inicio - r.quando < TEMPO_PARA_ASSENTAR)) continue;
    rascunhos.delete(chave);
    avisar(r.titulo + (guardado ? ': afinal ficou guardado.' : ': não ficou guardado. Faz outra vez.'), { chave: 'r' + chave, fica: true });
  }
}

/* AVISOS: uma pilha ao fundo do ecrã. Cada um tem o seu tempo e a sua ação, e só sai por causa dele próprio. */
let avisos = []; // { chave, id, texto, ligacao, acao: [nome, função], segundos, anulacao }
function avisar(texto, { chave = texto, id, cliente, acao, fica, anulacao } = {}) {
  if (!est) return; // Já saiu da conta: nada de nomes no ecrã de entrada.
  // Um aviso novo substitui os anteriores do mesmo cliente: "Anular" a criação dele, depois de outro corte, apagava também o corte.
  // Os que ficaram por confirmar mantêm-se.
  avisos = avisos.filter((a) => a.chave !== chave && !(id && a.id === id && a.segundos !== Infinity));
  avisos.push({ chave, id, texto, ligacao: cliente && whats(cliente), acao: acao || null, segundos: fica ? Infinity : acao ? 12 : 7, anulacao });
  // A pilha só ocupa parte do ecrã: primeiro o que falta resolver, depois o mais recente.
  avisos = [...avisos.splice(-1), ...avisos].sort((x, y) => (y.segundos === Infinity) - (x.segundos === Infinity));
  mostrarAvisos();
}
function tirarAviso(chave) {
  avisos = avisos.filter((a) => a.chave !== chave);
  mostrarAvisos();
}
function mostrarAvisos() {
  const t = $('toast'), visivel = avisos.length > 0 && !document.querySelector('dialog[open]');
  const foco = document.activeElement?.dataset?.k;
  t.innerHTML = avisos.map((a, i) => {
    const espera = ocupados.has(a.id);
    return '<div class="wrap"><p>' + esc(a.texto) + '</p>'
      + (a.ligacao ? '<a class="btn" data-w="' + i + '" target="_blank" rel="noopener noreferrer" href="' + esc(a.ligacao) + '">Enviar saldo</a>' : '')
      + (a.acao ? '<button data-acao="' + i + '" data-k="a' + esc(a.chave) + '"' + (espera ? TRANCADO : '') + '>' + (espera ? 'A guardar…' : a.acao[0]) + '</button>' : '')
      + (a.segundos === Infinity ? '<button data-tirar="' + i + '">Fechar</button>' : '') + '</div>';
  }).join('');
  if (visivel !== t.matches(':popover-open')) t.togglePopover(visivel);
  focar(foco);
}
$('toast').onclick = (ev) => {
  const b = ev.target.closest('[data-acao],[data-w],[data-tirar]'), s = b?.dataset;
  if (!b || trancado(b)) return;
  const a = avisos[s.acao ?? s.w ?? s.tirar];
  // A ligação para o WhatsApp tem de continuar na página até o browser a abrir.
  if (s.w) { setTimeout(() => tirarAviso(a.chave)); return; }
  tirarAviso(a.chave);
  if (s.acao) a.acao[1]();
};
// O tempo só conta enquanto o aviso está à vista e a sua ação disponível.
setInterval(() => {
  if (!$('toast').matches(':popover-open')) return;
  for (const a of avisos) if (!ocupados.has(a.id)) a.segundos--;
  if (avisos.some((a) => a.segundos <= 0)) { avisos = avisos.filter((a) => a.segundos > 0); mostrarAvisos(); }
}, 1000);

/*
 * FOCO E BOTÕES À ESPERA. A lista é redesenhada a cada mudança, por isso o foco volta pelo nome (data-k) do botão.
 * Enquanto se guarda usa-se aria-disabled: um botão com disabled perdia o foco de quem usa teclado ou leitor de ecrã.
 */
const TRANCADO = ' aria-disabled="true"';
const trancado = (b) => b.getAttribute('aria-disabled') === 'true';
function focar(k) {
  if (k && (document.activeElement ?? document.body) === document.body) document.querySelector('[data-k="' + CSS.escape(k) + '"]')?.focus({ preventScroll: true });
}
function acertarBotao(b, chave, texto) {
  b.setAttribute('aria-disabled', ocupados.has(chave));
  b.textContent = ocupados.has(chave) ? 'A guardar…' : texto;
}
/** O botão de cada janela espera só pelo cliente que ela mostra. */
function acertarBotoes() {
  acertarBotao($('bNovo'), 'novo', 'Novo cliente');
  acertarBotao($('nOk'), novo?.editar ?? 'novo', novo?.editar ? 'Guardar' : 'Guardar cliente');
  acertarBotao($('rOk'), renovar?.id, 'Confirmar pagamento');
  acertarBotao($('dOk'), 'definicoes', 'Guardar');
}
const focoAntes = {}; // Id da janela -> botão que a abriu.
function abrir(id) {
  if (!$(id).open) {
    focoAntes[id] = document.activeElement?.dataset?.k;
    $(id).showModal();
  }
  acertarBotoes();
  mostrarAvisos();
}
document.addEventListener('close', (ev) => { mostrarAvisos(); focar(focoAntes[ev.target.id]); }, true);

/* PERGUNTAS: uma de cada vez, porque podem vir de clientes diferentes. */
let ultimaPergunta = Promise.resolve();
function perguntar(titulo, texto, sim) {
  ultimaPergunta = ultimaPergunta.then(() => {
    if (!est) return false;
    $('aT').textContent = titulo;
    $('aP').textContent = texto;
    $('aSim').textContent = sim;
    const d = $('dA');
    d.returnValue = 'nao';
    abrir('dA');
    return new Promise((r) => d.addEventListener('close', () => r(d.returnValue === 'sim'), { once: true }));
  });
  return ultimaPergunta;
}
const erro = (id, texto) => { $(id).textContent = texto; $(id).hidden = !texto; };

/* LISTA */
const frase = (s) => s.expirado ? 'Acabou o prazo' : !s.restam ? 'Plano gasto' : s.restam === 1 ? 'Resta 1 corte' : 'Restam ' + s.restam + ' cortes';

function whats(c) {
  if (!c.telemovel) return '';
  const s = c.saldo, total = planoAtual(c).total;
  let t = 'Boas ' + c.nome.split(' ')[0] + '! ';
  if (s.expirado) t += 'O teu plano de cortes acabou a ' + data(s.fim) + '. Na próxima visita é só renovar.';
  else if (!s.restam) t += 'Já usaste os ' + total + ' cortes do teu plano. Na próxima visita é só renovar.';
  else t += 'Já usaste ' + s.usados + ' de ' + total + ' cortes do teu plano. ' + (s.restam === 1 ? 'Resta 1.' : 'Restam ' + s.restam + '.') + (s.fim ? ' Podes usar até ' + data(s.fim) + '.' : '');
  return 'https://wa.me/' + c.telemovel + '?text=' + encodeURIComponent(t + ' 777 Barber House');
}
function cartao(c) {
  const { usados } = c.saldo, { total } = planoAtual(c);
  return '<div class="car" role="img" aria-label="' + usados + ' de ' + total + ' cortes usados">'
    + Array.from({ length: total }, (_, i) => '<svg class="' + (i < usados ? 'u' : '') + '"><use href="#n"/></svg>').join('') + '</div>';
}
function htmlCliente(c) {
  const s = c.saldo, id = esc(c.id), renovar = s.tipo === 'renovar', espera = ocupados.has(c.id) ? TRANCADO : '';
  const ultimo = planoAtual(c).cortes.map((x) => x.dia).filter(Boolean).sort().at(-1);
  const nota = s.fim && !renovar ? 'até ' + data(s.fim) : ultimo ? 'último a ' + data(ultimo) : 'pago a ' + data(planoAtual(c).pago);
  return '<article class="c' + (renovar ? ' r' : '') + '"' + (espera && ' aria-busy="true"') + '><button class="nome" data-ver="' + id + '" data-k="v' + id + '"' + espera + '>' + esc(c.nome) + '</button>'
    + cartao(c) + '<p class="est"><b>' + frase(s) + '</b><span class="soft">' + nota + '</span></p>'
    + '<button class="y" data-' + (renovar ? 'ren' : 'corte') + '="' + id + '" data-k="b' + id + '"' + espera + '>' + (espera ? 'A guardar…' : renovar ? 'Renovar' : 'Registar corte') + '</button></article>';
}

function desenhar() {
  if (!est) return;
  const foco = document.activeElement?.dataset?.k;
  const todos = [...est.clientes].sort((a, b) => a.nome.localeCompare(b.nome, 'pt'));
  const conta = (tipo) => todos.filter((c) => c.saldo.tipo === tipo).length;

  $('rA').textContent = est.resumo.ativos;
  $('rAt').textContent = est.resumo.ativos === 1 ? 'plano ativo' : 'planos ativos';
  $('rR').textContent = est.resumo.porRenovar;
  $('rE').textContent = euro(est.resumo.recebidoCentimos);
  $('filtros').innerHTML = [['todos', 'Todos', todos.length], ['renovar', 'Por renovar', conta('renovar')], ['ultimo', 'Resta 1', conta('ultimo')]]
    .map(([k, nome, n]) => '<button data-f="' + k + '" data-k="f' + k + '" aria-pressed="' + (filtro === k) + '">' + nome + ' (' + n + ')</button>').join('');

  const q = simples($('q').value.trim()), algarismos = q.replace(/\D/g, '');
  const visiveis = todos.filter((c) => (filtro === 'todos' || c.saldo.tipo === filtro)
    && (!q || simples(c.nome).includes(q) || (algarismos.length > 2 && (c.telemovel ?? '').includes(algarismos))));
  $('lista').innerHTML = visiveis.map(htmlCliente).join('');

  $('vazio').hidden = visiveis.length > 0;
  $('bTentar').hidden = true;
  $('vT').textContent = todos.length ? 'Nenhum cliente encontrado' : 'Ainda não há clientes';
  $('vP').textContent = todos.length ? 'Muda a pesquisa ou o filtro.' : 'Toca em Novo cliente quando alguém pagar o plano. Para quem já está a meio, indica quantos cortes usou.';
  focar(foco);
  acertarBotoes();
  mostrarAvisos(); // Os botões dos avisos também esperam pelo cliente deles.
  if (aberto) ficha();
}
$('q').oninput = desenhar;
$('bTentar').onclick = $('bAtualizar').onclick = () => carregar();
$('filtros').onclick = (ev) => {
  const b = ev.target.closest('[data-f]');
  if (b) { filtro = b.dataset.f; desenhar(); }
};
$('lista').onclick = (ev) => {
  const b = ev.target.closest('button');
  if (!b || trancado(b)) return;
  const s = b.dataset;
  if (s.corte) registarCorte(s.corte);
  if (s.ren) abrirRenovar(s.ren);
  if (s.ver) { aberto = s.ver; ficha(); abrir('dC'); }
};

/* CORTES */
function registarCorte(id, dia) {
  // O dia fica decidido no momento do toque. Repetir amanhã regista o corte de hoje.
  const doToque = dia ?? diaDeHoje(), chave = id + ' ' + doToque;
  if (!pendentes.has(chave)) pendentes.set(chave, { corteId: novoId(), idCliente: id, dia: doToque, confirmar: false, incerto: false });
  const p = pendentes.get(chave);
  const enviar = async () => {
    try {
      return await escrever('POST', '/clientes/' + id + '/cortes', { id: p.corteId, ...(p.dia && { dia: p.dia }), confirmar: p.confirmar });
    } catch (e) {
      // Telemóvel com o relógio adiantado: nada foi guardado, e sem dia o servidor usa o dele.
      if (e.codigo === 'data_no_futuro' && !dia && p.dia) { p.dia = null; return enviar(); }
      p.incerto ||= e.incerto;
      throw e;
    }
  };
  return fazer(id, chave, async () => {
    try {
      return await enviar();
    } catch (e) {
      if (e.codigo !== 'corte_no_mesmo_dia') throw e;
      p.confirmar = await perguntarMesmoDia(id, p.dia ?? est.hoje);
      return p.confirmar ? enviar() : null;
    }
  }, ({ cliente }) => {
    pendentes.delete(chave);
    avisarCorte(cliente, p.corteId, chave);
  });
}
function avisarCorte(cliente, corteId, chave) {
  const { id, nome, saldo: s } = cliente;
  avisar('Corte de ' + nome + ' registado. ' + (s.restam ? frase(s) + '.' : 'Era o último: no próximo renova.'), {
    chave, id, cliente,
    acao: ['Anular', () => apagarCorte(id, corteId, ANULAR)],
  });
}
function apagarCorte(id, corteId, textos) {
  const chave = 'x' + corteId;
  desfazer(id, { chave, caminho: '/cortes/' + corteId, existe: temCorte(corteId), textos, aoConseguir: () => avisar(textos === ANULAR ? textos.feito : 'Corte apagado.', { chave, id }) });
}
function perguntarMesmoDia(id, dia) {
  return perguntar('Já tem um corte ' + (dia === diaDeHoje() ? 'hoje' : 'nesse dia'),
    (dados(id)?.nome ?? 'O cliente') + ' já tem um corte registado a ' + data(dia) + '. Registar outro?', 'Registar outro');
}

/* FORMULÁRIOS */
const POR_CONFIRMAR = 'O pedido anterior ficou por confirmar. Confirma outra vez: não fica a dobrar.';

/**
 * Envia o formulário da janela. Se ficar sem resposta, guarda os ids e os valores em rascunhos.
 * r = { chave, tranca, janela, idErro, atual: () => objeto da janela aberta, ids, valores, titulo, reabrir }
 */
async function submeter(r, enviar) {
  if (ocupados.has(r.tranca)) return null; // O botão já diz "A guardar…".
  const janela = $(r.janela);
  const aberta = () => janela.open && r.atual() === r.ids;
  erro(r.idErro, '');
  try {
    const resposta = await trancar(r.tranca, enviar);
    if (!resposta || !est) return null;
    rascunhos.delete(r.chave);
    tirarAviso('r' + r.chave);
    if (aberta()) janela.close();
    return resposta;
  } catch (e) {
    if (!est) return null;
    if (e.incerto && r.valores) {
      rascunhos.set(r.chave, { ids: r.ids, valores: r.valores, titulo: r.titulo, quando: Date.now() });
      setTimeout(() => { if (est) carregar(); }, TEMPO_PARA_ASSENTAR + 1000);
    }
    if (aberta()) erro(r.idErro, e.message);
    else avisar(r.titulo + ': ' + e.message, { chave: 'r' + r.chave, id: r.tranca, fica: true, acao: ['Abrir', r.reabrir] });
    return null;
  }
}

let renovar = null; // { id, planoId, corteId, confirmado: dia em que aceitou um segundo corte }
function abrirRenovar(id) {
  const c = dados(id);
  if (!c) return;
  const { transitam, tipo } = c.saldo, def = est.definicoes, rascunho = rascunhos.get(id);
  renovar = rascunho?.ids ?? { id, planoId: novoId(), corteId: novoId(), confirmado: null };
  const v = rascunho?.valores ?? { pago: est.hoje, preco: def.precoCentimos / 100, corta: tipo === 'renovar' };
  $('rT').textContent = 'Renovar ' + c.nome;
  $('rP').textContent = 'Fica com ' + plural(def.cortes + transitam, 'corte', 'cortes')
    + (transitam ? ', incluindo ' + transitam + ' que ' + (transitam === 1 ? 'sobrou' : 'sobraram') + ' do plano atual.' : '.');
  $('rPago').max = est.hoje;
  $('rPago').min = planoAtual(c).pago;
  $('rPago').value = v.pago;
  $('rPreco').value = v.preco;
  $('rCorta').checked = v.corta;
  erro('rErro', rascunho ? POR_CONFIRMAR : '');
  abrir('dR');
}
$('fR').onsubmit = async (ev) => {
  ev.preventDefault();
  const ids = renovar, { id, planoId } = ids;
  const valores = { pago: $('rPago').value, preco: $('rPreco').value, corta: $('rCorta').checked };
  const precoCentimos = lerPreco(valores.preco), titulo = 'Renovação de ' + (dados(id)?.nome ?? 'cliente');
  if (!valores.pago) return erro('rErro', 'Escolhe a data do pagamento, hoje ou antes.');
  if (precoCentimos === null) return erro('rErro', 'Escreve o valor pago.');
  const enviar = () => escrever('POST', '/clientes/' + id + '/planos',
    { id: planoId, pago: valores.pago, precoCentimos, corteId: valores.corta ? ids.corteId : null, confirmar: ids.confirmado === valores.pago });
  const r = await submeter({ chave: id, tranca: id, janela: 'dR', idErro: 'rErro', atual: () => renovar, ids, valores, titulo, reabrir: () => abrirRenovar(id) }, async () => {
    try {
      return await enviar();
    } catch (e) {
      if (e.codigo !== 'corte_no_mesmo_dia') throw e;
      if (!await perguntarMesmoDia(id, valores.pago)) return null;
      ids.confirmado = valores.pago; // Se mudar a data, volta a perguntar.
      return enviar();
    }
  });
  if (!r) return;
  avisar('Plano de ' + r.cliente.nome + ' renovado: ' + euro(precoCentimos) + '.', {
    chave: planoId, id, cliente: r.cliente,
    acao: ['Anular', () => desfazer(id, {
      chave: planoId, caminho: '/planos/' + planoId, existe: temPlano(planoId), textos: ANULAR, aoConseguir: () => avisar('Anulado.', { chave: planoId, id }),
    })],
  });
};

let novo = null; // { editar } ao editar; { id, planoId, cortes } ao criar.
function abrirNovo(editar) {
  const c = dados(editar), def = est.definicoes, rascunho = c ? null : rascunhos.get('novo');
  novo = c ? { editar } : rascunho?.ids ?? { id: novoId(), planoId: novoId(), cortes: Array.from({ length: def.cortes }, novoId) };
  const v = rascunho?.valores ?? { nome: c?.nome ?? '', telemovel: verTelemovel(c?.telemovel), pago: est.hoje, preco: def.precoCentimos / 100, usados: 1 };
  $('nT').textContent = c ? 'Editar cliente' : 'Novo cliente';
  $('nPlano').hidden = $('nNota').hidden = Boolean(c);
  $('nUsados').innerHTML = Array.from({ length: (novo.cortes?.length ?? 0) + 1 }, (_, i) => '<option>' + i + '</option>').join('');
  $('nNome').value = v.nome;
  $('nTel').value = v.telemovel;
  $('nPago').max = est.hoje;
  $('nPago').value = v.pago;
  $('nPreco').value = v.preco;
  $('nUsados').value = v.usados;
  erro('nErro', rascunho ? POR_CONFIRMAR : '');
  abrir('dN');
  $('nNome').focus();
}
$('bNovo').onclick = () => { if (est && !trancado($('bNovo'))) abrirNovo(); };
$('fN').onsubmit = async (ev) => {
  ev.preventDefault();
  const ids = novo, nome = $('nNome').value.trim(), telemovel = $('nTel').value.trim() || null;
  if (!nome) return erro('nErro', 'Escreve o nome do cliente.');
  const comum = { janela: 'dN', idErro: 'nErro', atual: () => novo, ids, titulo: nome };
  if (ids.editar) {
    const editado = await submeter({ ...comum, chave: 'e' + ids.editar, tranca: ids.editar, reabrir: () => dados(ids.editar) && abrirNovo(ids.editar) },
      () => escrever('PATCH', '/clientes/' + ids.editar, { nome, telemovel }));
    if (editado) avisar('Dados guardados.', { id: ids.editar });
    return;
  }
  const { id, planoId } = ids;
  const valores = { nome, telemovel: $('nTel').value, pago: $('nPago').value, preco: $('nPreco').value, usados: $('nUsados').value };
  const precoCentimos = lerPreco(valores.preco);
  if (!valores.pago) return erro('nErro', 'Escolhe a data do pagamento, hoje ou antes.');
  if (precoCentimos === null) return erro('nErro', 'Escreve o valor pago.');
  const plano = { id: planoId, pago: valores.pago, precoCentimos, cortes: ids.cortes.slice(0, Number(valores.usados)) };
  const r = await submeter({ ...comum, chave: 'novo', tranca: 'novo', valores, reabrir: () => abrirNovo() },
    () => escrever('POST', '/clientes', { id, nome, telemovel, plano }));
  if (!r) return;
  avisar(r.cliente.nome + (r.cliente.saldo.tipo === 'renovar' ? ' ficou guardado. ' : ' ficou com o plano ativo. ') + frase(r.cliente.saldo) + '.', {
    chave: id, id, cliente: r.cliente,
    // O servidor só anula a criação se o cliente ainda tiver exatamente este plano e estes cortes.
    acao: ['Anular', () => desfazer(id, {
      chave: id, corpo: { criacao: { planoId, cortes: plano.cortes } }, existe: () => true, textos: ANULAR, aoConseguir: () => avisar('Anulado.', { chave: id, id }),
    })],
  });
};

/* FICHA DO CLIENTE */
function ficha() {
  const c = dados(aberto);
  if (!c) { aberto = null; $('dC').close(); return; }
  const s = c.saldo, atual = planoAtual(c), w = whats(c), renova = s.tipo === 'renovar';
  const ate = s.fim && s.fim < est.hoje ? s.fim : est.hoje; // Um corte esquecido pode ser dentro de um prazo já acabado.
  const dia = $('cDia')?.value || ate, foco = document.activeElement?.id;
  $('dC').innerHTML = '<h2>' + esc(c.nome) + '</h2><p class="soft">' + esc(verTelemovel(c.telemovel) || 'Sem telemóvel') + '</p>' + cartao(c)
    + '<p><b>' + (ocupados.has(c.id) ? 'A guardar…' : frase(s)) + '</b>' + (s.fim ? ', prazo até ' + data(s.fim) : '') + '</p><div class="fila">'
    + (w ? '<a class="btn w" id="cW" target="_blank" rel="noopener noreferrer" href="' + esc(w) + '">Enviar saldo por WhatsApp</a>' : '')
    + (s.podeRenovar ? '<button id="cR"' + (renova ? ' class="y"' : '') + '>' + (renova ? 'Renovar' : 'Renovar já') + '</button>' : '')
    + '<button id="cE">Editar</button></div>'
    + (s.restam ? '<div class="fila ao-fundo"><label>Corte esquecido, feito em<input id="cDia" type="date" min="' + esc(atual.pago) + '" max="' + esc(ate) + '" value="' + esc(dia) + '"></label><button id="cG">Registar nesse dia</button></div>' : '')
    + '<p id="cErro" class="erro" role="alert" hidden></p>'
    + [...c.planos].reverse().map((p) => htmlPlano(p, p === atual)).join('')
    + '<div class="fila"><button id="cX">Apagar cliente</button><button id="cF" class="y">Fechar</button></div>';
  $('dC').querySelectorAll('button:not(#cF)').forEach((b) => b.setAttribute('aria-disabled', ocupados.has(c.id)));
  if (foco) $(foco)?.focus();
}
function htmlPlano(p, atual) {
  const cortes = p.cortes.map((x, i) => '<li><span>' + (i + 1) + '.º corte, ' + (x.dia ? data(x.dia) : 'data não registada') + '</span>'
    + (atual ? '<button data-tira="' + esc(x.id) + '">Apagar corte</button>' : '') + '</li>').join('');
  return '<section class="pl"><h3>Pago a ' + data(p.pago) + ', ' + euro(p.precoCentimos) + '</h3>'
    + (p.extra ? '<p class="soft">Inclui ' + plural(p.extra, 'corte', 'cortes') + ' do plano anterior</p>' : '')
    + (cortes ? '<ul class="hist">' + cortes + '</ul>' : '<p class="soft">Ainda sem cortes</p>') + '</section>';
}
// Esvazia a ficha ao fechar, para a data de um cliente não passar para o seguinte.
$('dC').addEventListener('close', () => { aberto = null; $('dC').innerHTML = ''; });
$('dC').onclick = async (ev) => {
  const b = ev.target.closest('button'), id = aberto, c = dados(id);
  if (!b || !c || trancado(b)) return;
  if (b.id === 'cF') $('dC').close();
  if (b.id === 'cE') abrirNovo(id);
  if (b.id === 'cR') abrirRenovar(id);
  if (b.id === 'cG') {
    const { value: dia, min, max } = $('cDia');
    if (!dia || dia < min || dia > max) return erro('cErro', 'Escolhe uma data entre ' + data(min) + ' e ' + (max === est.hoje ? 'hoje' : data(max)) + '.');
    $('dC').close();
    registarCorte(id, dia);
  }
  const corteId = b.dataset.tira;
  if (corteId && await perguntar('Apagar este corte?', 'O cliente volta a ficar com mais um corte por usar.', 'Apagar corte')) {
    apagarCorte(id, corteId, APAGAR);
  }
  if (b.id === 'cX' && await perguntar('Apagar ' + c.nome + '?', 'Apaga o contacto e todo o histórico de cortes e pagamentos. Não dá para recuperar.', 'Apagar de vez')) {
    desfazer(id, { chave: id, existe: () => true, textos: APAGAR, aoConseguir: () => avisar('Cliente apagado.', { chave: id, id }) });
  }
};

/* DEFINIÇÕES */
$('bDef').onclick = () => {
  if (!est) return; // Ainda a abrir: a página já o diz.
  const def = est.definicoes;
  $('dPreco').value = def.precoCentimos / 100;
  $('dCortes').value = def.cortes;
  $('dPrazo').value = def.prazo;
  erro('dErro', '');
  abrir('dD');
};
$('fD').onsubmit = async (ev) => {
  ev.preventDefault();
  const precoCentimos = lerPreco($('dPreco').value), cortes = Number($('dCortes').value);
  if (precoCentimos === null) return erro('dErro', 'Escreve o preço do plano.');
  if (!Number.isInteger(cortes) || cortes < 1 || cortes > 20) return erro('dErro', 'O plano tem de ter entre 1 e 20 cortes.');
  const r = await submeter({ chave: 'definicoes', tranca: 'definicoes', janela: 'dD', idErro: 'dErro', atual: () => null, ids: null, titulo: 'Definições', reabrir: () => $('bDef').click() },
    () => escrever('PUT', '/definicoes', { precoCentimos, cortes, prazo: $('dPrazo').value }));
  if (r) avisar('Definições guardadas.');
};
$('bCsv').onclick = async () => {
  try {
    await navigator.clipboard.writeText(linhasParaFolha(est.clientes));
    $('dD').close();
    avisar('Copiado. Cola numa folha de cálculo para guardar.');
  } catch {
    erro('dErro', 'O navegador não deixou copiar.');
  }
};
document.addEventListener('click', (ev) => {
  if (ev.target.closest('[data-fechar]')) ev.target.closest('dialog').close();
});

/* ENTRAR E SAIR */
function mostrarEntrada(nota) {
  // Limpa tudo o que tenha dados de clientes, na memória e na página.
  est = null;
  sessao++;
  versao++;
  pendentes.clear();
  rascunhos.clear();
  avisos = [];
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  mostrarAvisos();
  $('dC').innerHTML = $('lista').innerHTML = $('filtros').innerHTML = $('rP').textContent = $('rT').textContent = $('aT').textContent = $('aP').textContent = '';
  $('rA').textContent = $('rR').textContent = $('rE').textContent = '–';
  filtro = 'todos';
  novo = renovar = null;
  $('velho').hidden = true;
  document.querySelectorAll('input').forEach((i) => { i.value = ''; });
  $('app').hidden = true;
  $('entrada').hidden = false;
  erro('eErro', '');
  $('eNota').textContent = nota;
  $('eNota').hidden = !nota;
}
$('fE').onsubmit = async (ev) => {
  ev.preventDefault();
  const botao = $('fE').querySelector('button');
  if (botao.disabled) return;
  if (!$('eNome').value.trim() || !$('ePass').value) return erro('eErro', 'Escreve o utilizador e a password.');
  botao.disabled = true;
  erro('eErro', '');
  try {
    await pedir('POST', '/entrar', { utilizador: $('eNome').value, password: $('ePass').value });
    $('ePass').value = '';
    $('entrada').hidden = true;
    $('app').hidden = false;
    $('vazio').hidden = false;
    $('vT').textContent = 'A abrir o registo…';
    $('vP').textContent = '';
    await carregar();
  } catch (e) {
    erro('eErro', e.incerto ? 'Sem ligação ao servidor. Vê a internet e tenta outra vez.' : e.message);
  } finally {
    botao.disabled = false;
  }
};
$('bSair').onclick = async () => {
  if (ocupados.size) return erro('dErro', 'Ainda estou a guardar. Espera um momento.');
  try {
    await pedir('POST', '/sair', {});
    mostrarEntrada('Saíste da conta.');
  } catch (e) {
    if (e.codigo !== 'sem_sessao') erro('dErro', 'Sem ligação: ainda não saíste. Tenta outra vez.');
  }
};

/* Ao voltar à página, e de 5 em 5 minutos com ela à vista: podem ter mudado o dia, os prazos e o mês. */
const atualizarSeVisivel = () => { if (!document.hidden && est && !ocupados.size) carregar(); };
document.addEventListener('visibilitychange', atualizarSeVisivel);
setInterval(atualizarSeVisivel, 300000);
carregar();
