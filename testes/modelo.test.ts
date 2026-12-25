/**
 * Modelo aleatório: um segundo programa, escrito só a partir da especificação e sem usar src/regras.ts,
 * recebe as mesmas operações que a API. Depois de cada uma compara-se o estado completo.
 *
 * MODELO_SEMENTE e MODELO_OPERACOES mudam a semente e o número de operações.
 */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { comum } from './ajudas.ts';
import { criarAmbiente, type Ambiente } from './apoio.ts';

const SEMENTES = process.env.MODELO_SEMENTE ? [Number(process.env.MODELO_SEMENTE)] : [777, 20261224, 31337];
const OPERACOES = Number(process.env.MODELO_OPERACOES ?? 2000);

interface MCorte { id: string; dia: string | null; comRenovacao: boolean }
interface MPlano { id: string; pago: string; preco: number; total: number; extra: number; cortes: MCorte[] }
interface MCliente { id: string; nome: string; tel: string | null; planos: MPlano[] }
interface Modelo { hoje: string; preco: number; cortes: number; prazo: string; clientes: MCliente[] }

/* CALENDÁRIO do modelo: feito à mão, com tabela de meses e regra da hora de verão (último domingo de março e de outubro, à 1h UTC). */
const bissexto = (a: number) => (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;
const diasDoMes = (a: number, m: number) => (m === 2 && bissexto(a) ? 29 : [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!);
const texto = (a: number, m: number, d: number) => `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const partir = (dia: string) => dia.split('-').map(Number) as [number, number, number];
function somarDia(dia: string, passo: 1 | -1): string {
  let [a, m, d] = partir(dia);
  d += passo;
  if (d < 1) { m--; if (m < 1) { m = 12; a--; } d = diasDoMes(a, m); }
  if (d > diasDoMes(a, m)) { d = 1; m++; if (m > 12) { m = 1; a++; } }
  return texto(a, m, d);
}
function fimDoPrazo(pago: string): string {
  const [a, m, d] = partir(pago), ano = m === 12 ? a + 1 : a, mes = m === 12 ? 1 : m + 1;
  return texto(ano, mes, Math.min(d, diasDoMes(ano, mes)));
}
function diaEmLisboa(instante: Date): string {
  const a = instante.getUTCFullYear();
  const ultimoDomingo = (mes: number) => { const u = new Date(Date.UTC(a, mes, 31, 1)); return u.getTime() - u.getUTCDay() * 86_400_000; };
  const verao = instante.getTime() >= ultimoDomingo(2) && instante.getTime() < ultimoDomingo(9);
  return new Date(instante.getTime() + (verao ? 3_600_000 : 0)).toISOString().slice(0, 10);
}

/* REGRAS do modelo */
const atual = (c: MCliente) => c.planos[c.planos.length - 1]!;
const sobram = (c: MCliente) => atual(c).total - atual(c).cortes.length;
const fim = (m: Modelo, c: MCliente) => (m.prazo === 'nenhum' ? null : fimDoPrazo(atual(c).pago));
const acabou = (m: Modelo, c: MCliente) => { const f = fim(m, c); return f !== null && m.hoje > f; };
const temCorteEm = (c: MCliente, dia: string) => c.planos.some((p) => p.cortes.some((k) => k.dia === dia));

function verModelo(m: Modelo) {
  const mortos = m.clientes.filter((c) => sobram(c) === 0 || acabou(m, c)).length;
  let recebido = 0;
  for (const c of m.clientes) for (const p of c.planos) if (p.pago.slice(0, 7) === m.hoje.slice(0, 7)) recebido += p.preco;
  return {
    hoje: m.hoje,
    definicoes: { precoCentimos: m.preco, cortes: m.cortes, prazo: m.prazo },
    resumo: { ativos: m.clientes.length - mortos, porRenovar: mortos, recebidoCentimos: recebido },
    clientes: m.clientes.map((c) => verMCliente(m, c)).sort((x, y) => (x.id < y.id ? -1 : 1)),
  };
}
function verMCliente(m: Modelo, c: MCliente) {
  const restam = sobram(c), expirado = acabou(m, c), renova = restam === 0 || expirado;
  return {
    id: c.id, nome: c.nome, telemovel: c.tel,
    planos: c.planos.map((p) => ({ id: p.id, pago: p.pago, precoCentimos: p.preco, total: p.total, extra: p.extra, cortes: p.cortes.map(({ id, dia }) => ({ id, dia })) })),
    saldo: {
      usados: atual(c).cortes.length, restam, fim: fim(m, c), expirado, tipo: renova ? 'renovar' : restam === 1 ? 'ultimo' : 'ativo',
      podeRenovar: m.prazo === 'perde' ? renova : true, transitam: m.prazo === 'perde' ? 0 : restam,
    },
  };
}

/** Gerador com semente (mulberry32), para se poder repetir uma falha. */
function sorteio(semente: number) {
  let s = semente >>> 0;
  const r = () => { s = (s + 0x6d2b79f5) >>> 0; let x = Math.imul(s ^ (s >>> 15), s | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32; };
  const ate = (n: number) => Math.floor(r() * n);
  return {
    ate, sim: (p: number) => r() < p, de: <T>(xs: readonly T[]): T => xs[ate(xs.length)]!,
    uuid: () => { const h = Array.from({ length: 32 }, () => ate(16).toString(16)).join(''); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20)}`; },
  };
}

let a: Ambiente, t: ReturnType<typeof comum>;
before(async () => { a = await criarAmbiente(); t = comum(a); });
after(() => a.fechar());

type Metodo = Parameters<Ambiente['pedir']>[0];
/** O que o modelo espera: aceitar (com esta mudança) ou recusar com um destes códigos. */
type Previsto = { aceita: true; fazer: () => void } | { aceita: false; codigos: string[] };
const aceitar = (fazer: () => void = () => {}): Previsto => ({ aceita: true, fazer });
const recusar = (...codigos: string[]): Previsto => ({ aceita: false, codigos });

for (const semente of SEMENTES) {
  test(`modelo aleatório: ${OPERACOES} operações, semente ${semente}`, async (contexto) => {
    const s = sorteio(semente);
    const m: Modelo = { hoje: '', preco: 5000, cortes: 4, prazo: 'nenhum', clientes: [] };
    const contas: Record<string, number> = {};
    const historico: string[] = [];
    const usadosAntes: { metodo: Metodo; url: string; corpo: any }[] = [];
    let agora = Date.UTC(2026, 11, 24, 12), entrou = 0;

    const acertarRelogio = async () => {
      a.relogio.agora = new Date(agora);
      m.hoje = diaEmLisboa(a.relogio.agora);
      if (agora - entrou > 20 * 86_400_000) { a.cookie = ''; assert.equal((await a.entrar()).estado, 200); entrou = agora; }
    };
    await a.bd.query('DELETE FROM cliente');
    await acertarRelogio();
    await t.definir('nenhum');

    const algumCliente = () => (s.sim(0.03) || !m.clientes.length ? undefined : s.de(m.clientes));
    const todosCortes = () => m.clientes.flatMap((c) => c.planos.flatMap((p) => p.cortes));
    const todosPlanos = () => m.clientes.flatMap((c) => c.planos);
    /** Um dia perto de "base": sobretudo dentro dos limites, às vezes um dia antes ou depois deles. */
    const diaEntre = (min: string, max: string) => {
      let d = s.sim(0.5) ? max : min;
      for (let i = s.ate(12); i > 0; i--) d = somarDia(d, d === max || (d > min && s.sim(0.5)) ? -1 : 1);
      if (s.sim(0.08)) d = somarDia(max, 1);
      if (s.sim(0.08)) d = somarDia(min, -1);
      return d;
    };

    function criar(): [Metodo, string, any, Previsto] {
      const usados = s.sim(0.05) ? m.cortes + 1 : s.ate(m.cortes + 1);
      const pago = s.sim(0.5) ? m.hoje : diaEntre(somarDia(m.hoje, -1), m.hoje);
      const algarismos = `9100000${String(s.ate(12)).padStart(2, '0')}`;
      const tel = s.sim(0.5) ? null : s.de([algarismos, `+351 ${algarismos}`, `00351${algarismos}`]);
      const alheio = s.sim(0.04) && todosPlanos().length > 0;
      const corpo = {
        id: s.uuid(), nome: `Cliente ${s.ate(1000)}`, telemovel: tel,
        plano: { id: alheio ? s.de(todosPlanos()).id : s.uuid(), pago, precoCentimos: s.ate(9000), cortes: Array.from({ length: usados }, () => s.uuid()) },
      };
      const telefone = tel === null ? null : `351${algarismos}`;
      const erros = [
        ...(pago > m.hoje ? ['data_no_futuro'] : []), ...(usados > m.cortes ? ['cortes_a_mais', 'pedido_invalido'] : []),
        ...(alheio ? ['id_repetido'] : []), ...(telefone && m.clientes.some((c) => c.tel === telefone) ? ['telemovel_repetido'] : []),
      ];
      return ['POST', '/api/clientes', corpo, erros.length ? recusar(...erros) : aceitar(() => {
        m.clientes.push({ id: corpo.id, nome: corpo.nome, tel: telefone, planos: [{
          id: corpo.plano.id, pago, preco: corpo.plano.precoCentimos, total: m.cortes, extra: 0,
          cortes: corpo.plano.cortes.map((id, i) => ({ id, dia: i === 0 ? pago : null, comRenovacao: true })),
        }] });
      })];
    }

    function cortar(): [Metodo, string, any, Previsto] {
      const c = algumCliente(), confirmar = s.sim(0.4);
      const dia = c && s.sim(0.6) ? diaEntre(atual(c).pago, m.hoje) : undefined;
      const alheio = s.sim(0.05) && todosCortes().length ? s.de(todosCortes()).id : undefined;
      const corpo = { id: alheio ?? s.uuid(), ...(dia && { dia }), ...(s.sim(0.8) && { confirmar }) };
      const url = `/api/clientes/${c?.id ?? s.uuid()}/cortes`;
      if (!c) return ['POST', url, corpo, recusar('cliente_inexistente')];
      const meu = c.planos.flatMap((p) => p.cortes).find((k) => k.id === corpo.id);
      if (meu) return ['POST', url, corpo, dia === undefined || dia === meu.dia ? aceitar() : recusar('id_repetido')];
      const quando = dia ?? m.hoje, limite = fim(m, c);
      const erros = [
        ...(quando > m.hoje ? ['data_no_futuro'] : []), ...(quando < atual(c).pago ? ['data_antes_do_plano'] : []),
        ...(sobram(c) === 0 ? ['plano_gasto'] : []), ...(limite && quando > limite ? ['plano_expirado'] : []),
        ...(corpo.confirmar !== true && temCorteEm(c, quando) ? ['corte_no_mesmo_dia'] : []), ...(alheio ? ['id_repetido'] : []),
      ];
      return ['POST', url, corpo, erros.length ? recusar(...erros) : aceitar(() => { atual(c).cortes.push({ id: corpo.id, dia: quando, comRenovacao: false }); })];
    }

    function renovar(): [Metodo, string, any, Previsto] {
      const c = algumCliente();
      const pago = c && s.sim(0.4) ? diaEntre(atual(c).pago, m.hoje) : m.hoje;
      const alheio = s.sim(0.04) && todosCortes().length ? s.de(todosCortes()).id : undefined;
      const corteId = alheio ?? (s.sim(0.6) ? s.uuid() : s.de([null, undefined]));
      const corpo = { id: s.uuid(), pago, precoCentimos: s.ate(9000), ...(corteId !== undefined && { corteId }), confirmar: s.sim(0.4) };
      const url = `/api/clientes/${c?.id ?? s.uuid()}/planos`;
      if (!c) return ['POST', url, corpo, recusar('cliente_inexistente')];
      const erros = [
        ...(pago > m.hoje ? ['data_no_futuro'] : []), ...(pago < atual(c).pago ? ['data_antes_do_plano'] : []),
        ...(m.prazo === 'perde' && sobram(c) > 0 && !acabou(m, c) ? ['plano_por_gastar'] : []),
        ...(m.prazo === 'perde' && sobram(c) > 0 && pago <= fim(m, c)! ? ['pagamento_no_prazo'] : []),
        ...(corteId && !corpo.confirmar && temCorteEm(c, pago) ? ['corte_no_mesmo_dia'] : []), ...(alheio ? ['id_repetido'] : []),
      ];
      return ['POST', url, corpo, erros.length ? recusar(...erros) : aceitar(() => {
        const extra = m.prazo === 'perde' ? 0 : sobram(c);
        c.planos.push({ id: corpo.id, pago, preco: corpo.precoCentimos, total: m.cortes + extra, extra, cortes: corteId ? [{ id: corteId, dia: pago, comRenovacao: true }] : [] });
      })];
    }

    function anularCorte(): [Metodo, string, any, Previsto] {
      const c = algumCliente();
      const corte = s.sim(0.85) && c ? s.de(s.sim(0.7) ? atual(c).cortes : c.planos.flatMap((p) => p.cortes)) : s.de(todosCortes());
      const alvo = corte?.id ?? s.uuid(), url = `/api/clientes/${c?.id ?? s.uuid()}/cortes/${alvo}`;
      if (!c) return ['DELETE', url, {}, recusar('cliente_inexistente')];
      if (atual(c).cortes.some((k) => k.id === alvo)) return ['DELETE', url, {}, aceitar(() => { atual(c).cortes = atual(c).cortes.filter((k) => k.id !== alvo); })];
      if (c.planos.some((p) => p.cortes.some((k) => k.id === alvo))) return ['DELETE', url, {}, recusar('plano_antigo')];
      return ['DELETE', url, {}, corte ? recusar('nao_encontrado') : aceitar()]; // Um id que não existe conta como já apagado.
    }

    function anularPlano(): [Metodo, string, any, Previsto] {
      const c = algumCliente();
      const plano = c && s.sim(0.9) ? (s.sim(0.8) ? atual(c) : s.de(c.planos)) : s.de(todosPlanos());
      const alvo = plano?.id ?? s.uuid(), url = `/api/clientes/${c?.id ?? s.uuid()}/planos/${alvo}`;
      if (!c) return ['DELETE', url, {}, recusar('cliente_inexistente')];
      if (!c.planos.some((p) => p.id === alvo)) return ['DELETE', url, {}, plano ? recusar('nao_encontrado') : aceitar()];
      const erros = [
        ...(atual(c).id !== alvo ? ['plano_antigo'] : []), ...(c.planos[0]!.id === alvo ? ['primeiro_plano'] : []),
        ...(atual(c).id === alvo && atual(c).cortes.some((k) => !k.comRenovacao) ? ['plano_com_cortes'] : []),
      ];
      return ['DELETE', url, {}, erros.length ? recusar(...erros) : aceitar(() => { c.planos.pop(); })];
    }

    function editar(): [Metodo, string, any, Previsto] {
      const c = algumCliente(), n = `9100000${String(s.ate(12)).padStart(2, '0')}`;
      const corpo = { ...(s.sim(0.5) && { nome: `  Novo   ${s.ate(1000)} ` }), telemovel: s.de([null, n, `+351${n}`]) };
      const url = `/api/clientes/${c?.id ?? s.uuid()}`;
      if (!c) return ['PATCH', url, corpo, recusar('cliente_inexistente')];
      const tel = corpo.telemovel && `351${n}`;
      if (tel && m.clientes.some((x) => x !== c && x.tel === tel)) return ['PATCH', url, corpo, recusar('telemovel_repetido')];
      return ['PATCH', url, corpo, aceitar(() => { c.tel = tel; if (corpo.nome) c.nome = corpo.nome.trim().replace(/ +/g, ' '); })];
    }

    function definir(): [Metodo, string, any, Previsto] {
      const corpo = { precoCentimos: s.ate(9000), cortes: 1 + s.ate(6), prazo: s.de(['nenhum', 'perde', 'acumula']) };
      return ['PUT', '/api/definicoes', corpo, aceitar(() => { m.preco = corpo.precoCentimos; m.cortes = corpo.cortes; m.prazo = corpo.prazo; })];
    }

    function apagar(): [Metodo, string, any, Previsto] {
      const c = algumCliente(), alvo = c?.id ?? s.uuid();
      return ['DELETE', `/api/clientes/${alvo}`, {}, aceitar(() => { m.clientes = m.clientes.filter((x) => x.id !== alvo); })];
    }

    /** Repete à letra um corte ou uma renovação que já tinha sido aceite e cujo registo continua lá como estava. */
    function repetir(): [Metodo, string, any, Previsto] | null {
      const p = s.de(usadosAntes);
      if (!p) return null;
      const c = m.clientes.find((x) => p.url.startsWith(`/api/clientes/${x.id}/`));
      const intacto = p.url.endsWith('/cortes') ? c?.planos.some((x) => x.cortes.some((k) => k.id === p.corpo.id))
        : c?.planos.some((x) => x.id === p.corpo.id && (!p.corpo.corteId || x.cortes.some((k) => k.id === p.corpo.corteId)));
      return intacto ? [p.metodo, p.url, p.corpo, aceitar()] : null;
    }

    for (let i = 0; i < OPERACOES; i++) {
      const sorte = s.ate(100);
      let nome: string, op: [Metodo, string, any, Previsto] | null = null;
      if (sorte < 14) {
        nome = 'relógio';
        agora += s.sim(0.5) ? s.ate(36) * 3_600_000 : s.sim(0.7) ? s.ate(6 * 86_400) * 1000 : (15 + s.ate(18)) * 86_400_000;
        // Às vezes encosta à meia-noite UTC ou às 23h UTC (a meia-noite do verão em Lisboa), um segundo para cada lado.
        if (s.sim(0.3)) agora = Math.ceil(agora / 86_400_000) * 86_400_000 - s.de([0, 1000, 3_600_000, 3_601_000]);
        await acertarRelogio();
      } else if (sorte < 18) { nome = 'definições'; op = definir();
      } else if (sorte < 27 && m.clientes.length < 10) { nome = 'criar'; op = criar();
      } else if (sorte < 58) { nome = 'cortar'; op = cortar();
      } else if (sorte < 74) { nome = 'renovar'; op = renovar();
      } else if (sorte < 82) { nome = 'anular corte'; op = anularCorte();
      } else if (sorte < 88) { nome = 'anular renovação'; op = anularPlano();
      } else if (sorte < 92) { nome = 'editar'; op = editar();
      } else if (sorte < 94) { nome = 'apagar cliente'; op = apagar();
      } else { nome = 'repetir'; op = repetir(); if (!op) { nome = 'cortar'; op = cortar(); } }

      let linha = `${i} ${m.hoje} ${nome}`;
      const falha = (o: string) => `semente ${semente}, operação ${i}: ${o}\nÚltimas operações:\n${historico.slice(-15).join('\n')}\n${linha}`;
      if (op) {
        const [metodo, url, corpo, previsto] = op;
        const r = await t.pedir(metodo, url, corpo);
        linha += ` ${metodo} ${url} ${JSON.stringify(corpo)} -> ${r.estado} ${r.corpo.erro ?? ''}`;
        if (previsto.aceita) {
          assert.equal(r.estado, 200, falha('o modelo aceita, a API recusou'));
          previsto.fazer();
          if (nome === 'cortar' || nome === 'renovar') usadosAntes.push({ metodo, url, corpo });
          const alvo = r.corpo.cliente?.id && m.clientes.find((c) => c.id === r.corpo.cliente.id);
          if (metodo !== 'PUT' && nome !== 'apagar cliente') assert.deepEqual(r.corpo.cliente, verMCliente(m, alvo), falha('a resposta não é o cliente atualizado'));
        } else {
          assert.ok(r.estado >= 400 && r.estado < 500, falha(`o modelo recusa (${previsto.codigos.join(', ')}), a API aceitou`));
          assert.ok(previsto.codigos.includes(r.corpo.erro), falha(`código inesperado, o modelo previa ${previsto.codigos.join(' ou ')}`));
          nome += ' (recusado)';
        }
      }
      historico.push(linha);
      contas[nome] = (contas[nome] ?? 0) + 1;
      const real = await t.estado();
      real.clientes.sort((x: any, y: any) => (x.id < y.id ? -1 : 1));
      assert.deepEqual(real, verModelo(m), falha('o estado completo é diferente'));
    }
    const { rows: [bd] } = await a.bd.query('SELECT (SELECT count(*)::int FROM cliente) AS c, (SELECT count(*)::int FROM plano) AS p, (SELECT count(*)::int FROM corte) AS k');
    assert.deepEqual(bd, { c: m.clientes.length, p: todosPlanos().length, k: todosCortes().length }, 'linhas órfãs na base de dados');
    contexto.diagnostic(`semente ${semente}, ${OPERACOES} operações, relógio até ${m.hoje}: ${JSON.stringify(contas)}`);
  });
}
