/**
 * Ficheiros de cópia estragados ao acaso (semente fixa). Para cada um só há dois resultados aceitáveis: um ErroApp,
 * ou dados que passam em `quebras`, uma leitura independente das regras, e que são exatamente os do ficheiro.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as a from '../src/acoes.ts';
import { criarCopia, criarFolha, lerCopia } from '../src/copia.ts';
import { ErroApp } from '../src/regras.ts';
import type { Dados, Momento } from '../src/regras.ts';
import { vazio } from './apoio.ts';

const AGORA: Momento = { dia: '2026-12-24', hora: '17:39' };
const QUANDO = new Date('2026-12-24T17:39:00.000Z');

let s = 4242;
const acaso = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) / 2 ** 24; };
const ate = (n: number) => Math.floor(acaso() * n);
const um = <T>(l: readonly T[]) => l[ate(l.length)] as T;

/** Quatro clientes que passam por tudo: a meio, sem data, renovado com sobras, renovado sem cortar, arquivado. */
function rico(): Dados {
  let d = a.guardarTipo(vazio(), null, 'Corte e barba', 3750, 3).dados;
  const novo = (nome: string, telemovel: string | null, tipoId: string, pago: string, usados: number) => {
    const x = a.criarCliente(d, { nome, telemovel, tipoId, pago, valorCentimos: 5000, usados }, AGORA);
    d = x.dados;
    return x.cliente?.id as string;
  };
  const cortar = (id: string, dia: string, hora: string) => { d = a.registarCorte(d, id, { dia, hora }, AGORA, false).dados; };
  const renovar = (id: string, pago: string, horaCorte: string | null) => {
    const planoId = d.clientes.find((c) => c.id === id)?.planos.at(-1)?.id as string;
    d = a.renovar(d, id, { planoId, tipoId: 'cortes', pago, valorCentimos: 4500, horaCorte }, AGORA, false).dados;
  };
  const rui = novo('Rui Ávila', '912345678', 'cortes', '2026-09-30', 3);
  cortar(rui, '2026-10-15', '00:00');
  renovar(rui, '2026-10-31', '23:59');
  cortar(rui, '2026-11-15', '10:00');
  renovar(rui, '2026-11-30', null);
  const ze = novo('Zé <b>', null, 'dois', '2026-12-24', 1);
  novo('=1+1', '+34612345678', 'dois', '2026-12-01', 2);
  novo('Ana "Nita"', '967654321', 'cortes', '2026-12-10', 0);
  renovar(ze, '2026-12-24', null);
  return a.mudarPrazo(a.arquivarTipo(d, 'dois', true).dados, 'acumula').dados;
}
const BASE = rico();
const TEXTO = criarCopia(BASE, QUANDO);

/** As regras lidas da especificação, sem usar nada de src/. Devolve o que está mal. */
function quebras(d: any): string[] {
  const mal: string[] = [];
  const exige = (b: unknown, m: string) => { if (!b) mal.push(m); };
  const eDia = (x: unknown) => {
    const p = typeof x === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(x);
    if (!p) return false;
    const [y, m, n] = [Number(p[1]), Number(p[2]), Number(p[3])];
    const fev = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
    return m >= 1 && m <= 12 && n >= 1 && n <= ([31, fev, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] as number);
  };
  const eHora = (x: unknown) => typeof x === 'string' && x.length === 5 && /^\d\d:\d\d$/.test(x) && Number(x.slice(0, 2)) < 24 && Number(x.slice(3)) < 60;
  const centimos = (x: unknown) => Number.isInteger(x) && (x as number) >= 0;
  const inteiro = (x: unknown, min: number, max: number) => Number.isInteger(x) && (x as number) >= min && (x as number) <= max;
  const nome = (x: unknown) => typeof x === 'string' && x.trim() !== '' && x.trim() === x;
  const ids: string[] = [];
  const tels: string[] = [];
  const AMANHA = '2026-12-25'; // folga de um dia por causa dos fusos, documentada em validar.ts

  exige(['nenhum', 'perde', 'acumula'].includes(d.definicoes.prazo), 'prazo');
  exige(d.definicoes.tipos.some((t: any) => !t.arquivado), 'sem tipos ativos');
  for (const t of d.definicoes.tipos) {
    ids.push(t.id);
    exige(nome(t.nome), 'nome do tipo'); exige(centimos(t.precoCentimos), 'preço'); exige(inteiro(t.cortes, 1, 20), 'cortes do tipo');
    exige(typeof t.arquivado === 'boolean', 'arquivado');
  }
  for (const c of d.clientes) {
    ids.push(c.id);
    exige(nome(c.nome), 'nome');
    exige(c.telemovel === null || /^\d{10,15}$/.test(c.telemovel), 'telemóvel');
    if (c.telemovel) tels.push(c.telemovel);
    exige(c.planos.length > 0, 'sem planos');
    c.planos.forEach((p: any, i: number) => {
      ids.push(p.id);
      const antes = c.planos[i - 1];
      exige(d.definicoes.tipos.some((t: any) => t.id === p.tipoId), 'tipo do plano');
      exige(eDia(p.pago) && p.pago <= AMANHA, 'pagamento'); exige(!antes || p.pago >= antes.pago, 'ordem'); exige(centimos(p.valorCentimos), 'valor');
      exige(inteiro(p.total - p.extra, 1, 20) && inteiro(p.extra, 0, 1e6), 'cortes do plano');
      exige(p.extra === 0 || (antes && p.extra === antes.total - antes.cortes.length), 'extra');
      exige(p.cortes.length <= p.total, 'cortes a mais');
      for (const x of p.cortes) {
        ids.push(x.id);
        const meio = x.inicial === true && i === 0;
        exige(typeof x.inicial === 'boolean', 'inicial');
        exige(x.dia === null ? meio && x.hora === null : eDia(x.dia) && x.dia >= p.pago && x.dia <= AMANHA, 'dia do corte');
        exige(x.hora === null ? meio : eHora(x.hora), 'hora do corte');
      }
    });
  }
  exige(new Set(ids).size === ids.length && ids.every((x) => typeof x === 'string' && x), 'ids');
  exige(new Set(tels).size === tels.length, 'telemóvel repetido');
  return mal;
}

const conta = { recusados: 0, aceites: 0 };

/** Tudo o que está em `lido` tem de estar igual no ficheiro: aceitar nunca pode ser "arranjar" em silêncio. */
function contido(lido: any, original: any, onde: string): void {
  if (typeof lido !== 'object' || lido === null) return assert.ok(Object.is(lido, original), `${onde}: ${lido} no lugar de ${original}`);
  if (Array.isArray(lido)) assert.equal(lido.length, original.length, onde);
  for (const k of Object.keys(lido)) contido(lido[k], original[k], `${onde}.${k}`);
}

function experimentar(texto: string, descricao: string): boolean {
  let lida;
  try { lida = lerCopia(texto, AGORA); } catch (e) {
    assert.ok(e instanceof ErroApp, `${descricao}: rebentou com ${e}`);
    assert.ok(e.message.length > 5 && !/undefined|\[object|NaN/.test(e.message), `${descricao}: mensagem "${e.message}"`);
    conta.recusados++;
    return false;
  }
  assert.deepEqual(quebras(lida.dados), [], `${descricao}: aceite apesar de quebrar uma regra`);
  contido(lida.dados, JSON.parse(texto.replace(/^\uFEFF/, '')), descricao);
  // O que se aceita tem de servir: volta a fazer cópia, exporta e deixa registar cortes.
  assert.deepEqual(lerCopia(criarCopia(lida.dados, QUANDO), AGORA).dados, lida.dados, descricao);
  criarFolha(lida.dados);
  conta.aceites++;
  return true;
}

test('a cópia de partida é boa e passa na leitura independente', () => {
  assert.deepEqual(quebras(BASE), []);
  assert.ok(experimentar(TEXTO, 'base'));
  assert.deepEqual(lerCopia(TEXTO, AGORA).dados, BASE);
});

test('ficheiro cortado em qualquer sítio é recusado', () => {
  for (let i = 0; i < TEXTO.length; i += 7) assert.equal(experimentar(TEXTO.slice(0, i), `cortado em ${i}`), false, `cortado em ${i}`);
  assert.equal(experimentar(TEXTO.slice(0, -1), 'sem o último carácter'), false);
});

test('3000 ficheiros com caracteres trocados, tirados, repetidos ou acrescentados', () => {
  const lixo = ['\0', '"', '{', '}', '[', ']', ',', ':', '0', '9', '-', 'é', '\uD800', '\u202E', 'null', 'true', '1e999', '\\u0000', ' '];
  for (let i = 0; i < 3000; i++) {
    let t = TEXTO;
    for (let n = 1 + ate(3); n > 0; n--) {
      const p = ate(t.length);
      const tam = 1 + ate(um([1, 4, 200]));
      t = um([
        () => t.slice(0, p) + um(lixo) + t.slice(p + 1), () => t.slice(0, p) + t.slice(p + tam),
        () => t.slice(0, p) + t.slice(p, p + tam) + t.slice(p), () => t.slice(0, p) + um(lixo) + t.slice(p),
        () => t.slice(0, p) + String.fromCharCode(t.charCodeAt(p) ^ (1 << ate(7))) + t.slice(p + 1),
      ])();
    }
    experimentar(t, `texto ${i}`);
  }
});

type Sitio = { pai: any; chave: string | number; caminho: string };
function sitios(x: any, caminho = ''): Sitio[] {
  if (typeof x !== 'object' || x === null) return [];
  return Object.keys(x).flatMap((k) => [{ pai: x, chave: k, caminho: `${caminho}.${k}` }, ...sitios(x[k], `${caminho}.${k}`)]);
}

test('6000 ficheiros JSON válidos com valores trocados, tirados, repetidos ou mudados de sítio', () => {
  const valores: unknown[] = [null, true, false, 0, -1, 1, 2, 4, 5, 20, 21, 1.5, 1e21, 999_999, 1_000_000, 2 ** 53, '', ' ', 'x', '=cmd()', '<img src=x onerror=alert(1)>',
    '__proto__', 'constructor', '2026-12-24', '2026-12-25', '2026-12-26', '2026-02-29', '2026-02-31', '2026-13-01', '1999-12-31', '0000-00-00', '2026-12-24\n', '9999-12-31',
    '00:00', '23:59', '24:00', '12:60', '9:00', '12:00\n', '٠١:٠٠', 'cortes', 'dois', '351912345678', '912345678', '+351912345678', '0351912345678', 'a'.repeat(5000), [], {}, [[]], [null], { length: 1 }];
  for (let i = 0; i < 6000; i++) {
    const d = JSON.parse(TEXTO);
    const feito: string[] = [];
    for (let n = 1 + ate(2); n > 0; n--) {
      const todos = sitios(d);
      const x = um(todos);
      const y = um(todos);
      feito.push(um([
        () => { const v = um(valores); x.pai[x.chave] = structuredClone(v); return `${x.caminho} = ${String(JSON.stringify(v)).slice(0, 40)}`; },
        () => { if (Array.isArray(x.pai)) x.pai.splice(Number(x.chave), 1); else delete x.pai[x.chave]; return `sem ${x.caminho}`; },
        () => { x.pai[x.chave] = structuredClone(y.pai[y.chave]); return `${x.caminho} = ${y.caminho}`; },
        () => { if (Array.isArray(x.pai)) x.pai.push(structuredClone(x.pai[Number(x.chave)])); return `${x.caminho} repetido`; },
        () => { if (typeof x.pai[x.chave] === 'number') x.pai[x.chave] += um([-1, 1, 0.5]); return `${x.caminho} mais ou menos`; },
      ])());
    }
    experimentar(JSON.stringify(d), feito.join(' e '));
  }
});

test('cada regra quebrada, em todos os sítios onde se pode quebrar, é recusada', () => {
  // Para cada nome de campo, valores que quebram sempre uma regra, estejam onde estiverem.
  const maus: Record<string, unknown[]> = {
    id: ['', ' ', 'a b', '<b>', 7, null, 'cortes'], nome: ['', '  ', ' x', 'a\u200Bb', 'a'.repeat(81), 3, null], telemovel: ['912345678', '+351912345678', '', 'abc', 1],
    pago: ['2026-12-26', '2026-02-30', '', null, '2026-12-24T00:00', 20261224], valorCentimos: [-1, 0.5, '50', null, 1e9], precoCentimos: [-1, 0.5, '50', null],
    total: [0, -1, 1.5, '4', null, 50], extra: [-1, 1.5, '0', null, 50], dia: ['2026-12-26', '2026-02-30', '2000-01-01', '', 0], hora: ['24:00', '12:60', '1:00', '', 0, '12:00:00'],
    inicial: [0, 1, 'true', null], arquivado: [0, 'false', null], tipoId: ['nada', '', null, 0, '__proto__'], tipoNome: ['', null, 'a'.repeat(41)], prazo: ['', 'Perde', null, 0], versao: [0, 2, '1', null], app: ['', 'outra', null],
    criada: ['', 'ontem', '2026-12-24', null, 0], tipos: [[], {}, null], clientes: [{}, null, 'x'], planos: [[], {}, null], cortes: [{}, null, 'x', 0, 21],
  };
  let n = 0;
  for (const { caminho, chave } of sitios(JSON.parse(TEXTO))) {
    for (const v of maus[chave] ?? []) {
      const d = JSON.parse(TEXTO);
      const x = sitios(d).find((y) => y.caminho === caminho) as Sitio;
      if (JSON.stringify(x.pai[chave]) === JSON.stringify(v)) continue;
      x.pai[chave] = v;
      assert.equal(experimentar(JSON.stringify(d), `${caminho} = ${JSON.stringify(v)?.slice(0, 30)}`), false, `${caminho} = ${JSON.stringify(v)?.slice(0, 30)} foi aceite`);
      n++;
    }
  }
  assert.ok(n > 300, String(n));
});

test('campos em falta são sempre recusados', () => {
  for (const { caminho, pai, chave } of sitios(JSON.parse(TEXTO))) {
    if (Array.isArray(pai)) continue;
    const d = JSON.parse(TEXTO);
    delete (sitios(d).find((y) => y.caminho === caminho) as Sitio).pai[chave];
    assert.equal(experimentar(JSON.stringify(d), `sem ${caminho}`), false, `sem ${caminho} foi aceite`);
  }
});

test('ficheiros esquisitos: aninhados até ao fundo, chaves repetidas, enormes', () => {
  for (const [nome, t] of Object.entries({
    fundo: '['.repeat(200_000) + ']'.repeat(200_000), fundoDentro: TEXTO.replace('"clientes":[', `"clientes":[${'['.repeat(50_000)}${']'.repeat(50_000)},`),
    numero: '1', texto: '"planos777"', verdadeiro: 'true', html: '<html></html>', binario: '\0\u0001\uFFFD', duasCopias: TEXTO + TEXTO, bomRepetido: `\uFEFF\uFEFF${TEXTO}`,
    proto: `{"__proto__":${TEXTO}}`,
  })) assert.equal(experimentar(t, nome), false, nome);
  // Muitos clientes: tem de acabar depressa e voltar igual.
  let d = vazio();
  const clientes = Array.from({ length: 3000 }, (_, i) => ({ ...(BASE.clientes[0] as any), id: `c${i}`, nome: `C${i}`, telemovel: String(351_910_000_000 + i), planos: [{ id: `p${i}`, tipoId: 'cortes', tipoNome: 'Cortes', pago: '2026-12-01', valorCentimos: 1, total: 4, extra: 0, cortes: [] }] }));
  d = { ...d, clientes };
  assert.deepEqual(lerCopia(criarCopia(d, QUANDO), AGORA).dados, d);
});

test('restaurar não aceita datas no futuro (há um dia de folga, para fusos)', () => {
  for (const [dia, aceite] of [['2026-12-25', true], ['2026-12-26', false]] as const) {
    const d = JSON.parse(TEXTO);
    d.clientes[3].planos[0].cortes = [{ id: 'z', dia, hora: '10:00', inicial: false }];
    assert.equal(experimentar(JSON.stringify(d), dia), aceite, dia);
  }
});

test('os dois resultados foram mesmo exercitados', (t) => {
  t.diagnostic(`${conta.recusados} recusados, ${conta.aceites} aceites`);
  assert.ok(conta.recusados > 5000 && conta.aceites > 300);
});
