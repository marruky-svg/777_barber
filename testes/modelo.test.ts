/**
 * Um modelo independente da especificação contra as ações verdadeiras, com milhares de operações ao acaso (semente fixa).
 * O modelo não usa nada de src/: os dias são números, os cortes são uma lista única e o calendário tem contas próprias.
 * Depois de cada operação comparam-se aceites e recusas, saldos, calendário e totais. De vez em quando, cópia e restauro.
 *
 * Mais operações ou outra semente: OPERACOES=500000 SEMENTE=7 node --test testes/modelo.test.ts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as a from '../src/acoes.ts';
import { cortesSemData, diasDoMes, totais } from '../src/calendario.ts';
import { criarCopia, lerCopia } from '../src/copia.ts';
import * as r from '../src/regras.ts';
import type { Cliente, Dados, Prazo } from '../src/regras.ts';
import { vazio } from './apoio.ts';

const OPERACOES = Number(process.env.OPERACOES ?? 15_000);
const SEMENTES = process.env.SEMENTE ? [Number(process.env.SEMENTE)] : [777, 2026, 31];

// Calendário próprio: dia 0 é 1 de janeiro de 2000

const bissexto = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const diasNoMes = (y: number, mes: number) => (mes === 2 ? (bissexto(y) ? 29 : 28) : [4, 6, 9, 11].includes(mes) ? 30 : 31);
const TEXTO: string[] = [];
const NUMERO = new Map<string, number>();
for (let y = 2000; y < 2070; y++) for (let mes = 1; mes <= 12; mes++) for (let d = 1; d <= diasNoMes(y, mes); d++) {
  const t = `${y}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  NUMERO.set(t, TEXTO.length);
  TEXTO.push(t);
}
const texto = (dia: number) => TEXTO[dia] as string;
const hora = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const mesDe = (dia: number) => texto(dia).slice(0, 7);
function fimDoPrazo(pago: number): number {
  const [y, mes, d] = texto(pago).split('-').map(Number) as [number, number, number];
  const [y2, m2] = mes === 12 ? [y + 1, 1] : [y, mes + 1];
  return NUMERO.get(`${y2}-${String(m2).padStart(2, '0')}-${String(Math.min(d, diasNoMes(y2, m2))).padStart(2, '0')}`) as number;
}

// Modelo

interface MCorte { id: string; plano: number; dia: number | null; min: number | null; meio: boolean; comRenovacao: boolean }
interface MPlano { id: string; nome: string; valor: number; pago: number; direito: number; vieram: number }
interface MCliente { nome: string; tel: string | null; planos: MPlano[]; cortes: MCorte[] }
interface MTipo { nome: string; preco: number; n: number; arquivado: boolean }
interface Modelo { prazo: Prazo; tipos: Map<string, MTipo>; clientes: Map<string, MCliente> }

const ultimoPlano = (c: MCliente) => c.planos.length - 1;
const doPlano = (c: MCliente, p: number) => c.cortes.filter((x) => x.plano === p);

function contas(c: MCliente, prazo: Prazo, hoje: number) {
  const p = c.planos[ultimoPlano(c)] as MPlano;
  const usados = doPlano(c, ultimoPlano(c)).length;
  const restam = p.direito + p.vieram - usados;
  const fim = prazo === 'nenhum' ? null : fimDoPrazo(p.pago);
  const expirado = fim !== null && hoje > fim;
  return { usados, restam, fim, expirado, podeRenovar: prazo !== 'perde' || restam === 0 || expirado, transitam: prazo === 'perde' ? 0 : restam };
}

const haNoDia = (c: MCliente, dia: number, menos?: MCorte) => c.cortes.some((x) => x.dia === dia && x !== menos);

/** Números ao acaso, sempre os mesmos para a mesma semente (mulberry32). */
function acaso(semente: number) {
  let s = semente >>> 0;
  const n = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const ate = (max: number) => Math.floor(n() * max);
  return { n, ate, entre: (x: number, y: number) => x + ate(y - x + 1), um: <T>(l: readonly T[]) => l[ate(l.length)] as T, sim: (p: number) => n() < p };
}

/** Congela o que ainda não estava congelado: uma ação que altere os dados que recebeu rebenta logo. */
function congelar<T>(x: T): T {
  if (typeof x === 'object' && x !== null && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x)) congelar(v);
  }
  return x;
}

function comparar(mod: Modelo, dados: Dados, hoje: number, meses: string[], onde: string): void {
  assert.equal(dados.clientes.length, mod.clientes.size, `${onde}: número de clientes`);
  let semData = 0, ativos = 0, renovar = 0;
  for (const real of dados.clientes) {
    const c = mod.clientes.get(real.id) as MCliente;
    assert.ok(c, onde);
    const k = contas(c, mod.prazo, hoje);
    const s = r.saldo(real.planos, mod.prazo, texto(hoje));
    assert.deepEqual(
      [real.nome, real.telemovel, s.usados, s.restam, s.fim, s.expirado, s.podeRenovar, s.transitam, s.tipo === 'renovar'],
      [c.nome, c.tel, k.usados, k.restam, k.fim === null ? null : texto(k.fim), k.expirado, k.podeRenovar, k.transitam, k.restam === 0 || k.expirado],
      `${onde}: saldo de ${c.nome}`,
    );
    if (k.restam === 0 || k.expirado) renovar++; else ativos++;
    for (const x of c.cortes) if (x.dia === null) semData++;
    assert.deepEqual(real.planos.map((p) => [p.id, p.tipoNome, p.valorCentimos, p.pago, p.total, p.extra, p.cortes.length]),
      c.planos.map((p, i) => [p.id, p.nome, p.valor, texto(p.pago), p.direito + p.vieram, p.vieram, doPlano(c, i).length]), `${onde}: planos de ${c.nome}`);
  }
  assert.equal(cortesSemData(dados.clientes), semData, `${onde}: cortes sem data`);

  const recebido = new Map<string, number>();
  for (const c of mod.clientes.values()) for (const p of c.planos) recebido.set(mesDe(p.pago), (recebido.get(mesDe(p.pago)) ?? 0) + p.valor);
  assert.deepEqual(r.resumo(dados.clientes, mod.prazo, texto(hoje)), { ativos, porRenovar: renovar, recebidoCentimos: recebido.get(mesDe(hoje)) ?? 0 }, `${onde}: resumo`);

  for (const mes of meses) {
    const esperado = new Map<string, { cortes: string[]; pagos: string[] }>();
    const no = (dia: number) => {
      const t = texto(dia);
      if (!esperado.has(t)) esperado.set(t, { cortes: [], pagos: [] });
      return esperado.get(t) as { cortes: string[]; pagos: string[] };
    };
    let nCortes = 0, nPagos = 0;
    for (const [id, c] of mod.clientes) {
      for (const x of c.cortes) if (x.dia !== null && mesDe(x.dia) === mes) { nCortes++; no(x.dia).cortes.push(`${x.min === null ? '' : hora(x.min)} ${id} ${x.id}`); }
      c.planos.forEach((p, i) => { if (mesDe(p.pago) === mes) { nPagos++; no(p.pago).pagos.push(`${id} ${p.valor} ${i > 0}`); } });
    }
    const dias = diasDoMes(dados.clientes, mes);
    assert.deepEqual(totais(dias), { cortes: nCortes, pagamentos: nPagos, recebidoCentimos: recebido.get(mes) ?? 0 }, `${onde}: totais de ${mes}`);
    assert.deepEqual([...dias.keys()].sort(), [...esperado.keys()].sort(), `${onde}: dias com registos em ${mes}`);
    for (const [dia, d] of dias) {
      const e = esperado.get(dia) as { cortes: string[]; pagos: string[] };
      const obtidos = d.cortes.map((x) => `${x.corte.hora ?? ''} ${x.cliente.id} ${x.corte.id}`);
      assert.deepEqual([...obtidos].sort(), e.cortes.sort(), `${onde}: cortes de ${dia}`);
      const horas = d.cortes.map((x) => x.corte.hora ?? '');
      assert.deepEqual(horas, [...horas].sort(), `${onde}: ${dia} por hora`);
      assert.deepEqual(d.pagamentos.map((x) => `${x.cliente.id} ${x.plano.valorCentimos} ${x.renovacao}`).sort(), e.pagos.sort(), `${onde}: pagamentos de ${dia}`);
      for (const x of d.cortes) {
        // "2.º de 4": quantos cortes deste plano foram feitos antes. Só se sabe ao certo com data e hora em todos.
        const c = mod.clientes.get(x.cliente.id) as MCliente;
        const irmaos = doPlano(c, x.cliente.planos.indexOf(x.plano));
        const eu = irmaos.find((y) => y.id === x.corte.id) as MCorte;
        assert.ok(x.ordem >= 1 && x.ordem <= irmaos.length && irmaos.length <= x.plano.total, `${onde}: ordem`);
        if (irmaos.every((y) => y.min !== null)) {
          const quando = (y: MCorte) => (y.dia as number) * 1440 + (y.min as number);
          const antes = irmaos.filter((y) => quando(y) < quando(eu)).length;
          const iguais = irmaos.filter((y) => quando(y) === quando(eu)).length;
          assert.ok(x.ordem > antes && x.ordem <= antes + iguais, `${onde}: ${x.ordem}.º, com ${antes} antes`);
        }
      }
    }
  }
}

function correr(semente: number): Record<string, [number, number]> {
  const z = acaso(semente);
  let dados = congelar(vazio());
  const mod: Modelo = {
    prazo: 'nenhum',
    tipos: new Map([['cortes', { nome: 'Cortes', preco: 5000, n: 4, arquivado: false }], ['dois', { nome: 'Dois cortes', preco: 2800, n: 2, arquivado: false }]]),
    clientes: new Map(),
  };
  let dia = NUMERO.get('2027-12-30') as number;
  let min = 600;
  let nomes = 0;
  const contagem: Record<string, [number, number]> = {};
  /** Avisos com botão Anular ainda à vista: o cliente antes e depois da ação, na app e no modelo. */
  const avisos: { antes?: Cliente; depois: Cliente; mAntes?: MCliente; mDepois: string }[] = [];
  const agora = () => ({ dia: texto(dia), hora: hora(min) });

  for (let passo = 1; passo <= OPERACOES; passo++) {
    // O tempo avança aos saltos. De vez em quando alguém atrasa o relógio.
    if (z.sim(0.5)) { min += z.ate(400); if (min >= 1440) { min -= 1440; dia++; } }
    if (z.sim(0.12)) dia += z.ate(12);
    if (z.sim(0.03)) min = z.um([0, 1439]);
    if (z.sim(0.004)) dia -= z.ate(40);
    if (dia > (NUMERO.get('2068-01-01') as number)) dia = NUMERO.get('2027-12-30') as number;

    const id = mod.clientes.size ? z.um([...mod.clientes.keys()]) : 'ninguem';
    const c = mod.clientes.get(id);
    const plano = c?.planos[ultimoPlano(c)];
    const confirmar = z.sim(0.4);
    let op = z.um(['criar', 'agora', 'agora', 'agora', 'esquecido', 'esquecido', 'corrigir', 'corrigir', 'pagamento', 'pagamento', 'apagarCorte', 'renovar', 'renovar', 'renovar',
      'anularRenovacao', 'anularAviso', 'editar', 'tipo', 'arquivar', 'prazo', 'apagarCliente'] as const);
    if (op === 'prazo' && !z.sim(0.2)) op = 'agora';
    if (op === 'apagarCliente' && !(mod.clientes.size > 9 || z.sim(0.1))) op = 'renovar';
    if (op === 'criar' && mod.clientes.size > 10) op = 'agora';

    let previsto = false;
    let acao: () => a.Resultado;
    let aplicar: (res: a.Resultado) => void;
    const temTel = (tel: string | null, menos?: string) => tel !== null && [...mod.clientes].some(([k, x]) => k !== menos && x.tel === tel);
    /** Um dia perto dos limites: pagamento, fim do prazo e hoje. */
    const perto = () => z.um([plano?.pago ?? dia, plano ? fimDoPrazo(plano.pago) : dia, dia, z.entre(Math.min(plano?.pago ?? dia, dia), dia)]) + z.um([0, 0, 0, -1, 1]);

    switch (op) {
      case 'criar': {
        const nome = `C${++nomes}`;
        const tel = z.sim(0.3) ? null : `3519100000${String(z.ate(14)).padStart(2, '0')}`;
        const tipoId = z.um([...mod.tipos.keys()]);
        const t = mod.tipos.get(tipoId) as MTipo;
        const pago = dia - z.um([0, 0, 0, z.ate(45), -1]);
        const usados = z.sim(0.5) ? 1 : z.ate(t.n + 2);
        const valor = z.ate(10_000);
        previsto = !t.arquivado && pago <= dia && usados <= t.n && !temTel(tel);
        acao = () => a.criarCliente(dados, { nome, telemovel: tel && z.sim(0.5) ? tel.slice(3) : tel, tipoId, pago: texto(pago), valorCentimos: valor, usados }, agora());
        aplicar = (res) => {
          const real = res.cliente as Cliente;
          const p = real.planos[0] as r.Plano;
          mod.clientes.set(real.id, {
            nome, tel, planos: [{ id: p.id, nome: t.nome, valor, pago, direito: t.n, vieram: 0 }],
            cortes: p.cortes.map((x, i) => ({ id: x.id, plano: 0, dia: i ? null : pago, min: i === 0 && usados === 1 && pago === dia ? min : null, meio: true, comRenovacao: false })),
          });
        };
        break;
      }
      case 'agora': case 'esquecido': {
        const d = op === 'agora' ? dia : perto();
        const h = op === 'agora' ? min : z.um([0, 1439, min, Math.min(1439, min + 1), z.ate(1440)]);
        if (c && plano) {
          const k = contas(c, mod.prazo, dia);
          previsto = (d < dia || (d === dia && h <= min)) && d >= plano.pago && k.restam > 0 && (k.fim === null || d <= k.fim) && (confirmar || !haNoDia(c, d));
        }
        acao = () => a.registarCorte(dados, id, { dia: texto(d), hora: hora(h) }, agora(), confirmar);
        aplicar = (res) => {
          const novo = res.cliente?.planos.at(-1)?.cortes.at(-1) as r.Corte;
          c?.cortes.push({ id: novo.id, plano: ultimoPlano(c), dia: d, min: h, meio: false, comRenovacao: false });
        };
        break;
      }
      case 'corrigir': {
        const x = c?.cortes.length ? z.um(c.cortes) : undefined;
        const d = z.sim(0.2) ? x?.dia ?? perto() : perto();
        const h = z.sim(0.25) ? null : z.um([0, 1439, min, z.ate(1440)]);
        if (c && x) {
          const p = c.planos[x.plano] as MPlano;
          const mudaDia = d !== x.dia;
          previsto = (h !== null || x.meio) && (d < dia || (d === dia && (h === null || h <= min))) && d >= p.pago
            && (!mudaDia || confirmar || !haNoDia(c, d, x));
        }
        acao = () => a.corrigirCorte(dados, id, x?.id ?? 'nada', texto(d), h === null ? null : hora(h), agora(), confirmar);
        aplicar = () => { if (x) { x.dia = d; x.min = h; } };
        break;
      }
      case 'pagamento': {
        const i = c ? z.ate(c.planos.length) : 0;
        const p = c?.planos[i];
        const datados = c ? doPlano(c, i).filter((x) => x.dia !== null) : [];
        const d = z.sim(0.2) ? p?.pago ?? dia : z.um([p?.pago ?? dia, c?.planos[i - 1]?.pago ?? dia, c?.planos[i + 1]?.pago ?? dia, datados[0]?.dia ?? dia, perto()]) + z.um([0, 0, -1, 1]);
        const valor = z.ate(10_000);
        // O corte sem hora do dia do pagamento, de quem já ia a meio, anda com ele.
        const andam = datados.filter((x) => x.meio && x.min === null && x.dia === p?.pago);
        if (c && p) {
          previsto = d === p.pago || (d <= dia && d >= (c.planos[i - 1]?.pago ?? 0) && d <= (c.planos[i + 1]?.pago ?? Infinity)
            && !(mod.prazo === 'perde' && i > 0 && doPlano(c, i - 1).length < (c.planos[i - 1] as MPlano).direito + (c.planos[i - 1] as MPlano).vieram && d <= fimDoPrazo((c.planos[i - 1] as MPlano).pago))
            && datados.every((x) => andam.includes(x) || d <= (x.dia as number)) && (confirmar || andam.every((x) => !haNoDia(c, d, x))));
        }
        acao = () => a.corrigirPagamento(dados, id, p?.id ?? 'nada', texto(d), valor, agora(), confirmar);
        aplicar = () => { if (p) { p.pago = d; p.valor = valor; for (const x of andam) x.dia = d; } };
        break;
      }
      case 'apagarCorte': {
        const x = c?.cortes.length ? z.um(c.cortes) : undefined;
        previsto = !!c && !!x && x.plano === ultimoPlano(c);
        acao = () => a.apagarCorte(dados, id, x?.id ?? 'nada');
        aplicar = () => { c?.cortes.splice(c.cortes.indexOf(x as MCorte), 1); };
        break;
      }
      case 'renovar': {
        const tipoId = z.um([...mod.tipos.keys()]);
        const t = mod.tipos.get(tipoId) as MTipo;
        const pago = z.sim(0.5) ? dia : perto();
        const h = z.sim(0.3) ? null : pago === dia ? min : z.ate(1440);
        const planoId = z.sim(0.05) ? 'outro' : plano?.id ?? 'nada';
        const valor = z.ate(10_000);
        const k = c ? contas(c, mod.prazo, dia) : undefined;
        if (c && plano && k) {
          previsto = planoId === plano.id && !t.arquivado && pago <= dia && pago >= plano.pago && k.podeRenovar
            && !(mod.prazo === 'perde' && k.restam > 0 && pago <= fimDoPrazo(plano.pago))
            && (h === null || ((pago < dia || h <= min) && (confirmar || !haNoDia(c, pago))));
        }
        acao = () => a.renovar(dados, id, { planoId, tipoId, pago: texto(pago), valorCentimos: valor, horaCorte: h === null ? null : hora(h) }, agora(), confirmar);
        aplicar = (res) => {
          const p = res.cliente?.planos.at(-1) as r.Plano;
          c?.planos.push({ id: p.id, nome: t.nome, valor, pago, direito: t.n, vieram: k?.transitam ?? 0 });
          if (h !== null) c?.cortes.push({ id: p.cortes[0]?.id as string, plano: ultimoPlano(c), dia: pago, min: h, meio: false, comRenovacao: true });
        };
        break;
      }
      case 'anularRenovacao': {
        const planoId = z.sim(0.1) ? c?.planos[0]?.id ?? 'nada' : plano?.id ?? 'nada';
        previsto = !!c && !!plano && c.planos.length > 1 && planoId === plano.id && doPlano(c, ultimoPlano(c)).every((x) => x.comRenovacao);
        acao = () => a.anularRenovacao(dados, id, planoId);
        aplicar = () => { if (c) { c.cortes = c.cortes.filter((x) => x.plano !== ultimoPlano(c)); c.planos.pop(); } };
        break;
      }
      case 'anularAviso': {
        const av = avisos.length ? z.um(avisos) : undefined;
        if (!av) continue;
        const atual = mod.clientes.get(av.depois.id);
        // Só se nada mudou no cliente desde a ação, e se ninguém ficou entretanto com o telemóvel antigo.
        previsto = JSON.stringify(atual) === av.mDepois && !(av.mAntes && temTel(av.mAntes.tel, av.depois.id));
        acao = () => a.reporCliente(dados, av.antes, av.depois);
        aplicar = () => { if (av.mAntes) mod.clientes.set(av.depois.id, structuredClone(av.mAntes)); else mod.clientes.delete(av.depois.id); };
        break;
      }
      case 'editar': {
        const nome = `C${++nomes}`;
        const tel = z.sim(0.3) ? null : `3519100000${String(z.ate(14)).padStart(2, '0')}`;
        previsto = !!c && !temTel(tel, id);
        acao = () => a.editarCliente(dados, id, `  ${nome} `, tel && `+${tel}`);
        aplicar = () => { if (c) { c.nome = nome; c.tel = tel; } };
        break;
      }
      case 'tipo': {
        const novo = mod.tipos.size < 5 && z.sim(0.3);
        const tipoId = novo ? null : z.um([...mod.tipos.keys()]);
        const nome = `T${z.ate(8)}`;
        const n = z.sim(0.8) ? z.entre(1, 5) : z.um([0, 1, 20, 21]);
        const preco = z.ate(10_000);
        const arquivado = tipoId !== null && (mod.tipos.get(tipoId) as MTipo).arquivado;
        previsto = n >= 1 && n <= 20 && (arquivado || ![...mod.tipos].some(([k, t]) => k !== tipoId && !t.arquivado && t.nome === nome));
        acao = () => a.guardarTipo(dados, tipoId, nome, preco, n);
        aplicar = (res) => { mod.tipos.set(tipoId ?? res.dados.definicoes.tipos.at(-1)?.id as string, { nome, preco, n, arquivado }); };
        break;
      }
      case 'arquivar': {
        const tipoId = z.um([...mod.tipos.keys()]);
        const t = mod.tipos.get(tipoId) as MTipo;
        const para = z.sim(0.5);
        const ativos = [...mod.tipos].filter(([k, x]) => (k === tipoId ? !para : !x.arquivado));
        previsto = ativos.length > 0 && new Set(ativos.map(([, x]) => x.nome)).size === ativos.length;
        acao = () => a.arquivarTipo(dados, tipoId, para);
        aplicar = () => { t.arquivado = para; };
        break;
      }
      case 'prazo': {
        const prazo = z.um(['nenhum', 'perde', 'acumula'] as const);
        previsto = true;
        acao = () => a.mudarPrazo(dados, prazo);
        aplicar = () => { mod.prazo = prazo; };
        break;
      }
      case 'apagarCliente':
        previsto = !!c;
        acao = () => a.apagarCliente(dados, id);
        aplicar = () => { mod.clientes.delete(id); };
        break;
    }

    const onde = `semente ${semente}, passo ${passo}, ${op}, ${texto(dia)} ${hora(min)}, prazo ${mod.prazo}`;
    let res: a.Resultado | null = null;
    let erro = '';
    try { res = acao(); } catch (e) {
      if (!(e instanceof r.ErroApp)) throw new Error(onde, { cause: e });
      erro = `${e.codigo}: ${e.message}`;
    }
    assert.equal(res !== null, previsto, `${onde}: a app ${res ? 'aceitou' : `recusou (${erro})`}`);
    const n = contagem[op] ??= [0, 0];
    n[res ? 0 : 1]++;
    if (res) {
      const alvo = res.cliente?.id;
      const mAntes = alvo ? structuredClone(mod.clientes.get(alvo)) : undefined;
      const antes = dados.clientes.find((x) => x.id === alvo);
      aplicar(res);
      dados = congelar(res.dados);
      if (alvo && res.cliente && op !== 'anularAviso') {
        avisos.push({ antes, depois: res.cliente, mAntes, mDepois: JSON.stringify(mod.clientes.get(alvo)) });
        if (avisos.length > 12) avisos.shift();
      }
    }
    comparar(mod, dados, dia, [mesDe(dia), mesDe(z.entre(Math.max(0, dia - 300), dia))], onde);

    if (passo % 25 === 0) {
      // Com o relógio atrasado mais de um dia, a própria cópia tem datas no futuro e tem de ser recusada.
      const futuro = [...mod.clientes.values()].some((x) => x.planos.some((p) => p.pago > dia + 1) || x.cortes.some((y) => y.dia !== null && y.dia > dia + 1));
      const copia = criarCopia(dados, new Date(Date.UTC(2030, 0, 1)));
      if (futuro) assert.throws(() => lerCopia(copia, agora()), r.ErroApp, onde);
      else {
        const lida = congelar(lerCopia(copia, agora()).dados);
        assert.deepEqual(lida, dados, `${onde}: a cópia não voltou igual`);
        dados = lida; // continua com os dados restaurados
      }
      const c2 = contagem.copia ??= [0, 0];
      c2[futuro ? 1 : 0]++;
    }
  }
  return contagem;
}

for (const semente of SEMENTES) {
  test(`${OPERACOES} operações ao acaso, semente ${semente}`, (t) => {
    const contagem = correr(semente);
    for (const [op, [aceites, recusadas]] of Object.entries(contagem)) {
      t.diagnostic(`${op}: ${aceites} aceites, ${recusadas} recusadas`);
      assert.ok(aceites > 20, `${op} quase não foi exercitada`);
    }
  });
}
