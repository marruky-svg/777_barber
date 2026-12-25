"""Cenários difíceis no Chrome, sobre dist/: toques duplos, duas janelas, meia-noite, relógio e fuso, app morta a meio,
armazenamento a falhar, sem rede, versão nova, restauro e só teclado. A 390 e a 320 px.

Uso: npm run build && python3 testes/ecra_cenarios.py [parte do nome de um cenário]   (LARGURA=390 para só uma)
Cada cenário começa do zero e corre mesmo que o anterior falhe. No fim diz quantos passaram.
"""
import datetime as dt
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import traceback
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

RAIZ = Path(__file__).resolve().parent.parent
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
ARGUMENTOS = ['--disable-background-networking', '--disable-component-update', '--disable-sync']
FUSO = 'Europe/Lisbon'
AGORA = dt.datetime(2027, 3, 17, 15, 30, tzinfo=dt.timezone.utc)  # quarta-feira; em Lisboa também são 15:30
HOJE = '2027-03-17'
CENARIOS = []


def cenario(f):
    CENARIOS.append(f)
    return f


class Servidor:
    """Servido numa subpasta, como no GitHub Pages. `pasta` é uma cópia de dist/ só deste cenário."""

    def __init__(self):
        self.base = Path(tempfile.mkdtemp(prefix='cenario-', dir=os.environ.get('TMPDIR')))
        self.pasta = self.base / 'dist'
        shutil.copytree(RAIZ / 'dist', self.pasta)
        with socket.socket() as s:
            s.bind(('127.0.0.1', 0))
            self.porta = s.getsockname()[1]
        self.url = f'http://localhost:{self.porta}/planos/'
        self.processo = None
        self.ligar()

    def ligar(self):
        self.processo = subprocess.Popen(['node', RAIZ / 'scripts/servir.mjs', str(self.porta)],
                                         env={**os.environ, 'PASTA': str(self.pasta)}, stdout=subprocess.PIPE)
        self.processo.stdout.readline()

    def desligar(self):
        if self.processo:
            self.processo.terminate()
            self.processo.wait()
            self.processo = None

    def fechar(self):
        self.desligar()
        shutil.rmtree(self.base, ignore_errors=True)


class Mesa:
    """Um navegador, um servidor e a largura do ecrã."""

    def __init__(self, pw, navegador, largura):
        self.pw, self.navegador, self.largura = pw, navegador, largura
        self.servidor = Servidor()
        self.contextos = []
        self.erros = []

    def opcoes(self, **mais):
        return {'viewport': {'width': self.largura, 'height': 780}, 'locale': 'pt-PT', 'timezone_id': FUSO, 'accept_downloads': True, **mais}

    def vigiar(self, contexto):
        contexto.set_default_timeout(6000)
        contexto.on('weberror', lambda e: self.erros.append(str(e.error)))
        self.contextos.append(contexto)
        return contexto

    def contexto(self, relogio=AGORA, **mais):
        c = self.vigiar(self.navegador.new_context(**self.opcoes(**mais)))
        if relogio:
            c.clock.install(time=relogio)
        return c

    def abrir(self, contexto=None, ancora=''):
        p = (contexto or self.contexto()).new_page()
        p.goto(self.servidor.url + ancora)
        expect(p.locator('#separadores')).to_be_visible()
        return p

    def persistente(self, perfil):
        return self.vigiar(self.pw.chromium.launch_persistent_context(perfil, executable_path=CHROME, args=ARGUMENTOS, **self.opcoes()))

    def fechar(self):
        for c in self.contextos:
            try:
                c.close()
            except Exception:
                pass  # o cenário já o fechou ou matou
        self.servidor.fechar()


# Dados

def corte(n, dia, hora='10:00', inicial=False):
    return {'id': n, 'dia': dia, 'hora': hora, 'inicial': inicial}


def plano(n, pago, cortes=(), total=4, extra=0, valor=5000, tipo='cortes', nome='Cortes'):
    return {'id': n, 'tipoId': tipo, 'tipoNome': nome, 'pago': pago, 'valorCentimos': valor, 'total': total, 'extra': extra, 'cortes': list(cortes)}


def pessoa(n, nome, planos, telemovel=None):
    return {'id': n, 'nome': nome, 'telemovel': telemovel, 'planos': planos}


def copia(clientes, prazo='nenhum', tipos=None):
    return {'app': 'planos777', 'versao': 1, 'criada': '2027-03-01T10:00:00.000Z',
            'definicoes': {'prazo': prazo, 'tipos': tipos or [
                {'id': 'cortes', 'nome': 'Cortes', 'precoCentimos': 5000, 'cortes': 4, 'arquivado': False},
                {'id': 'barba', 'nome': 'Corte e barba', 'precoCentimos': 3750, 'cortes': 2, 'arquivado': False}]},
            'clientes': clientes}


LER = """() => new Promise((ok, mal) => { const r = indexedDB.open('planos777'); r.onerror = () => mal(r.error); r.onsuccess = () => {
  const b = r.result, t = b.transaction(['clientes', 'geral']), c = t.objectStore('clientes').getAll(),
    d = t.objectStore('geral').get('definicoes'), e = t.objectStore('geral').get('copia');
  t.oncomplete = () => { b.close(); ok({ clientes: c.result, definicoes: d.result, copia: e.result }); }; }; })"""


def guardado(p):
    """O que está mesmo na base de dados, lido por fora da app."""
    return p.evaluate(LER)


def cliente(p, nome):
    return next(c for c in guardado(p)['clientes'] if c['nome'] == nome)


def n_cortes(p, nome):
    return sum(len(x['cortes']) for x in cliente(p, nome)['planos'])


def escolher_ficheiro(p, texto):
    if '#definicoes' not in p.url:
        p.evaluate("location.hash = '#definicoes'")
    with p.expect_file_chooser() as f:
        p.get_by_role('button', name='Restaurar uma cópia').click()
    f.value.set_files({'name': 'copia.json', 'mimeType': 'application/json', 'buffer': texto.encode()})


def confirmar(p, botao):
    p.wait_for_timeout(500)  # os botões de confirmação ignoram, de propósito, um toque imediato
    p.get_by_role('button', name=botao, exact=True).click()


def carregar(p, clientes, **mais):
    escolher_ficheiro(p, json.dumps(copia(clientes, **mais)))
    confirmar(p, 'Substituir tudo')
    aviso(p, 'Cópia restaurada')
    p.get_by_role('button', name='Fechar aviso').click()
    expect(p.locator('#barra')).to_be_visible()


def aviso(p, texto):
    expect(p.locator('#aviso')).to_contain_text(texto)


def cartao(p, nome):
    return p.locator('article', has=p.get_by_role('link', name=nome, exact=True))


def ir(p, ancora):
    p.evaluate('a => { location.hash = a }', ancora)


def novo(p, nome, **campos):
    p.get_by_role('button', name='Novo cliente').click()
    d = p.locator('dialog')
    d.get_by_label('Nome').fill(nome)
    if 'pago' in campos:
        d.get_by_label('Pagou em').fill(campos['pago'])
    if 'telemovel' in campos:
        d.get_by_label('Telemóvel').fill(campos['telemovel'])
    if 'usados' in campos:
        d.get_by_label('Cortes já usados').select_option(campos['usados'])
    return d


def guardar_novo(p, nome, **campos):
    d = novo(p, nome, **campos)
    d.get_by_role('button', name='Guardar cliente').click()
    expect(d).to_have_count(0)


def dois_toques(p, alvo, pausa=120):
    """Dois toques seguidos no mesmo ponto do ecrã, esteja lá o que estiver no segundo."""
    alvo.scroll_into_view_if_needed()
    caixa = alvo.bounding_box()
    x, y = caixa['x'] + caixa['width'] / 2, caixa['y'] + caixa['height'] / 2
    p.mouse.click(x, y)
    p.wait_for_timeout(pausa)
    p.mouse.click(x, y)
    p.wait_for_timeout(300)


MES = 'janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro'.split()


def calendario_igual_as_fichas(p):
    """Percorre o calendário e as fichas no ecrã e compara, corte a corte. Devolve quantos cortes comparou."""
    base = guardado(p)
    dias = {c['dia'] for x in base['clientes'] for y in x['planos'] for c in y['cortes'] if c['dia']} | {y['pago'] for x in base['clientes'] for y in x['planos']}
    fichas, sem_data = [], 0
    for c in base['clientes']:
        ir(p, f"#cliente/{c['id']}")
        expect(p.get_by_role('heading', name=c['nome'], exact=True)).to_be_visible()
        for li in p.locator('.hist li').all():
            texto = li.inner_text()
            hora = li.locator('.hora').inner_text()
            d = re.search(r'(\d+) de (\w+)(?: de (\d{4}))?', texto)
            ordem = re.search(r'(\d+)\.º corte', texto)[1]
            if not d:
                assert 'Data não registada' in texto, texto
                sem_data += 1
                continue
            fichas.append((f"{d[3] or HOJE[:4]}-{MES.index(d[2]) + 1:02}-{int(d[1]):02}", hora, c['nome'], ordem))
    ir(p, '#calendario')
    vistos, somas = [], {}
    p.get_by_role('button', name='Hoje', exact=True).click()
    for mes in sorted({d[:7] for d in dias} | {HOJE[:7]}, reverse=True):
        while p.locator(f'[data-dia="{mes}-01"]').count() == 0:
            p.get_by_role('button', name='Mês anterior').click()
        na_grelha = 0
        for d in sorted(x for x in dias if x.startswith(mes)):
            casa = p.locator(f'[data-dia="{d}"]')
            casa.click()
            linhas = p.locator('.dia ol li').all()
            assert int(casa.locator('b').inner_text() or 0) == len(linhas), f'{d}: a grelha e o detalhe não batem certo'
            na_grelha += len(linhas)
            for li in linhas:
                vistos.append((d, li.locator('.hora').inner_text(), li.get_by_role('link').inner_text(), re.search(r'(\d+)\.º de', li.inner_text())[1]))
        esperado = sum(1 for x in fichas if x[0].startswith(mes))
        assert na_grelha == esperado
        total = p.locator('.resumo p').first.inner_text()
        assert re.match(rf'{esperado}\b', total), f'{mes}: total "{total}", esperava {esperado}'
        recebido = sum(y['valorCentimos'] for x in base['clientes'] for y in x['planos'] if y['pago'].startswith(mes))
        texto = re.sub(r'\D', '', p.locator('.resumo p').last.inner_text())
        assert texto in (str(recebido), str(recebido // 100)), f'{mes}: recebido {texto}, esperava {recebido}'
        somas[mes] = esperado
    assert sorted(vistos) == sorted(fichas), f'calendário {sorted(vistos)}\nfichas {sorted(fichas)}'
    if sem_data:
        expect(p.locator('.calendario')).to_contain_text(f'{sem_data} corte')
    return len(vistos)


# Cenários

@cenario
def percurso_principal_e_calendario_igual_as_fichas(m):
    p = m.abrir()
    guardar_novo(p, 'Rui Silva', telemovel='912345678')
    aviso(p, 'Restam 3 cortes')
    guardar_novo(p, 'Tiago', pago='2027-01-31', usados='3')
    cartao(p, 'Tiago').get_by_role('button', name='Registar corte').click()
    aviso(p, 'Era o último')
    p.get_by_role('link', name='Tiago').click()
    p.wait_for_timeout(500)  # a ficha acabou de abrir debaixo do mesmo sítio
    p.get_by_role('button', name='Renovar').click()
    p.locator('dialog').get_by_label('Pagou em').fill('2027-03-01')
    p.locator('dialog').get_by_label('Hora do corte').fill('23:59')
    p.get_by_role('button', name='Confirmar pagamento').click()
    aviso(p, 'renovado')
    p.get_by_role('button', name='Corte esquecido').click()
    p.locator('dialog').get_by_label('Dia').fill('2027-03-10')
    p.locator('dialog').get_by_label('Hora').fill('00:00')
    p.locator('dialog').get_by_role('button', name='Registar corte').click()
    aviso(p, '10 de março às 00:00')
    # Pôr data num corte que não a tinha
    p.get_by_role('button', name=re.compile('Corrigir 2.º corte, Data')).click()
    p.locator('dialog').get_by_label('Dia').fill('2027-02-28')
    p.get_by_role('button', name='Guardar correção').click()
    aviso(p, 'Corte corrigido')
    assert calendario_igual_as_fichas(p) == 6
    # Apagar um corte e voltar a comparar
    ir(p, '#clientes')
    p.get_by_role('link', name='Tiago').click()
    p.get_by_role('button', name=re.compile('Corrigir 2.º corte, 10 de março')).click()
    p.get_by_role('button', name='Apagar este corte').click()
    confirmar(p, 'Apagar corte')
    aviso(p, 'Corte apagado')
    assert calendario_igual_as_fichas(p) == 5


@cenario
def calendario_igual_as_fichas_com_muitos_dados(m):
    p = m.abrir()
    carregar(p, [
        pessoa('a', 'Abel', [plano('a1', '2026-12-31', [corte('a11', '2026-12-31', None, True), corte('a12', None, None, True), corte('a13', '2027-01-31', '23:59'), corte('a14', '2027-02-28', '00:00')]),
                             plano('a2', '2027-02-28', [corte('a21', '2027-02-28', '00:01', True), corte('a22', '2027-03-17', '15:30')], valor=4550)]),
        pessoa('b', 'Berto', [plano('b1', '2027-03-01', [], valor=1), plano('b2', '2027-03-01', [corte('b21', '2027-03-01', '09:00', True)], total=8, extra=4)]),
        pessoa('c', 'Carlos', [plano('c1', '2027-01-31', [corte(f'c1{i}', '2027-01-31', f'1{i}:00') for i in range(4)])]),
    ])
    assert calendario_igual_as_fichas(p) == 10


@cenario
def ultimo_corte_no_cartao_e_o_mais_recente(m):
    p = m.abrir()
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-02-01', [corte('a11', '2027-02-01'), corte('a12', '2027-02-10')]),
                                      plano('a2', '2027-03-01', [corte('a21', '2027-03-01', '10:00', True)], total=6, extra=2)])])
    p.get_by_role('link', name='Abel').click()
    p.get_by_role('button', name=re.compile('Corrigir 2.º corte, 10 de fevereiro')).click()
    p.locator('dialog').get_by_label('Dia').fill('2027-03-15')
    p.get_by_role('button', name='Guardar correção').click()
    aviso(p, 'Corte corrigido')
    ir(p, '#clientes')
    expect(cartao(p, 'Abel')).to_contain_text('Último: 15 de março às 10:00')


@cenario
def toque_duplo_em_registar_corte(m):
    p = m.abrir()
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01')])])
    for pausa in (0, 60, 250):
        antes = n_cortes(p, 'Abel')
        dois_toques(p, cartao(p, 'Abel').get_by_role('button', name='Registar corte'), pausa)
        assert n_cortes(p, 'Abel') == 1, f'pausa {pausa}: {antes} antes, {n_cortes(p, "Abel")} depois'
        if p.locator('dialog').count():
            p.get_by_role('button', name='Cancelar').click()


@cenario
def toque_duplo_em_guardar_cliente(m):
    p = m.abrir()
    d = novo(p, 'Rui')
    dois_toques(p, d.get_by_role('button', name='Guardar cliente'), 0)
    expect(d).to_have_count(0)
    base = guardado(p)
    assert [c['nome'] for c in base['clientes']] == ['Rui'] and base['copia']['alteracoes'] == 1, base


@cenario
def toque_duplo_com_filtro_nao_regista_no_cliente_seguinte(m):
    """Com o filtro "Resta 1", o cliente sai da lista e o cartão seguinte sobe para debaixo do dedo."""
    p = m.abrir()
    tres = lambda n: [corte(f'{n}{i}', f'2027-03-0{i}') for i in (1, 2, 3)]
    carregar(p, [pessoa(n, nome, [plano(f'{n}p', '2027-03-01', tres(n))]) for n, nome in (('a', 'Abel'), ('b', 'Berto'), ('c', 'Carlos'))])
    p.get_by_role('button', name='Resta 1').click()
    dois_toques(p, cartao(p, 'Abel').get_by_role('button', name='Registar corte'))
    assert n_cortes(p, 'Abel') == 4
    assert n_cortes(p, 'Berto') == 3, 'o segundo toque registou um corte ao Berto, que não cortou'


@cenario
def toque_duplo_ao_confirmar_nao_regista_no_cartao_de_baixo(m):
    """O botão desaparece ao primeiro toque. O segundo não pode registar um corte no cartão que ficou debaixo do dedo."""
    p = m.abrir()
    for botao, cortes in (('Sim, são dois', [corte('k1', HOJE, '09:00')]),
                                         ('Confirmar pagamento', [corte(f'k{j}', f'2027-03-0{j}') for j in (1, 2, 3, 4)])):
        carregar(p, [pessoa(f'c{k}', f'Cliente {k:02}', [plano(f'p{k}', '2027-03-01', cortes if k == 6 else [])]) for k in range(14)])
        abrir = lambda: p.evaluate("document.querySelector('article [data-id=c6]').click()")
        abrir()
        meio = lambda c: c['y'] + c['height'] / 2
        y = meio(p.get_by_role('button', name=botao).bounding_box())
        p.get_by_role('button', name='Cancelar').click()
        # Põe o botão do cartão seguinte exatamente por baixo do botão de confirmar.
        p.evaluate('d => scrollBy(0, d)', meio(cartao(p, 'Cliente 07').get_by_role('button').bounding_box()) - y)
        p.wait_for_timeout(100)
        assert abs(meio(cartao(p, 'Cliente 07').get_by_role('button').bounding_box()) - y) < 25, 'a preparação falhou'
        abrir()
        p.wait_for_timeout(500)
        dois_toques(p, p.get_by_role('button', name=botao), 200)
        base = guardado(p)
        assert n_cortes(p, 'Cliente 06') == len(cortes) + 1
        assert not [c['nome'] for c in base['clientes'] if c['id'] != 'c6' and c['planos'][0]['cortes']]
        ir(p, '#clientes')


@cenario
def toque_duplo_nao_abre_o_whatsapp(m):
    """O aviso aparece em baixo com "Enviar saldo". Se o botão tocado estava ali, o segundo toque não pode abrir outra app."""
    p = m.abrir()
    # Conta as aberturas sem sair da app.
    p.evaluate("""() => { window.abertas = 0; document.addEventListener('click', e => {
      if (e.target.closest('a[target=_blank]')) { e.preventDefault(); window.abertas++; } }, true); }""")
    carregar(p, [pessoa(f'c{k}', f'Cliente {k:02}', [plano(f'p{k}', '2027-03-01')], f'35191000000{k}') for k in range(8)])
    b = cartao(p, 'Cliente 03').get_by_role('button', name='Registar corte')
    cartao(p, 'Cliente 00').get_by_role('button', name='Registar corte').click()
    link = p.locator('#aviso').get_by_role('link', name='Enviar saldo')
    c = link.bounding_box()
    p.get_by_role('button', name='Fechar aviso').click()
    x, y = c['x'] + c['width'] / 2, c['y'] + c['height'] / 2
    p.evaluate('d => scrollBy(0, d)', b.bounding_box()['y'] + 28 - y)
    p.wait_for_timeout(100)
    p.mouse.click(x, y)
    p.wait_for_timeout(200)
    p.mouse.click(x, y)
    p.wait_for_timeout(400)
    assert n_cortes(p, 'Cliente 03') == 1, 'a preparação falhou'
    assert p.evaluate('window.abertas') == 0, 'o segundo toque abriu o WhatsApp'


@cenario
def anular_com_toque_duplo_so_anula_uma_vez(m):
    p = m.abrir()
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01', [corte('a11', '2027-03-02')])])])
    cartao(p, 'Abel').get_by_role('button', name='Registar corte').click()
    aviso(p, 'registado')
    p.wait_for_timeout(500)
    dois_toques(p, p.get_by_role('button', name='Anular', exact=True))
    aviso(p, 'Anulado')
    assert n_cortes(p, 'Abel') == 1


@cenario
def duas_janelas_ao_mesmo_tempo(m):
    c = m.contexto()
    p, q = m.abrir(c), m.abrir(c)
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01', [corte('a11', '2027-03-02')])]), pessoa('b', 'Berto', [plano('b1', '2027-03-01')])])
    expect(cartao(q, 'Abel')).to_be_visible()
    # Registar o mesmo corte nas duas: a segunda pergunta.
    for x in (p, q):
        x.evaluate("setTimeout(() => document.querySelector('[data-acao=corte][data-id=a]').click(), 0)")
    q.wait_for_timeout(500)
    assert n_cortes(p, 'Abel') == 2, 'dois cortes iguais'
    assert p.locator('dialog').count() + q.locator('dialog').count() == 1
    for x in (p, q):
        if x.locator('dialog').count():
            x.get_by_role('button', name='Cancelar').click()
    for x in (p, q):
        expect(cartao(x, 'Abel')).to_contain_text('Restam 2 cortes')
    # Trinta alterações intercaladas nas duas: nenhuma se perde.
    antes = guardado(p)['copia']['alteracoes']
    for i in range(15):
        for x, letra in ((p, 'P'), (q, 'Q')):
            guardar_novo(x, f'{letra}{i:02}')
    base = guardado(p)
    assert len(base['clientes']) == 32 and base['copia']['alteracoes'] == antes + 30, base['copia']
    # Renovar nas duas com o formulário já aberto: só uma vale.
    for x in (p, q):
        ir(x, '#cliente/b')
        x.get_by_role('button', name='Renovar já').click()
    p.get_by_role('button', name='Confirmar pagamento').click()
    aviso(p, 'renovado')
    q.get_by_role('button', name='Confirmar pagamento').click()
    expect(q.locator('dialog [role=alert]')).to_contain_text('mudou entretanto')
    assert len(cliente(p, 'Berto')['planos']) == 2


@cenario
def duas_janelas_anular_nao_desfaz_o_que_a_outra_fez(m):
    c = m.contexto()
    p, q = m.abrir(c), m.abrir(c)
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01')])])
    cartao(p, 'Abel').get_by_role('button', name='Registar corte').click()
    aviso(p, 'registado')
    q.wait_for_timeout(500)
    cartao(q, 'Abel').get_by_role('button', name='Registar corte').click()
    confirmar(q, 'Sim, são dois')
    aviso(q, 'registado')
    p.get_by_role('button', name='Anular', exact=True).click()
    aviso(p, 'Não anulei nada')
    assert n_cortes(p, 'Abel') == 2


@cenario
def duas_janelas_editar_so_o_nome_nao_repoe_o_telemovel_antigo(m):
    c = m.contexto()
    p, q = m.abrir(c), m.abrir(c)
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01')], '351912345678')])
    expect(cartao(q, 'Abel')).to_be_visible()
    for x in (p, q):
        ir(x, '#cliente/a')
        x.get_by_role('button', name='Editar nome ou telemóvel').click()
    q.locator('dialog').get_by_label('Telemóvel').fill('967654321')
    q.get_by_role('button', name='Guardar', exact=True).click()
    aviso(q, 'guardados')
    p.locator('dialog').get_by_label('Nome').fill('Abel Costa')
    p.get_by_role('button', name='Guardar', exact=True).click()
    p.wait_for_timeout(400)
    final = guardado(p)['clientes'][0]
    # Vale recusar com um aviso ou juntar as duas alterações. Não vale perder uma calado.
    assert final['telemovel'] == '351967654321', f'perdeu-se o telemóvel novo: {final["nome"]}, {final["telemovel"]}'


@cenario
def duas_janelas_editar_um_tipo_que_a_outra_ja_nao_tem(m):
    c = m.contexto()
    p, q = m.abrir(c), m.abrir(c, '#definicoes')
    q.get_by_role('button', name='Editar Cortes').click()
    carregar(p, [], tipos=[{'id': 'outro', 'nome': 'Outro', 'precoCentimos': 1000, 'cortes': 1, 'arquivado': False}])
    q.locator('dialog').get_by_label('Preço').fill('60')
    q.get_by_role('button', name='Guardar', exact=True).click()
    q.wait_for_timeout(400)
    tipos = [(t['nome'], t['precoCentimos']) for t in guardado(q)['definicoes']['tipos']]
    disse = q.locator('#aviso').inner_text()
    assert ('Cortes', 6000) in tipos or 'guardado' not in disse, f'disse "{disse.splitlines()[0]}", mas estão guardados {tipos}'


@cenario
def meia_noite_com_a_app_aberta(m):
    p = m.abrir(m.contexto(dt.datetime(2027, 3, 31, 22, 58, 30, tzinfo=dt.timezone.utc)))  # 23:58:30 em Lisboa
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01', [corte('a11', '2027-03-31', '12:00')])]),
                 pessoa('b', 'Berto', [plano('b1', '2027-02-28')])], prazo='nenhum')
    expect(cartao(p, 'Abel')).to_contain_text('Último: hoje às 12:00')
    expect(p.locator('.resumo p').last).to_contain_text(re.compile(r'^50\s€'))
    p.clock.run_for(120_000)
    expect(cartao(p, 'Abel')).to_contain_text('Último: ontem às 12:00')
    expect(p.locator('.resumo p').last).to_contain_text(re.compile(r'^0\s€'))
    ir(p, '#calendario')
    expect(p.locator('[data-dia="2027-04-01"]')).to_have_attribute('aria-label', re.compile('hoje'))
    ir(p, '#clientes')
    cartao(p, 'Abel').get_by_role('button', name='Registar corte').click()
    aviso(p, 'registado')
    assert cliente(p, 'Abel')['planos'][0]['cortes'][-1]['dia'] == '2027-04-01'


@cenario
def meia_noite_com_o_calendario_aberto(m):
    p = m.abrir(m.contexto(dt.datetime(2027, 3, 31, 22, 58, 30, tzinfo=dt.timezone.utc)), '#calendario')
    expect(p.locator('.mes h2')).to_contain_text('Março')
    p.clock.run_for(120_000)
    expect(p.locator('.mes h2')).to_contain_text('Abril')
    expect(p.locator('.e-hoje')).to_have_attribute('data-dia', '2027-04-01')


@cenario
def meia_noite_com_o_prazo_a_acabar(m):
    p = m.abrir(m.contexto(dt.datetime(2027, 3, 28, 22, 58, 30, tzinfo=dt.timezone.utc)))
    carregar(p, [pessoa('b', 'Berto', [plano('b1', '2027-02-28')])], prazo='perde')
    expect(cartao(p, 'Berto')).to_contain_text('Restam 4 cortes')
    p.clock.run_for(120_000)
    expect(cartao(p, 'Berto')).to_contain_text('Acabou o prazo')
    expect(cartao(p, 'Berto').get_by_role('button', name='Renovar')).to_be_visible()


@cenario
def meia_noite_com_a_renovacao_aberta(m):
    """Abre a renovação às 23:58 e confirma depois da meia-noite. Se a app pede a hora, tem de mostrar o campo."""
    p = m.abrir(m.contexto(dt.datetime(2027, 3, 17, 23, 58, 30, tzinfo=dt.timezone.utc)))
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01', [corte(f'k{i}', f'2027-03-0{i}') for i in (1, 2, 3, 4)])])])
    cartao(p, 'Abel').get_by_role('button', name='Renovar').click()
    d = p.locator('dialog')
    expect(d.get_by_label('Pagou em')).to_have_value('2027-03-17')
    p.clock.run_for(120_000)
    d.get_by_role('button', name='Confirmar pagamento').click()
    p.wait_for_timeout(400)
    if d.count():
        erro = d.get_by_role('alert').inner_text()
        assert d.locator('[name=hora]').is_visible(), f'diz "{erro}" e o campo da hora está escondido'
    else:
        assert len(cliente(p, 'Abel')['planos']) == 2


@cenario
def relogio_atrasado(m):
    c = m.contexto()
    p = m.abrir(c)
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-10', [corte('a11', '2027-03-16', '18:00')])]), pessoa('b', 'Berto', [plano('b1', '2027-01-05')])])
    cartao(p, 'Abel').get_by_role('button', name='Registar corte').click()
    aviso(p, 'registado')
    antes = guardado(p)['clientes']
    c.clock.set_system_time(dt.datetime(2027, 2, 3, 9, 0, tzinfo=dt.timezone.utc))
    p.reload()
    expect(cartao(p, 'Abel')).to_contain_text('Restam 2 cortes')
    assert guardado(p)['clientes'] == antes
    cartao(p, 'Abel').get_by_role('button', name='Registar corte').click()
    aviso(p, 'não pode ser antes')
    p.wait_for_timeout(800)  # noutro cartão, mas no mesmo sítio do ecrã: a app ignora de propósito um toque imediato
    cartao(p, 'Berto').get_by_role('button', name='Registar corte').click()
    aviso(p, 'registado')
    # Os registos "do futuro" continuam ao alcance no calendário.
    ir(p, '#calendario')
    p.get_by_role('button', name='Mês seguinte').click()
    expect(p.locator('[data-dia="2027-03-17"]')).to_have_attribute('aria-label', re.compile('1 corte'))
    # Avisa que esta cópia não se consegue restaurar com o relógio assim.
    ir(p, '#definicoes')
    with p.expect_download():
        p.get_by_role('button', name='Guardar cópia').click()
    confirmar(p, 'Sim, está lá')
    aviso(p, 'não o vai aceitar de volta')
    assert guardado(p)['clientes'][0] == antes[0]


@cenario
def relogio_atrasado_com_uma_pergunta_aberta(m):
    """O relógio acerta-se sozinho para trás com a pergunta à vista. O botão de confirmar tem de continuar a funcionar."""
    c = m.contexto()
    p = m.abrir(c)
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01', [corte('a11', HOJE, '09:00')])])])
    cartao(p, 'Abel').get_by_role('button', name='Registar corte').click()
    expect(p.get_by_role('heading', name='Dois cortes no mesmo dia?')).to_be_visible()
    c.clock.set_system_time(AGORA - dt.timedelta(minutes=10))
    confirmar(p, 'Sim, são dois')
    p.wait_for_timeout(300)
    assert p.locator('dialog').count() == 0, 'o botão "Sim, são dois" não faz nada'


@cenario
def mudar_de_fuso_com_a_app_aberta(m):
    c = m.contexto(dt.datetime(2027, 3, 18, 0, 30, tzinfo=dt.timezone.utc), timezone_id=None)  # 00:30 de dia 18 em Lisboa
    p = c.new_page()
    cdp = c.new_cdp_session(p)
    cdp.send('Emulation.setTimezoneOverride', {'timezoneId': FUSO})
    p.goto(m.servidor.url)
    expect(p.locator('#separadores')).to_be_visible()
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01')]), pessoa('b', 'Berto', [plano('b1', '2027-03-18')])])
    cartao(p, 'Abel').get_by_role('button', name='Registar corte').click()
    aviso(p, 'hoje às 00:30')
    cdp.send('Emulation.setTimezoneOverride', {'timezoneId': 'America/Sao_Paulo'})  # 21:30 de dia 17
    assert p.evaluate('new Date().getDate()') == 17
    p.clock.run_for(60_000)
    # O que já estava registado não muda de dia nem de hora.
    assert cliente(p, 'Abel')['planos'][0]['cortes'][0]['dia'] == '2027-03-18'
    expect(cartao(p, 'Abel')).to_contain_text('Último: 18 de março às 00:30')
    cartao(p, 'Abel').get_by_role('button', name='Registar corte').click()
    aviso(p, 'registado, hoje às 21:3')
    assert [x['dia'] for x in cliente(p, 'Abel')['planos'][0]['cortes']] == ['2027-03-18', '2027-03-17']
    p.wait_for_timeout(800)  # noutro cartão, mas no mesmo sítio do ecrã: a app ignora de propósito um toque imediato
    cartao(p, 'Berto').get_by_role('button', name='Registar corte').click()
    aviso(p, 'não pode ser antes')
    # Uma cópia feita antes da viagem restaura-se depois dela.
    escolher_ficheiro(p, json.dumps(copia([pessoa('b', 'Berto', [plano('b1', '2027-03-18', [corte('b11', '2027-03-18', '00:10')])])])))
    confirmar(p, 'Substituir tudo')
    aviso(p, 'Cópia restaurada')


def matar(perfil):
    """kill -9 só aos processos do Chrome que usam este perfil temporário."""
    pids = []
    for pasta in Path('/proc').iterdir():
        if pasta.name.isdigit():
            try:
                linha = (pasta / 'cmdline').read_bytes().split(b'\0')
            except OSError:
                continue
            if f'--user-data-dir={perfil}'.encode() in linha and not any(x.startswith(b'--type=') for x in linha):
                pids.append(int(pasta.name))
    assert pids, 'não encontrei o navegador deste cenário'
    for pid in pids:
        os.kill(pid, signal.SIGKILL)


@cenario
def app_morta_logo_a_seguir_ao_aviso(m):
    perfil = str(m.servidor.base / 'perfil')
    hoje = dt.date.today()
    p = m.abrir(m.persistente(perfil))
    carregar(p, [pessoa(f'c{i}', f'Cliente {i}', [plano(f'p{i}', (hoje - dt.timedelta(days=5)).isoformat())]) for i in range(6)])
    for i in range(6):
        # Espera pelo aviso dentro da página, para matar o mais cedo possível depois dele.
        dito = p.evaluate("""i => new Promise(ok => { const a = document.querySelector('#aviso');
          new MutationObserver(() => { if (a.textContent.includes('registado')) ok(a.textContent); }).observe(a, { childList: true, subtree: true });
          document.querySelector(`[data-acao=corte][data-id=c${i}]`).click(); })""", i)
        assert f'Cliente {i}' in dito
        matar(perfil)
        p = m.abrir(m.persistente(perfil))
        assert n_cortes(p, f'Cliente {i}') == 1, f'disse que registou o corte {i} e perdeu-o'
        expect(cartao(p, f'Cliente {i}')).to_contain_text('Restam 3 cortes')
    assert sum(n_cortes(p, f'Cliente {i}') for i in range(6)) == 6


@cenario
def app_morta_a_meio_de_um_restauro(m):
    perfil = str(m.servidor.base / 'perfil')
    velhos = [pessoa(f'v{i}', f'Velho {i:04}', [plano(f'vp{i}', '2026-01-01')]) for i in range(300)]
    novos = [pessoa(f'n{i}', f'Novo {i:04}', [plano(f'np{i}', '2026-01-01', [corte(f'nc{i}', '2026-01-02')])]) for i in range(3000)]
    p = m.abrir(m.persistente(perfil))
    carregar(p, velhos)
    escolher_ficheiro(p, json.dumps(copia(novos)))
    p.wait_for_timeout(500)
    p.evaluate("document.querySelector('dialog button.y').click()")
    matar(perfil)
    p = m.abrir(m.persistente(perfil))
    nomes = {c['nome'][:5] for c in guardado(p)['clientes']}
    n = len(guardado(p)['clientes'])
    assert (nomes, n) in (({'Velho'}, 300), ({'Novo '}, 3000)), f'ficou metade: {n} clientes, {nomes}'


FALHAS = {
    'cheio ao gravar': "IDBObjectStore.prototype.put = () => { throw new DOMException('x', 'QuotaExceededError'); }",
    'cheio só no fim da transação': """const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...a) { const r = put.apply(this, a); queueMicrotask(() => { try { this.transaction.abort(); } catch {} }); return r; }""",
    'transação que não abre': "IDBDatabase.prototype.transaction = () => { throw new DOMException('x', 'InvalidStateError'); }",
    'ligação perdida e não volta': """const t = IDBDatabase.prototype.transaction; IDBDatabase.prototype.transaction = () => { throw new DOMException('x', 'InvalidStateError'); };
        IDBFactory.prototype.open = () => { throw new DOMException('x', 'SecurityError'); }""",
    'erro desconhecido': "IDBObjectStore.prototype.put = () => { throw new DOMException('x', 'UnknownError'); }",
}


@cenario
def armazenamento_a_falhar_nunca_finge(m):
    c = m.contexto()
    p = m.abrir(c)
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01')])])
    antes = guardado(p)
    for nome, estragar in FALHAS.items():
        x = m.abrir(c)
        x.evaluate(f'() => {{ {estragar} }}')
        cartao(x, 'Abel').get_by_role('button', name='Registar corte').click()
        expect(x.locator('#aviso p')).to_be_visible()
        dito = x.locator('#aviso p').inner_text()
        assert 'registado' not in dito and re.search('não|sem espaço|correu mal', dito), f'{nome}: "{dito}"'
        assert x.locator('#aviso [data-anular]').count() == 0, nome
        expect(cartao(x, 'Abel')).to_contain_text('Restam 4 cortes')
        d = novo(x, 'Novo')
        d.get_by_role('button', name='Guardar cliente').click()
        expect(d.get_by_role('alert')).not_to_be_empty()
        expect(d.get_by_label('Nome')).to_have_value('Novo')
        x.close()
        assert guardado(p) == antes, f'{nome}: os dados mudaram'


@cenario
def ligacao_perdida_em_segundo_plano_recupera(m):
    p = m.abrir()
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01')])])
    # Como no iPhone: a primeira transação falha porque a ligação morreu; uma ligação nova funciona.
    p.evaluate("""() => { const t = IDBDatabase.prototype.transaction; let n = 0;
      IDBDatabase.prototype.transaction = function (...a) { if (n++ === 0) throw new DOMException('x', 'InvalidStateError'); return t.apply(this, a); }; }""")
    cartao(p, 'Abel').get_by_role('button', name='Registar corte').click()
    aviso(p, 'registado')
    assert n_cortes(p, 'Abel') == 1


@cenario
def dados_apagados_com_a_app_aberta(m):
    p = m.abrir()
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01')])])
    p.evaluate("() => new Promise(ok => { const r = indexedDB.deleteDatabase('planos777'); r.onsuccess = ok; })")
    cartao(p, 'Abel').get_by_role('button', name='Registar corte').click()
    expect(p.locator('#aviso p')).to_be_visible()
    assert 'registado' not in p.locator('#aviso p').inner_text()
    expect(p.get_by_role('heading', name='Ainda não há clientes')).to_be_visible()


@cenario
def arranque_a_frio_sem_rede(m):
    perfil = str(m.servidor.base / 'perfil')
    c = m.persistente(perfil)
    p = m.abrir(c)
    guardar_novo(p, 'Rui')
    p.evaluate('navigator.serviceWorker.ready.then(() => 1)')
    c.close()
    m.servidor.desligar()
    for ancora in ('', '#calendario', '#definicoes', '?origem=icone', 'index.html'):
        c = m.persistente(perfil)
        pedidos = []
        c.on('requestfailed', lambda r: pedidos.append(r.url))
        p = m.abrir(c, ancora)
        assert not pedidos, pedidos
        assert p.evaluate("document.fonts.load('900 20px Archivo').then(f => f.length)") > 0
        if ancora == '':
            cartao(p, 'Rui').get_by_role('button', name='Registar corte').click()
            confirmar(p, 'Sim, são dois')
            aviso(p, 'registado')
        c.close()
    c = m.persistente(perfil)
    p = m.abrir(c)
    assert n_cortes(p, 'Rui') == 2


def construir_outra(m, texto):
    projeto = m.servidor.base / 'projeto'
    shutil.rmtree(projeto, ignore_errors=True)
    shutil.copytree(RAIZ, projeto, ignore=shutil.ignore_patterns('node_modules', 'dist', '__pycache__'))
    (projeto / 'node_modules').symlink_to(RAIZ / 'node_modules')
    css = projeto / 'publico/app.css'
    css.write_text(css.read_text() + f'\n/* {texto} */\n')
    subprocess.run(['node', projeto / 'scripts/construir.mjs'], check=True, stdout=subprocess.DEVNULL)
    return projeto / 'dist'


VERSAO = "document.querySelector('meta[name=versao]').content"
PROCURAR = "navigator.serviceWorker.getRegistration().then(r => r.update()).then(() => 'ok', e => 'erro ' + e.name)"


@cenario
def versao_nova_com_duas_janelas(m):
    c = m.contexto(relogio=None)
    p = m.abrir(c)
    guardar_novo(p, 'Rui')
    p.evaluate('navigator.serviceWorker.ready.then(() => 1)')
    p.reload()
    expect(cartao(p, 'Rui')).to_be_visible()
    antes = p.evaluate(VERSAO)
    q = m.abrir(c)
    nova = construir_outra(m, 'nova')
    shutil.rmtree(m.servidor.pasta)
    shutil.copytree(nova, m.servidor.pasta)
    p.evaluate(PROCURAR)
    for x in (p, q):
        expect(x.locator('#versao')).to_be_visible()
    # Sem tocar em Atualizar fica tudo na antiga, mesmo recarregando, e continua a dar para trabalhar.
    p.reload()
    expect(cartao(p, 'Rui')).to_be_visible()
    assert p.evaluate(VERSAO) == antes
    # q tem um formulário a meio. p atualiza. q não perde o que estava escrito e ainda o consegue guardar.
    d = novo(q, 'A Meio')
    with p.expect_navigation():
        p.get_by_role('button', name='Atualizar').click()
    expect(cartao(p, 'Rui')).to_be_visible()
    depois = p.evaluate(VERSAO)
    assert depois != antes
    q.wait_for_timeout(1500)
    expect(d.get_by_label('Nome')).to_have_value('A Meio')
    with q.expect_navigation():
        d.get_by_role('button', name='Guardar cliente').click()
    expect(cartao(q, 'A Meio')).to_be_visible()
    assert q.evaluate(VERSAO) == depois
    for x in (p, q):
        fontes = x.evaluate("[...document.querySelectorAll('script[src],link[rel=stylesheet]')].map(e => e.src || e.href)")
        carregados = x.evaluate("performance.getEntriesByType('resource').map(e => e.name).filter(n => /app-/.test(n))")
        assert all(f'app-{depois}/' in u for u in fontes + carregados), 'ficheiros de versões misturadas'
    assert p.evaluate('caches.keys()') == [f'planos777:/planos/:{depois}']
    assert len(guardado(p)['clientes']) == 2


@cenario
def versao_nova_publicada_a_meio_nao_se_instala(m):
    c = m.contexto(relogio=None)
    p = m.abrir(c)
    guardar_novo(p, 'Rui')
    p.evaluate('navigator.serviceWorker.ready.then(() => 1)')
    p.reload()
    antes = p.evaluate(VERSAO)
    nova = construir_outra(m, 'nova')
    # O servidor já tem o sw.js e a pasta da versão nova, mas o index.html ainda é o antigo.
    for f in nova.iterdir():
        if f.name != 'index.html':
            (shutil.copytree if f.is_dir() else shutil.copy)(f, m.servidor.pasta / f.name, **({'dirs_exist_ok': True} if f.is_dir() else {}))
    p.evaluate(PROCURAR)
    p.wait_for_timeout(1500)
    expect(p.locator('#versao')).to_be_hidden()
    m.servidor.desligar()
    p.reload()
    expect(cartao(p, 'Rui')).to_be_visible()
    assert p.evaluate(VERSAO) == antes
    # A publicação acaba: agora sim.
    shutil.copy(nova / 'index.html', m.servidor.pasta / 'index.html')
    m.servidor.ligar()
    p.evaluate(PROCURAR)
    expect(p.locator('#versao')).to_be_visible()
    with p.expect_navigation():
        p.get_by_role('button', name='Atualizar').click()
    expect(cartao(p, 'Rui')).to_be_visible()
    assert p.evaluate(VERSAO) != antes


@cenario
def restaurar_ficheiros_maus_nao_muda_nada(m):
    p = m.abrir()
    boa = copia([pessoa('a', 'Abel', [plano('a1', '2027-02-01', [corte('a11', '2027-02-02'), corte('a12', '2027-02-03')]),
                                      plano('a2', '2027-03-01', [corte('a21', '2027-03-01', '10:00', True)], total=6, extra=2)], '351912345678')])
    carregar(p, boa['clientes'])
    antes = guardado(p)
    texto = json.dumps(boa)
    maus = ['', '{', 'null', '[]', 'olá', texto[:-1], texto[: len(texto) // 2], texto.replace('"versao": 1', '"versao": 2'), texto.replace('planos777', 'outra')]

    def com(f):
        x = json.loads(texto)
        f(x)
        maus.append(json.dumps(x))
    a = lambda x: x['clientes'][0]
    com(lambda x: a(x).update(nome=''))
    com(lambda x: a(x).update(nome='<img src=x onerror=alert(1)>', telemovel='912'))
    com(lambda x: a(x).update(planos=[]))
    com(lambda x: a(x)['planos'][0].update(pago='2027-02-29'))
    com(lambda x: a(x)['planos'][1].update(pago='2026-02-01'))
    com(lambda x: a(x)['planos'][1].update(extra=1))
    com(lambda x: a(x)['planos'][1].update(valorCentimos=10.5))
    com(lambda x: a(x)['planos'][0]['cortes'][0].update(hora='24:00'))
    com(lambda x: a(x)['planos'][0]['cortes'][0].update(hora=None))
    com(lambda x: a(x)['planos'][0]['cortes'][0].update(dia='2027-03-19'))
    com(lambda x: a(x)['planos'][0]['cortes'][0].update(id='a12'))
    com(lambda x: x['clientes'].append(a(x)))
    com(lambda x: x['definicoes'].update(prazo='x'))
    com(lambda x: x['definicoes'].update(tipos=[]))
    com(lambda x: x.pop('definicoes'))
    for mau in maus:
        escolher_ficheiro(p, mau)
        aviso(p, 'Nada mudou')
        assert p.locator('dialog').count() == 0
        assert p.locator('#aviso img').count() == 0
        p.get_by_role('button', name='Fechar aviso').click()
        assert guardado(p) == antes, mau[:200]
    # Desistir também não muda nada.
    escolher_ficheiro(p, json.dumps(copia([])))
    expect(p.locator('dialog')).to_contain_text('0 clientes')
    expect(p.locator('dialog')).to_contain_text('1 cliente e 3 cortes')
    p.get_by_role('button', name='Cancelar').click()
    assert guardado(p) == antes


@cenario
def guardar_copia_e_restaurar_devolve_tudo_igual(m):
    p = m.abrir()
    guardar_novo(p, 'Rui', telemovel='912345678', pago='2027-02-28', usados='2')
    guardar_novo(p, '<b>"Zé" & Cª</b>')
    cartao(p, 'Rui').get_by_role('button', name='Registar corte').click()
    aviso(p, 'registado')
    antes = guardado(p)
    ir(p, '#definicoes')
    with p.expect_download() as t:
        p.get_by_role('button', name='Guardar cópia').click()
    texto = Path(t.value.path()).read_text()
    confirmar(p, 'Sim, está lá')
    aviso(p, 'Cópia feita')
    outro = m.abrir()  # contexto novo: como um telemóvel novo
    escolher_ficheiro(outro, texto)
    confirmar(outro, 'Substituir tudo')
    aviso(outro, 'Cópia restaurada')
    depois = guardado(outro)
    por_id = lambda b: sorted(b['clientes'], key=lambda c: c['id'])
    assert por_id(depois) == por_id(antes) and depois['definicoes'] == antes['definicoes']


@cenario
def restaurar_com_os_dados_a_mudar_noutra_janela(m):
    c = m.contexto()
    p, q = m.abrir(c), m.abrir(c)
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01')])])
    escolher_ficheiro(p, json.dumps(copia([])))
    expect(p.locator('dialog')).to_be_visible()
    cartao(q, 'Abel').get_by_role('button', name='Registar corte').click()
    aviso(q, 'registado')
    confirmar(p, 'Substituir tudo')
    aviso(p, 'Nada foi substituído')
    assert n_cortes(p, 'Abel') == 1


def tab_ate(p, nome, limite=60):
    """Anda com Tab até ao controlo com este nome, como quem não tem rato."""
    for _ in range(limite):
        p.keyboard.press('Tab')
        visto = p.evaluate("""() => { const e = document.activeElement; if (!e || e === document.body) return '';
          return (e.getAttribute('aria-label') || (e.labels?.[0]?.firstChild?.textContent) || e.textContent || '').replace(/\\s+/g, ' ').trim(); }""")
        if visto.startswith(nome):
            contorno = p.evaluate("getComputedStyle(document.activeElement).outlineStyle + ' ' + getComputedStyle(document.activeElement).outlineWidth")
            assert contorno.startswith('solid') and contorno != 'solid 0px', f'"{nome}" sem contorno visível: {contorno}'
            return
    raise AssertionError(f'não cheguei a "{nome}" com Tab')


@cenario
def so_teclado(m):
    p = m.abrir()
    tab_ate(p, 'Novo cliente')
    p.keyboard.press('Enter')
    p.keyboard.type('Rui Teclado')
    p.keyboard.press('Enter')
    aviso(p, 'Restam 3 cortes')
    expect(p.locator('dialog')).to_have_count(0)
    tab_ate(p, 'Registar corte')
    p.keyboard.press('Enter')
    expect(p.get_by_role('heading', name='Dois cortes no mesmo dia?')).to_be_focused()
    p.keyboard.press('Escape')
    expect(p.locator('dialog')).to_have_count(0)
    assert n_cortes(p, 'Rui Teclado') == 1, 'Esc é não'
    p.keyboard.press('Enter')  # o foco voltou ao botão
    expect(p.locator('dialog')).to_be_visible()
    p.wait_for_timeout(500)
    tab_ate(p, 'Sim, são dois')
    p.keyboard.press('Enter')
    aviso(p, 'registado')
    assert n_cortes(p, 'Rui Teclado') == 2
    tab_ate(p, 'Anular')
    p.wait_for_timeout(500)  # o Anular ignora, de propósito, um toque imediato
    p.keyboard.press('Space')
    aviso(p, 'Anulado')
    assert n_cortes(p, 'Rui Teclado') == 1
    tab_ate(p, 'Calendário')
    p.keyboard.press('Enter')
    expect(p.locator('.calendario')).to_be_visible()
    tab_ate(p, 'terça, 16 de março')
    p.keyboard.press('Enter')
    expect(p.locator('.dia')).to_contain_text('Sem cortes nem pagamentos')
    assert p.evaluate("document.activeElement.dataset.dia") == '2027-03-16', 'perdeu o foco ao escolher um dia'
    tab_ate(p, 'Mês anterior', 80)
    p.keyboard.press('Enter')
    expect(p.locator('.mes h2')).to_contain_text('Fevereiro')
    assert p.evaluate("document.activeElement.dataset.k") == 'mes-'


@cenario
def teclado_foco_depois_de_guardar_um_formulario(m):
    """Depois de guardar, o foco tem de ficar num sítio útil e não voltar ao início da página."""
    p = m.abrir()
    carregar(p, [pessoa(f'c{i}', f'Cliente {i}', [plano(f'p{i}', '2027-03-01', [corte(f'k{i}', '2027-03-02')])]) for i in range(5)])
    ir(p, '#cliente/c3')
    p.get_by_role('button', name='Corte esquecido').focus()
    p.keyboard.press('Enter')
    p.locator('dialog').get_by_label('Dia').fill('2027-03-10')
    p.locator('dialog').get_by_label('Hora').fill('10:00')
    p.keyboard.press('Enter')
    aviso(p, 'registado')
    expect(p.locator('dialog')).to_have_count(0)
    assert p.evaluate('document.activeElement !== document.body'), 'o foco perdeu-se: ficou em <body>'


@cenario
def toque_repetido_mais_lento_e_toque_noutro_cartao(m):
    """O segundo toque pode vir mais tarde. Mas quem toca noutro cartão, noutro sítio do ecrã, não espera."""
    p = m.abrir()
    tres = lambda n: [corte(f'{n}{i}', f'2027-03-0{i}') for i in (1, 2, 3)]
    gente = [pessoa(n, nome, [plano(f'{n}p', '2027-03-01', tres(n))], tel) for n, nome, tel in
             (('a', 'Abel', '351912345678'), ('b', 'Berto', None), ('c', 'Carlos', None))]
    carregar(p, gente)
    p.get_by_role('button', name='Resta 1').click()
    dois_toques(p, cartao(p, 'Abel').get_by_role('button', name='Registar corte'), 550)
    assert (n_cortes(p, 'Abel'), n_cortes(p, 'Berto')) == (4, 3)
    # Passado esse instante, o mesmo sítio volta a contar.
    p.wait_for_timeout(800)
    cartao(p, 'Berto').get_by_role('button', name='Registar corte').click()
    aviso(p, 'Corte de Berto registado')
    # Dois cartões diferentes, um logo a seguir ao outro.
    p.get_by_role('button', name='Todos').click()
    carregar(p, [pessoa(n, nome, [plano(f'{n}p', '2027-03-01')]) for n, nome in (('a', 'Abel'), ('b', 'Berto'), ('c', 'Carlos'))])
    p.set_viewport_size({'width': m.largura, 'height': 1400})
    meio = lambda c: (c['x'] + c['width'] / 2, c['y'] + c['height'] / 2)
    sitios = [meio(cartao(p, n).get_by_role('button').bounding_box()) for n in ('Abel', 'Berto')]
    p.wait_for_timeout(800)
    for s in sitios:
        p.mouse.click(*s)
        p.wait_for_timeout(150)
    p.wait_for_timeout(300)
    assert (n_cortes(p, 'Abel'), n_cortes(p, 'Berto')) == (1, 1)


@cenario
def copia_sai_em_txt_e_restaura_se_com_qualquer_nome(m):
    p = m.abrir()
    guardar_novo(p, 'Rui')
    ir(p, '#definicoes')
    with p.expect_download() as t:
        p.get_by_role('button', name='Guardar cópia').click()
    assert re.fullmatch(r'planos777-copia-2027-03-17\.txt', t.value.suggested_filename)
    expect(p.locator('dialog')).to_contain_text('para fora do telemóvel')
    texto = Path(t.value.path()).read_text()
    confirmar(p, 'Sim, está lá')
    aviso(p, 'Cópia feita')
    # Partilha como no Android: só aceita texto.
    p.evaluate("""() => { const serve = d => d.files.every(f => f.type === 'text/plain' && f.name.endsWith('.txt'));
      navigator.canShare = serve; navigator.share = async d => { if (!serve(d)) throw new DOMException('x', 'NotAllowedError'); window.foi = await d.files[0].text(); }; }""")
    p.get_by_role('button', name='Fechar aviso').click()
    ir(p, '#clientes')
    ir(p, '#definicoes')
    p.wait_for_timeout(500)
    p.get_by_role('button', name='Guardar cópia').click()
    aviso(p, 'Cópia feita')
    assert json.loads(p.evaluate('foi'))['clientes'] == json.loads(texto)['clientes']
    p.wait_for_timeout(500)
    for nome, tipo in (('copia.txt', 'text/plain'), ('copia.json', 'application/json'), ('copia', '')):
        ir(p, '#definicoes')
        with p.expect_file_chooser() as f:
            p.get_by_role('button', name='Restaurar uma cópia').click()
        f.value.set_files({'name': nome, 'mimeType': tipo, 'buffer': texto.encode()})
        confirmar(p, 'Substituir tudo')
        aviso(p, 'Cópia restaurada: 1 cliente')
        expect(cartao(p, 'Rui')).to_be_visible()


@cenario
def corrigir_pagamento(m):
    p = m.abrir()
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01', [corte('a11', '2027-03-01', None, True), corte('a12', '2027-03-10')])])])
    ir(p, '#cliente/a')
    p.get_by_role('button', name='Corrigir pagamento').click()
    d = p.locator('dialog')
    d.get_by_label('Pagou em').fill('2027-03-11')
    d.get_by_role('button', name='Guardar correção').click()
    expect(d.get_by_role('alert')).to_contain_text('tem um corte a 10/03/2027')
    d.get_by_label('Pagou em').fill('2027-02-27')
    d.get_by_label('Valor pago').fill('45,50')
    d.get_by_role('button', name='Guardar correção').click()
    aviso(p, 'Pagamento corrigido')
    pl = cliente(p, 'Abel')['planos'][0]
    assert (pl['pago'], pl['valorCentimos'], pl['cortes'][0]['dia'], pl['cortes'][0]['hora']) == ('2027-02-27', 4550, '2027-02-27', None)
    assert calendario_igual_as_fichas(p) == 2
    ir(p, '#cliente/a')
    p.get_by_role('button', name='Corrigir pagamento').click()
    p.locator('dialog').get_by_label('Valor pago').fill('40')
    p.get_by_role('button', name='Guardar correção').click()
    aviso(p, 'Pagamento corrigido')
    confirmar(p, 'Anular')
    aviso(p, 'Anulado')
    assert cliente(p, 'Abel')['planos'][0]['valorCentimos'] == 4550


ESTRAGAR = """x => new Promise(ok => { const r = indexedDB.open('planos777'); r.onsuccess = () => {
  const t = r.result.transaction('clientes', 'readwrite'); t.objectStore('clientes').put(x); t.oncomplete = () => { r.result.close(); ok(); }; }; })"""


@cenario
def um_registo_estragado_nao_tranca_os_outros(m):
    p = m.abrir()
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01')]), pessoa('b', 'Berto', [plano('b1', '2027-03-01')])])
    mau = {**pessoa('m', 'Mau', [plano('m1', '2027-03-01', [corte('m11', '2027-02-01')])], '351967654321'), 'extra': 'fica'}
    p.evaluate(ESTRAGAR, mau)
    p.reload()
    expect(p.locator('#topo')).to_contain_text('1 cliente com problema')
    expect(p.locator('#topo')).to_contain_text('Cliente Mau')
    expect(p.locator('article')).to_have_count(2)
    cartao(p, 'Abel').get_by_role('button', name='Registar corte').click()
    aviso(p, 'registado')
    d = novo(p, 'Novo', telemovel='967654321')
    d.get_by_role('button', name='Guardar cliente').click()
    expect(d.get_by_role('alert')).to_contain_text('já é de Cliente Mau')
    d.get_by_label('Telemóvel').fill('')
    d.get_by_role('button', name='Guardar cliente').click()
    expect(d).to_have_count(0)
    na_base = lambda: next(c for c in guardado(p)['clientes'] if c['id'] == 'm')
    assert na_base() == mau, 'mexeu no registo estragado'
    # A cópia normal diz que ele fica de fora, e restaura-se.
    ir(p, '#definicoes')
    expect(p.locator('#ecra')).to_contain_text('1 cliente com problema fica de fora desta cópia')
    with p.expect_download() as t:
        p.get_by_role('button', name='Guardar cópia').click()
    assert [c['nome'] for c in json.loads(Path(t.value.path()).read_text())['clientes']].count('Mau') == 0
    confirmar(p, 'Sim, está lá')
    aviso(p, 'fica de fora')
    expect(p.locator('#ecra')).not_to_contain_text('Está tudo guardado')
    expect(p.locator('#ecra')).to_contain_text('Não apagues as cópias antigas')
    # O ficheiro para reparar leva tudo. Estragado é recusado, a dizer quem; reparado restaura-se.
    with p.expect_download() as t:
        p.get_by_role('button', name='Guardar ficheiro para reparar').click()
    ficheiro = json.loads(Path(t.value.path()).read_text())
    confirmar(p, 'Sim, está lá')
    assert len(ficheiro['clientes']) == 4 and mau in ficheiro['clientes']
    antes = guardado(p)
    escolher_ficheiro(p, json.dumps(ficheiro))
    aviso(p, 'Cliente Mau')
    aviso(p, 'Nada mudou')
    assert guardado(p) == antes
    next(c for c in ficheiro['clientes'] if c['id'] == 'm')['planos'][0]['cortes'][0]['dia'] = '2027-03-02'
    escolher_ficheiro(p, json.dumps(ficheiro))
    expect(p.locator('dialog')).to_contain_text('1 cliente com problema também sai')
    confirmar(p, 'Substituir tudo')
    expect(p.locator('article')).to_have_count(4)
    expect(p.locator('#topo')).not_to_contain_text('com problema')


# Como uma ligação morta no iPhone: a transação abre, mas aborta com um erro que não é nosso.
@cenario
def ligacao_morta_a_meio_nao_repete_a_gravacao(m):
    c = m.contexto()
    p = m.abrir(c)
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01')])])
    tarde = """([modo, vezes]) => { const p = IDBObjectStore.prototype, g = p.getAll; window.tentadas = 0;
      p.getAll = function () { const r = g.call(this), tx = this.transaction;
        if ((modo === 'todas' || tx.mode === modo) && tentadas < vezes) { tentadas++; Object.defineProperty(tx, 'error', { value: new DOMException('Connection lost', 'UnknownError') }); queueMicrotask(() => tx.abort()); }
        return r; }; window.fechadas = 0; const f = IDBDatabase.prototype.close; IDBDatabase.prototype.close = function () { fechadas++; return f.call(this); }; }"""
    p.evaluate(tarde, ['readwrite', 1])
    cartao(p, 'Abel').get_by_role('button', name='Registar corte').click()
    aviso(p, 'Vê na ficha do cliente')
    assert p.evaluate('[tentadas, fechadas]') == [1, 1], 'tinha de largar a ligação e não repetir a gravação'
    assert n_cortes(p, 'Abel') == 0
    p.wait_for_timeout(800)
    cartao(p, 'Abel').get_by_role('button', name='Registar corte').click()
    aviso(p, 'registado')
    assert n_cortes(p, 'Abel') == 1
    # Uma leitura que falha repete-se sozinha, sem incomodar.
    q = m.abrir(c)
    q.evaluate(tarde, ['readonly', 1])
    q.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    q.wait_for_timeout(400)
    assert q.evaluate('tentadas') == 1 and q.locator('#aviso p').count() == 0
    # Se nem à segunda, oferece Reabrir, também dentro de um formulário.
    q.evaluate(tarde, ['todas', 1e9])
    d = novo(q, 'Zé')
    d.get_by_role('button', name='Guardar cliente').click()
    expect(d.get_by_role('alert')).to_contain_text('reinicia o telemóvel')
    with q.expect_navigation():
        d.get_by_role('button', name='Reabrir').click()
    expect(cartao(q, 'Abel')).to_contain_text('Restam 3 cortes')


@cenario
def ligar_o_prazo_depois_nao_impede_corrigir_um_corte_antigo(m):
    p = m.abrir()
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-01-10', [corte('a11', '2027-03-01')])])], prazo='perde')
    ir(p, '#cliente/a')
    p.wait_for_timeout(500)
    p.get_by_role('button', name=re.compile('Corrigir 1.º corte')).click()
    d = p.locator('dialog')
    d.get_by_label('Dia').fill('2027-03-02')
    d.get_by_role('button', name='Guardar correção').click()
    aviso(p, 'Corte corrigido: 2 de março')
    # Um corte novo continua preso ao prazo.
    p.get_by_role('button', name='Corte esquecido').click()
    d.get_by_label('Dia').fill('2027-03-03')
    d.get_by_label('Hora').fill('10:00')
    d.get_by_role('button', name='Registar corte').click()
    expect(d.get_by_role('alert')).to_contain_text('acabou a 10/02/2027')
    assert [x['dia'] for x in cliente(p, 'Abel')['planos'][0]['cortes']] == ['2027-03-02']


# window.soltar() deixa acabar as gravações presas.
PRENDER = """() => { const d = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete'); const presas = []; let solto = false;
  window.soltar = () => { solto = true; for (const f of presas.splice(0)) f(); };
  Object.defineProperty(IDBTransaction.prototype, 'oncomplete', { configurable: true, get: d.get, set(f) {
    d.set.call(this, this.mode === 'readwrite' ? ev => { if (solto) f.call(this, ev); else presas.push(() => f.call(this, ev)); } : f); } }); }"""


@cenario
def gravacao_presa_diz_que_esta_a_guardar(m):
    p = m.abrir()
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01')]), pessoa('b', 'Berto', [plano('b1', '2027-03-01')])])
    p.evaluate(PRENDER)
    cartao(p, 'Abel').get_by_role('button', name='Registar corte').click()
    aviso(p, 'A guardar…')
    expect(p.locator('#aviso')).not_to_contain_text('registado')
    p.get_by_role('link', name='Definições').click()
    p.get_by_role('button', name='Voltar').click()
    cartao(p, 'Berto').get_by_role('button', name='Registar corte').click()
    aviso(p, 'A guardar…')
    d = novo(p, 'Zé')
    d.get_by_role('button', name='Guardar cliente').click()
    expect(d.get_by_role('status')).to_contain_text('A guardar…')
    p.clock.run_for(9000)
    expect(d.get_by_role('status')).to_contain_text('Está a demorar')
    expect(d.get_by_role('button', name='Reabrir')).to_be_visible()
    d.get_by_role('button', name='Cancelar').click()
    p.evaluate('soltar()')
    aviso(p, 'Corte de Abel registado')
    assert (n_cortes(p, 'Abel'), n_cortes(p, 'Berto')) == (1, 0)
    guardar_novo(p, 'Zé')


@cenario
def atualizar_espera_pela_gravacao(m):
    p = m.abrir(m.contexto(relogio=None))
    guardar_novo(p, 'Rui', usados='0')
    p.evaluate('navigator.serviceWorker.ready.then(() => 1)')
    p.reload()
    expect(cartao(p, 'Rui')).to_be_visible()
    p.evaluate(PRENDER)
    p.evaluate('window.mesma = true')
    cartao(p, 'Rui').get_by_role('button', name='Registar corte').click()
    p.evaluate("navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))")
    p.wait_for_timeout(1500)
    assert p.evaluate('window.mesma') is True, 'recarregou a meio de uma gravação'
    with p.expect_navigation():
        p.evaluate('soltar()')
    expect(cartao(p, 'Rui')).to_contain_text('Restam 3 cortes')


@cenario
def mudar_o_prazo_e_renovar_avisam_do_que_se_perde(m):
    p = m.abrir()
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-02-01', [corte('a11', '2027-02-01')])]), pessoa('b', 'Berto', [plano('b1', '2027-03-10')])])
    ir(p, '#definicoes')
    p.get_by_role('button', name='Mudar prazo').click()
    d = p.locator('dialog')
    d.get_by_text('o que sobra passa').click()
    expect(d).to_contain_text('1 cliente fica já fora do prazo')
    expect(d).to_contain_text('passam para o plano seguinte')
    d.get_by_text('o que sobra perde-se').click()
    expect(d).to_contain_text('Perdem-se 3 cortes por usar')
    d.get_by_role('button', name='Guardar', exact=True).click()
    aviso(p, 'Prazo guardado')
    ir(p, '#cliente/a')
    p.get_by_role('button', name='Renovar').click()
    expect(d).to_contain_text('Perdem-se 3 cortes do plano atual')
    expect(d).to_contain_text('Falta registar algum corte?')


@cenario
def pronta_a_usar_sem_internet(m):
    p = m.abrir(m.contexto(relogio=None), '#definicoes')
    p.evaluate('navigator.serviceWorker.ready.then(() => 1)')
    p.reload()
    expect(p.locator('#offline')).to_contain_text('sim')
    expect(p.get_by_role('button', name='Tentar outra vez')).to_be_hidden()
    p.evaluate('caches.keys().then(n => Promise.all(n.map(x => caches.delete(x))))')
    p.evaluate("location.hash = '#clientes'")
    ir(p, '#definicoes')
    expect(p.locator('#offline')).to_contain_text('não')
    p.get_by_role('button', name='Tentar outra vez').click()
    expect(p.locator('#offline')).to_contain_text('sim')


@cenario
def cliente_novo_aparece_mesmo_com_procura_ativa(m):
    p = m.abrir()
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01')])])
    p.get_by_role('button', name='Por renovar').click()
    p.locator('#q').fill('abel')
    guardar_novo(p, 'Zé')
    expect(p.locator('#q')).to_have_value('')
    expect(p.locator('article')).to_have_count(2)
    ir(p, '#constructor')
    expect(p.locator('article')).to_have_count(2)


@cenario
def guardar_o_que_esta_antes_de_restaurar(m):
    p = m.abrir()
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01')])])
    escolher_ficheiro(p, json.dumps(copia([])))
    with p.expect_download() as t:
        p.get_by_role('button', name='Guardar cópia do que está agora').click()
    assert 'Abel' in Path(t.value.path()).read_text()
    confirmar(p, 'Sim, está lá')
    expect(p.locator('dialog').get_by_role('status')).to_contain_text('Cópia feita')
    confirmar(p, 'Substituir tudo')
    expect(p.get_by_role('heading', name='Ainda não há clientes')).to_be_visible()


def tres_com_um_corte_por_usar():
    return [pessoa(n, nome, [plano(f'{n}p', '2027-03-01', [corte(f'{n}{i}', f'2027-03-0{i}') for i in (1, 2, 3)])]) for n, nome in (('a', 'Abel'), ('b', 'Berto'), ('c', 'Carlos'))]


def centro(alvo):
    c = alvo.bounding_box()
    return c['x'] + c['width'] / 2, c['y'] + c['height'] / 2


@cenario
def toque_ao_voltar_a_app_no_mesmo_sitio_conta(m):
    """Um toque antigo e uma mudança que veio de outro lado não podem fazer ignorar um toque verdadeiro."""
    c = m.contexto()
    p, q = m.abrir(c), m.abrir(c)
    carregar(p, tres_com_um_corte_por_usar())
    p.get_by_role('button', name='Resta 1').click()
    sitio = centro(cartao(p, 'Abel').get_by_role('button', name='Registar corte'))
    p.mouse.click(*sitio)
    aviso(p, 'Corte de Abel registado')
    p.get_by_role('button', name='Fechar aviso').click()
    p.wait_for_timeout(1500)
    expect(cartao(q, 'Carlos')).to_be_visible()
    q.wait_for_timeout(500)
    cartao(q, 'Carlos').get_by_role('button', name='Registar corte').click()
    aviso(q, 'registado')
    expect(cartao(p, 'Carlos')).to_have_count(0)  # p acabou de se redesenhar por causa da outra janela
    p.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    p.wait_for_timeout(60)
    p.mouse.click(*sitio)
    aviso(p, 'Corte de Berto registado')
    assert n_cortes(p, 'Berto') == 4


@cenario
def procurar_esperar_e_tocar_conta(m):
    c = m.contexto()
    p, q = m.abrir(c), m.abrir(c)
    carregar(p, tres_com_um_corte_por_usar())
    p.locator('#q').click()
    p.locator('#q').fill('berto')
    p.wait_for_timeout(2000)
    guardar_novo(q, 'Outro')
    p.wait_for_timeout(100)
    p.mouse.click(*centro(cartao(p, 'Berto').get_by_role('button', name='Registar corte')))
    aviso(p, 'Corte de Berto registado')


@cenario
def seis_toques_rapidos_tem_sempre_resposta(m):
    for pausa in (30, 90):
        p = m.abrir()
        carregar(p, tres_com_um_corte_por_usar())
        p.get_by_role('button', name='Resta 1').click()
        x, y = centro(cartao(p, 'Abel').get_by_role('button', name='Registar corte'))
        for i in range(6):
            p.mouse.click(x, y)
            p.wait_for_timeout(pausa)
        aviso(p, 'Corte de Abel registado')
        expect(p.locator('#repetido')).to_have_text('Toque repetido ignorado. Toca outra vez se era mesmo para registar.')
        expect(p.get_by_role('button', name='Anular', exact=True)).to_be_visible()
        assert [n_cortes(p, n) for n in ('Abel', 'Berto', 'Carlos')] == [4, 3, 3]
        # Os toques ignorados não prolongam a espera: 700 ms depois da mudança o mesmo sítio volta a contar.
        p.wait_for_timeout(750)
        p.mouse.click(x, y)
        aviso(p, 'Corte de Berto registado')


@cenario
def mudanca_com_o_dedo_pousado_nao_perde_o_toque(m):
    c = m.contexto()
    p, q = m.abrir(c), m.abrir(c)
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01')]), pessoa('b', 'Berto', [plano('b1', '2027-03-01')])])
    expect(cartao(q, 'Abel')).to_be_visible()
    botao = cartao(p, 'Abel').get_by_role('button', name='Registar corte')
    # Voltar à app sem nada ter mudado não troca os botões.
    p.evaluate("window.antigo = document.querySelector('article button'); document.dispatchEvent(new Event('visibilitychange'))")
    p.wait_for_timeout(300)
    assert p.evaluate("antigo === document.querySelector('article button')"), 'redesenhou sem nada ter mudado'
    p.mouse.move(*centro(botao))
    p.mouse.down()
    cartao(q, 'Berto').get_by_role('button', name='Registar corte').click()
    aviso(q, 'registado')
    p.wait_for_timeout(300)
    assert p.evaluate('antigo.isConnected'), 'tirou o botão debaixo do dedo'
    p.mouse.up()
    aviso(p, 'Corte de Abel registado')
    assert (n_cortes(p, 'Abel'), n_cortes(p, 'Berto')) == (1, 1)
    expect(cartao(p, 'Berto')).to_contain_text('Restam 3 cortes')
    # Se o dedo nunca levantar, a página atualiza-se na mesma.
    p.mouse.move(5, 5)
    p.mouse.down()
    guardar_novo(q, 'Zé')
    expect(cartao(p, 'Zé')).to_be_visible(timeout=5000)
    p.mouse.up()


@cenario
def pronta_sem_internet_so_conta_a_versao_aberta(m):
    p = m.abrir(m.contexto(relogio=None), '#definicoes')
    p.evaluate('navigator.serviceWorker.ready.then(() => 1)')
    p.reload()
    expect(p.locator('#offline')).to_contain_text('sim')
    antes = p.evaluate(VERSAO)
    p.evaluate("""async () => { for (const n of await caches.keys()) await caches.delete(n);
      await (await caches.open('planos777:/planos/:outra')).put('index.html', new Response('x')); }""")
    ir(p, '#clientes')
    ir(p, '#definicoes')
    expect(p.locator('#offline')).to_contain_text('não')
    # Entretanto saiu uma versão nova: os ficheiros desta já não existem no servidor.
    nova = construir_outra(m, 'nova')
    shutil.rmtree(m.servidor.pasta)
    shutil.copytree(nova, m.servidor.pasta)
    p.get_by_role('button', name='Tentar outra vez').click()
    aviso(p, 'Toca em Atualizar')
    with p.expect_navigation():
        p.get_by_role('button', name='Atualizar').click()
    expect(p.locator('#offline')).to_contain_text('sim')
    assert p.evaluate(VERSAO) != antes


@cenario
def releitura_presa_depois_de_uma_falha_oferece_reabrir(m):
    p = m.abrir()
    carregar(p, [pessoa('a', 'Abel', [plano('a1', '2027-03-01')])])
    p.evaluate("""() => { IDBObjectStore.prototype.put = () => { throw new DOMException('x', 'UnknownError'); };
      const d = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete');
      Object.defineProperty(IDBTransaction.prototype, 'oncomplete', { configurable: true, get: d.get, set() {} }); }""")
    cartao(p, 'Abel').get_by_role('button', name='Registar corte').click()
    aviso(p, 'A guardar…')
    p.clock.run_for(9000)
    aviso(p, 'Está a demorar')
    with p.expect_navigation():
        p.get_by_role('button', name='Reabrir').click()
    expect(cartao(p, 'Abel')).to_contain_text('Restam 4 cortes')


def main():
    filtro = sys.argv[1] if len(sys.argv) > 1 else ''
    falhas, passaram = [], 0
    with sync_playwright() as pw:
        navegador = pw.chromium.launch(executable_path=CHROME, args=ARGUMENTOS)
        for largura in map(int, os.environ.get('LARGURA', '390,320').split(',')):
            for f in CENARIOS:
                if filtro not in f.__name__:
                    continue
                mesa = Mesa(pw, navegador, largura)
                try:
                    f(mesa)
                    assert not mesa.erros, f'erros na página: {mesa.erros}'
                    passaram += 1
                    print(f'ok     {largura} {f.__name__}', flush=True)
                except Exception as e:
                    falhas.append(f'{largura} {f.__name__}')
                    linha = next((t.lineno for t in reversed(traceback.extract_tb(e.__traceback__)) if t.filename == __file__), 0)
                    print(f'FALHOU {largura} {f.__name__} (linha {linha}): {str(e)[:700]}', flush=True)
                finally:
                    mesa.fechar()
        navegador.close()
    print(f'\n{passaram} passaram, {len(falhas)} falharam')
    sys.exit(1 if falhas else 0)


if __name__ == '__main__':
    main()
