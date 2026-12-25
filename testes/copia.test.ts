import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mudarPrazo, renovar } from '../src/acoes.ts';
import * as c from '../src/copia.ts';
import { ErroApp, planoAtual } from '../src/regras.ts';
import type { Dados } from '../src/regras.ts';
import { html } from '../src/formato.ts';
import { separarDados, validarTelemoveisNovos } from '../src/validar.ts';
import { AGORA, comRui, cortar, falha, primeiro, vazio } from './apoio.ts';

const QUANDO = new Date('2026-12-24T17:39:00.000Z');

function exemplo(): Dados {
  let { dados, id } = comRui({ usados: 2 });
  dados = cortar(dados, id, '2026-12-10');
  const p = planoAtual(primeiro(dados).planos);
  return renovar(dados, id, { planoId: p.id, tipoId: 'dois', pago: '2026-12-20', valorCentimos: 2800, horaCorte: '09:00' }, AGORA, false).dados;
}

test('uma cópia volta igual', () => {
  for (const dados of [vazio(), exemplo()]) {
    assert.deepEqual(c.lerCopia(c.criarCopia(dados, QUANDO), AGORA), { criada: QUANDO.toISOString(), dados });
  }
  c.lerCopia('\uFEFF' + c.criarCopia(vazio(), QUANDO), AGORA);
  assert.deepEqual(c.contar(exemplo()), { clientes: 1, planos: 2, cortes: 4, ultimoCorte: '2026-12-20' });
});

test('ligar um prazo depois não estraga a cópia de cortes já feitos', () => {
  let { dados, id } = comRui({ pago: '2026-10-01' });
  dados = mudarPrazo(cortar(dados, id, AGORA.dia), 'perde').dados;
  c.lerCopia(c.criarCopia(dados, QUANDO), AGORA);
});

test('recusa ficheiros que não são cópias', () => {
  for (const t of ['', '{', '[]', 'null', '{"app":"outra"}', '{"app":"planos777"}', c.criarCopia(vazio(), QUANDO).slice(0, -5)]) falha(() => c.lerCopia(t, AGORA), 'ficheiro_invalido');
  falha(() => c.lerCopia('{"app":"planos777","versao":2}', AGORA), 'versao_nova');
  falha(() => c.lerCopia(' '.repeat(c.TAMANHO_MAXIMO + 1), AGORA), 'ficheiro_grande');
});

test('recusa cópias que quebram uma regra', () => {
  // Cada alteração estraga uma só coisa numa cópia boa.
  const casos: Record<string, (d: any) => void> = {
    'prazo desconhecido': (d) => { d.definicoes.prazo = 'x'; },
    'sem tipos ativos': (d) => { for (const t of d.definicoes.tipos) t.arquivado = true; },
    'tipo com 21 cortes': (d) => { d.definicoes.tipos[0].cortes = 21; },
    'preço com casas decimais': (d) => { d.definicoes.tipos[0].precoCentimos = 10.5; },
    'nome vazio': (d) => { d.clientes[0].nome = ''; },
    'nome por limpar': (d) => { d.clientes[0].nome = 'Rui  Silva'; },
    'telemóvel por normalizar': (d) => { d.clientes[0].telemovel = '912345678'; },
    'telemóvel numérico': (d) => { d.clientes[0].telemovel = 351912345678; },
    'telemóvel repetido': (d) => { d.clientes.push({ ...structuredClone(vazioCom(d)), telemovel: d.clientes[0].telemovel }); },
    'id repetido': (d) => { d.clientes[0].planos[0].cortes[1].id = d.clientes[0].id; },
    'id com HTML': (d) => { d.clientes[0].id = '"><img>'; },
    'cliente sem planos': (d) => { d.clientes[0].planos = []; },
    'tipo de plano que não existe': (d) => { d.clientes[0].planos[0].tipoId = 'nada'; },
    'valor negativo': (d) => { d.clientes[0].planos[0].valorCentimos = -1; },
    'cortes a mais': (d) => { d.clientes[0].planos[1].total = 1; d.clientes[0].planos[1].extra = 0; d.clientes[0].planos[1].cortes.push({ id: 'z', dia: '2026-12-21', hora: '10:00', inicial: false }); },
    'extra que não bate certo': (d) => { d.clientes[0].planos[1].extra = 2; d.clientes[0].planos[1].total = 4; },
    'extra no primeiro plano': (d) => { d.clientes[0].planos[0].extra = 1; d.clientes[0].planos[0].total = 5; },
    'pagamentos fora de ordem': (d) => { d.clientes[0].planos[1].pago = '2026-11-01'; },
    'pagamento no futuro': (d) => { d.clientes[0].planos[1].pago = '2027-06-01'; d.clientes[0].planos[1].cortes = []; },
    'corte antes do pagamento': (d) => { d.clientes[0].planos[1].cortes[0].dia = '2026-12-19'; },
    'corte no futuro': (d) => { d.clientes[0].planos[1].cortes[0].dia = '2026-12-26'; },
    'dia que não existe': (d) => { d.clientes[0].planos[1].cortes[0].dia = '2027-02-30'; },
    'hora que não existe': (d) => { d.clientes[0].planos[1].cortes[0].hora = '25:00'; },
    'corte normal sem hora': (d) => { d.clientes[0].planos[0].cortes[2].hora = null; },
    'corte normal sem data': (d) => { d.clientes[0].planos[0].cortes[2].dia = null; d.clientes[0].planos[0].cortes[2].hora = null; },
    'hora sem data': (d) => { d.clientes[0].planos[0].cortes[1].hora = '10:00'; },
    'renovação com dois cortes iniciais': (d) => { d.clientes[0].planos[1].cortes.push({ id: 'z', dia: '2026-12-21', hora: '10:00', inicial: true }); },
    'campo em falta': (d) => { delete d.clientes[0].planos[0].cortes[0].inicial; },
    'lista trocada por objeto': (d) => { d.clientes = {}; },
  };
  const vazioCom = (d: any) => ({ ...structuredClone(d.clientes[0]), id: 'outro', planos: [{ ...d.clientes[0].planos[0], id: 'outro-plano', cortes: [] }] });
  for (const [nome, estragar] of Object.entries(casos)) {
    const d = JSON.parse(c.criarCopia(exemplo(), QUANDO));
    estragar(d);
    assert.throws(() => c.lerCopia(JSON.stringify(d), AGORA), (e) => e instanceof ErroApp && e.codigo === 'dados_invalidos', nome);
  }
});

test('campos desconhecidos e __proto__ não passam para os dados', () => {
  const texto = c.criarCopia(exemplo(), QUANDO).replace('"nome":"Rui"', '"nome": "Rui", "__proto__": {"mau": 1}, "extraTerrestre": 2');
  const cliente = primeiro(c.lerCopia(texto, AGORA).dados);
  assert.deepEqual(Object.keys(cliente).sort(), ['id', 'nome', 'planos', 'telemovel']);
  assert.equal((cliente as any).mau, undefined);
});

test('lembrete: mais de 20 alterações ou mais de 7 dias', () => {
  const dia = (n: number) => new Date(QUANDO.getTime() + n * 86_400_000);
  let e = c.comAlteracao(c.COPIA_INICIAL, dia(0));
  assert.equal(c.deveLembrar(c.COPIA_INICIAL, dia(100)), false);
  assert.equal(c.deveLembrar(e, dia(7)), false);
  assert.equal(c.deveLembrar(e, dia(7.01)), true);
  for (let i = 0; i < 19; i++) e = c.comAlteracao(e, dia(1));
  assert.equal(c.deveLembrar(e, dia(2)), false);
  const mais = c.comAlteracao(e, dia(2));
  assert.equal(c.deveLembrar(mais, dia(2)), true);
  // A cópia foi feita com 20 alterações; a 21.ª, feita entretanto, continua por guardar.
  const feita = c.comCopiaFeita(mais, 20, dia(2).toISOString());
  assert.equal(c.porGuardar(feita), 1);
  assert.equal(feita.porGuardarDesde, dia(2).toISOString());
  assert.equal(c.porGuardar(c.comCopiaFeita(feita, 21, dia(3).toISOString())), 0);
});

test('folha de cálculo sem fórmulas', () => {
  assert.equal(c.celula('=1+1'), `"'=1+1"`);
  assert.equal(c.celula('＝1'), `"'＝1"`);
  assert.equal(c.celula('a"b;c'), '"a""b;c"');
  const linhas = c.criarFolha(exemplo()).split('\r\n');
  assert.equal(linhas[1], '"Rui";"912 345 678";"Cortes";"2026-12-01";"50,00";"4";"3";"2026-12-01 sem hora, sem data, 2026-12-10 10:00"');
});

test('html escapa tudo o que não é Html', () => {
  assert.equal(html`<b title="${'"><script>'}">${html`<i>${"'&"}</i>`}${['<', html`<br>`]}${null}${false}${0}</b>`.texto,
    '<b title="&#34;&#62;&#60;script&#62;"><i>&#39;&#38;</i>&#60;<br>0</b>');
});

test('um registo estragado não estraga os outros, e o ficheiro reparado restaura-se', () => {
  const bom = exemplo();
  const outro = structuredClone(primeiro(bom)) as any; // ids e telemóvel repetidos
  const bruto = { definicoes: bom.definicoes, clientes: [{ id: 'x', nome: 'Meio', planos: [] }, null, ...bom.clientes, outro] };
  const { dados, comProblema } = separarDados(bruto);
  assert.deepEqual(dados, bom);
  assert.deepEqual(comProblema.map((p) => [p.nome, p.bruto]), [['Cliente Meio', bruto.clientes[0]], ['Cliente n.º 2', null], ['Cliente Rui', outro]]);

  const ficheiro = JSON.parse(c.criarCopiaPorReparar(bruto, QUANDO));
  assert.deepEqual(ficheiro.clientes, bruto.clientes, 'vai tudo, tal como está');
  assert.throws(() => c.lerCopia(JSON.stringify(ficheiro), AGORA), /Cliente Meio.*Cliente n\.º 2.*Cliente Rui/);
  ficheiro.clientes.splice(0, 2);
  ficheiro.clientes.pop();
  assert.deepEqual(c.lerCopia(JSON.stringify(ficheiro), AGORA).dados, bom);
});

test('limites da cópia: clientes, planos e data em que foi feita', () => {
  const d = exemplo();
  const base = JSON.parse(c.criarCopia(d, QUANDO));
  const p = { ...base.clientes[0].planos[0], cortes: [], extra: 0, total: 4 };
  const com = (planos: number) => JSON.stringify({ ...base, clientes: [{ ...base.clientes[0], planos: Array.from({ length: planos }, (_, i) => ({ ...p, id: `p${i}` })) }] });
  c.lerCopia(com(300), AGORA);
  falha(() => c.lerCopia(com(301), AGORA), 'dados_invalidos');
  const clientes = Array.from({ length: 3001 }, (_, i) => ({ ...base.clientes[0], id: `c${i}`, telemovel: null, planos: [{ ...p, id: `p${i}` }] }));
  falha(() => c.lerCopia(JSON.stringify({ ...base, clientes }), AGORA), 'clientes_a_mais');
  for (const criada of ['1999-01-01T00:00:00.000Z', '2026-02-30T10:00:00.000Z', '2026-12-24T17:39:00Z']) falha(() => c.lerCopia(JSON.stringify({ ...base, criada }), AGORA), 'ficheiro_invalido');
});

test('um número novo não pode ser o de um cliente com problema', () => {
  const antes = exemplo().clientes;
  const mau = (telemovel: unknown) => [{ nome: 'Cliente Mau', motivo: '', bruto: { telemovel } }];
  validarTelemoveisNovos(antes, antes, mau('351912345678')); // já o tinha: não é novo
  falha(() => validarTelemoveisNovos([], antes, mau('351912345678')), 'telemovel_repetido');
  falha(() => validarTelemoveisNovos([], antes, mau(' 912 345 678')), 'telemovel_repetido');
  for (const x of [null, {}, 'abc', '967654321']) validarTelemoveisNovos([], antes, mau(x));
});
