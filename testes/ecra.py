"""Testes no browser (Playwright). Correr da raiz do projeto: python3 testes/ecra.py [pasta das imagens]

Precisa de TESTE_DATABASE_URL, como os outros testes. Cada cenário corre a 390 e a 360 px, com base de dados limpa.
"""
import json, os, re, subprocess, sys, traceback
from playwright.sync_api import sync_playwright, expect

IMAGENS = sys.argv[1] if len(sys.argv) > 1 else '/tmp/ecra'
PORTA = os.environ.get('PORTA', '3977')
BASE = f'http://localhost:{PORTA}'
HTML = '<img src=x onerror="window.furado=1"><b>Zé</b> & "aspas"'
COMPRIDO = 'Maximiliano' * 7            # 77 letras sem um único espaço
os.makedirs(IMAGENS, exist_ok=True)
expect.set_options(timeout=5000)


class Servidor:
    def __init__(self):
        self.p = subprocess.Popen(['node', 'testes/servidor-ecra.ts'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env={**os.environ, 'PORTA': PORTA})
        self.password = json.loads(self.p.stdout.readline())['password']

    def mandar(self, **c):
        self.p.stdin.write(json.dumps(c) + '\n'); self.p.stdin.flush()
        return json.loads(self.p.stdout.readline())['linhas']

    def sql(self, sql, *valores): return self.mandar(sql=sql, valores=list(valores))
    def cortes(self): return self.contar('corte')
    def contar(self, tabela): return self.sql(f'SELECT count(*)::int AS n FROM {tabela}')[0]['n']
    def fechar(self): self.p.stdin.close(); self.p.wait(20)


class Ecra:
    """Um telemóvel: um contexto do browser (cookies próprios) e um separador."""
    def __init__(self, browser, srv, largura, nome):
        self.srv, self.largura, self.nome, self.problemas = srv, largura, nome, []
        self.ctx = browser.new_context(viewport={'width': largura, 'height': 780}, locale='pt-PT', timezone_id='Europe/Lisbon', has_touch=True, is_mobile=True, device_scale_factor=2)
        # Um IP por cenário: os testes são mais rápidos do que uma pessoa e batiam no travão de 300 pedidos por minuto.
        Ecra.numero = getattr(Ecra, 'numero', 0) + 1
        self.ctx.set_extra_http_headers({'x-forwarded-for': f'10.0.{Ecra.numero // 250}.{Ecra.numero % 250 + 1}'})
        self.ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=BASE)
        self.p = self.separador()

    def separador(self):
        p = self.ctx.new_page()
        p.em_voo = set()  # Pedidos à API ainda sem resposta, para calma().
        p.on('request', lambda r: p.em_voo.add(r) if '/api/' in r.url else None)
        for fim in ('requestfinished', 'requestfailed'): p.on(fim, lambda r: p.em_voo.discard(r))
        p.on('pageerror', lambda e: self.problemas.append(f'erro de JavaScript: {e}'))
        p.on('console', lambda m: self.problemas.append(m.text) if 'Content Security Policy' in m.text else None)
        return p

    def calma(self, p=None):
        """Espera que não haja pedidos a decorrer (cada escrita é seguida de uma leitura do estado)."""
        p, seguidas = p or self.p, 0
        for _ in range(200):
            p.wait_for_timeout(30); seguidas = 0 if p.em_voo else seguidas + 1
            if seguidas == 4: return
        raise AssertionError('os pedidos não acabaram')

    def aviso(self, texto, p=None): return (p or self.p).locator('#toast:popover-open .wrap').filter(has_text=texto)

    def acao(self, texto, botao, p=None):
        """Toca no botão do aviso que tem este texto, e só nesse."""
        b = self.aviso(texto, p).locator('[data-acao]'); expect(b).to_have_text(botao); expect(b).to_be_enabled(); b.click()

    def usados(self, nome, n, total=4, p=None): expect(self.cartao(nome, p).locator('.car')).to_have_attribute('aria-label', f'{n} de {total} cortes usados')

    def hora(self, instante):
        """Acerta o relógio do servidor e o do telemóvel, como na vida real."""
        self.srv.mandar(instante=instante); self.p.clock.set_system_time(instante)

    def atualizar(self, p=None): (p or self.p).evaluate("document.dispatchEvent(new Event('visibilitychange'))")

    def foto(self, passo, p=None): (p or self.p).screenshot(path=f'{IMAGENS}/{self.largura}-{self.nome}-{passo}.png')

    def cabe(self, onde, p=None):
        largo = (p or self.p).evaluate("""() => { const w = innerWidth, maus = [...document.querySelectorAll('body *')].filter(e => {
            const r = e.getBoundingClientRect(); return r.width && r.height && (r.right > w + 1 || r.left < -1) && !e.closest('.simbolos'); });
            return maus.slice(0, 3).map(e => e.tagName + '#' + e.id + '.' + e.className); }""")
        assert not largo, f'{onde}: sai do ecrã a {self.largura}px: {largo}'
        # O texto pode transbordar sem que a caixa saia do ecrã.
        texto = (p or self.p).evaluate("""() => [...document.querySelectorAll('p, h1, h2, h3, button, label, li')].filter(e =>
            e.clientWidth && e.scrollWidth > e.clientWidth + 1).map(e => e.tagName + '#' + e.id + ' ' + e.scrollWidth + ' > ' + e.clientWidth)""")
        assert not texto, f'{onde}: texto a transbordar a {self.largura}px: {texto}'

    def entrar(self, p=None):
        p = p or self.p
        p.goto(BASE); expect(p.locator('#entrada')).to_be_visible()
        p.fill('#eNome', 'dono'); p.fill('#ePass', self.srv.password); p.click('#fE button')
        expect(p.locator('#app')).to_be_visible(); expect(p.locator('#rA')).not_to_have_text('–')

    def novo(self, nome, tel='', usados=1, pago=None):
        p = self.p; p.click('#bNovo'); p.fill('#nNome', nome); p.fill('#nTel', tel); p.select_option('#nUsados', str(usados))
        if pago: p.fill('#nPago', pago)
        p.click('#nOk'); expect(p.locator('#dN')).to_be_hidden()

    def cartao(self, nome, p=None): return (p or self.p).locator('article.c').filter(has=(p or self.p).get_by_role('button', name=nome, exact=True))


def dias_antes(e, n):
    return e.srv.sql("SELECT to_char((now() AT TIME ZONE 'Europe/Lisbon')::date - $1::int, 'YYYY-MM-DD') AS d", n)[0]['d']


SEM = 'Não consegui confirmar'                    # Aviso de um pedido sem resposta.
def nunca_chega(r): r.abort()
def perder(r): r.fetch(); r.abort()                # O servidor grava, mas a resposta perde-se.


def fluxo_principal(e):
    p = e.p
    p.goto(BASE); expect(p.locator('#entrada')).to_be_visible(); e.foto('01-entrada'); e.cabe('entrada')
    p.fill('#eNome', 'dono'); p.fill('#ePass', 'errada errada'); p.click('#fE button')
    expect(p.locator('#eErro')).to_contain_text('errados')
    e.entrar(); e.foto('02-vazio'); expect(p.locator('#vT')).to_have_text('Ainda não há clientes')
    p.click('#bNovo'); e.foto('03-novo'); e.cabe('novo cliente'); p.click('#dN [data-fechar]')
    e.novo('Rui Silva', '912 345 678', 1, dias_antes(e, 5))
    expect(e.aviso('Rui Silva ficou com o plano ativo. Restam 3 cortes.')).to_be_visible(); e.foto('04-criado')
    expect(p.locator('#rE')).to_contain_text('50')
    c = e.cartao('Rui Silva')
    c.locator('[data-corte]').click(); registado = e.aviso('Corte de Rui Silva registado. Restam 2 cortes.'); expect(registado).to_be_visible()
    e.usados('Rui Silva', 2)
    assert registado.locator('[data-w]').get_attribute('href').startswith('https://wa.me/351912345678?text=')
    e.foto('05-corte'); e.cabe('aviso')
    e.acao('Corte de Rui Silva', 'Anular'); expect(e.aviso('Anulado.')).to_be_visible(); expect(e.aviso('Corte de Rui Silva')).to_have_count(0)
    e.usados('Rui Silva', 1)
    for n in (2, 3):
        c.locator('[data-corte]').click()
        if n == 3:
            expect(p.locator('#dA')).to_be_visible(); e.foto('06-mesmo-dia'); p.click('#aSim')
        e.usados('Rui Silva', n)
    c.locator('[data-corte]').click(); p.click('#aSim'); expect(c.locator('[data-ren]')).to_be_visible(); e.foto('07-gasto')
    expect(p.locator('#rR')).to_have_text('1')
    c.locator('[data-ren]').click(); expect(p.locator('#rP')).to_have_text('Fica com 4 cortes.'); e.foto('08-renovar'); e.cabe('renovar')
    p.click('#fR .y'); expect(p.locator('#dA')).to_be_visible(); p.click('#aSim')
    expect(p.locator('#dR')).to_be_hidden(); e.usados('Rui Silva', 1); expect(e.aviso('Plano de Rui Silva renovado')).to_be_visible()
    expect(p.locator('#rE')).to_contain_text('100')
    c.locator('.nome').click(); expect(p.locator('#dC')).to_be_visible(); e.foto('09-ficha'); e.cabe('ficha')
    expect(p.locator('#dC .pl')).to_have_count(2)
    p.click('#dC [data-tira]'); p.click('#aSim'); expect(p.locator('#dC .car')).to_have_attribute('aria-label', '0 de 4 cortes usados')
    expect(p.locator('#dC .pl').first).to_contain_text('Ainda sem cortes'); assert e.srv.cortes() == 4
    p.click('#cF')
    p.click('#bDef'); e.foto('10-definicoes'); e.cabe('definições')
    p.fill('#dCortes', '6'); p.fill('#dPreco', '62.5'); p.select_option('#dPrazo', 'acumula'); p.click('#fD .y')
    expect(e.aviso('Definições guardadas.')).to_be_visible()
    c.locator('.nome').click(); p.click('#cR'); expect(p.locator('#rP')).to_contain_text('10 cortes, incluindo 4 que sobraram')
    assert p.input_value('#rPreco') == '62.5'; p.click('#dR [data-fechar]'); p.click('#cF')
    p.click('#bDef'); p.click('#bCsv'); expect(e.aviso('Copiado')).to_be_visible()
    linhas = p.evaluate('navigator.clipboard.readText()').split('\n'); assert len(linhas) == 3 and '50,00' in linhas[1], linhas
    p.fill('#q', 'nao existe'); expect(p.locator('#vT')).to_have_text('Nenhum cliente encontrado')
    p.fill('#q', '912 345'); expect(p.locator('article.c')).to_have_count(1); p.fill('#q', '')
    c.locator('.nome').click(); p.click('#cX'); expect(p.locator('#aT')).to_have_text('Apagar Rui Silva?'); p.click('#aSim')
    expect(p.locator('article.c')).to_have_count(0); expect(e.aviso('Cliente apagado.')).to_be_visible()
    assert e.srv.contar('plano') == 0


def nomes_estranhos(e):
    p = e.p; e.entrar()
    for nome in (HTML, COMPRIDO): e.novo(nome, '', 1, dias_antes(e, 3))
    e.novo('=1+1', '', 3, dias_antes(e, 3))
    e.foto('01-lista'); e.cabe('lista com três avisos')
    for nome in (HTML, COMPRIDO):
        c = e.cartao(nome); c.locator('[data-corte]').click(); expect(e.aviso(f'Corte de {nome} registado')).to_be_visible(); e.foto(f'02-aviso-{len(nome)}'); e.cabe('aviso')
        c.locator('[data-corte]').click(); expect(p.locator('#aP')).to_contain_text(nome); e.foto(f'03-pergunta-{len(nome)}'); e.cabe('pergunta'); p.click('#dA button[value=nao]')
        c.locator('.nome').click(); expect(p.locator('#dC h2')).to_have_text(nome); e.foto(f'04-ficha-{len(nome)}'); e.cabe('ficha')
        p.click('#cR'); expect(p.locator('#rT')).to_have_text('Renovar ' + nome); e.foto(f'05-renovar-{len(nome)}'); e.cabe('renovar'); p.click('#dR [data-fechar]')
        p.click('#cE'); assert p.input_value('#nNome') == nome; p.click('#dN [data-fechar]')
        p.click('#cX'); expect(p.locator('#aT')).to_have_text(f'Apagar {nome}?'); e.foto(f'06-apagar-{len(nome)}'); e.cabe('apagar'); p.click('#dA button[value=nao]'); p.click('#cF')
    assert p.evaluate('window.furado') is None and p.locator('#app img[src=x], dialog img, #toast img').count() == 0
    p.click('#bDef'); p.click('#bCsv'); expect(e.aviso('Copiado')).to_be_visible()
    assert "'=1+1\t" in p.evaluate('navigator.clipboard.readText()')


def nome_comprido_no_aviso(e):
    """Um nome sem espaços não pode tapar o botão do aviso nem ficar cortado na pergunta, também sem rede."""
    p = e.p; e.entrar(); e.novo(COMPRIDO, '912345678', 1, dias_antes(e, 3)); falhas = []
    def ver(onde):
        try: e.cabe(onde)
        except AssertionError as erro: falhas.append(str(erro))
    b = e.cartao(COMPRIDO).locator('[data-corte]')
    p.route('**/api/**', nunca_chega); b.click(); expect(e.aviso(SEM)).to_be_visible(); e.foto('01-sem-rede'); ver('aviso sem rede'); p.unroute('**/api/**')
    e.acao(SEM, 'Repetir'); expect(e.aviso('registado')).to_be_visible(); ver('aviso')
    b.click(); expect(p.locator('#aP')).to_contain_text(COMPRIDO); ver('pergunta')
    assert not falhas, falhas


def toque_duplo(e):
    p = e.p; e.entrar(); e.novo('Rui', '', 1, dias_antes(e, 3)); e.calma(); pedidos = []
    p.on('request', lambda r: pedidos.append(r.post_data) if r.method == 'POST' else None)
    b = e.cartao('Rui').locator('[data-corte]')
    b.dblclick(); expect(e.cartao('Rui').locator('.car')).to_have_attribute('aria-label', '2 de 4 cortes usados'); e.calma()
    if p.locator('#dA').is_visible(): p.click('#dA button[value=nao]')
    assert e.srv.cortes() == 2, f'esperava 2 cortes, há {e.srv.cortes()}: {pedidos}'
    # Rede lenta: vários toques enquanto o primeiro pedido ainda vai a caminho.
    e.acao('Corte de Rui', 'Anular'); expect(e.aviso('Anulado.')).to_be_visible(); e.calma(); pedidos.clear(); presos = []
    p.route('**/cortes', lambda r: presos.append(r)); caixa = b.bounding_box()
    # Toques no sítio do botão: durante a escrita ele está desativado e o Playwright ficaria à espera.
    for _ in range(5): p.touchscreen.tap(caixa['x'] + 40, caixa['y'] + 20)
    p.wait_for_timeout(300); assert len(presos) == 1, f'saíram {len(presos)} pedidos'
    espera = e.cartao('Rui').locator('button.y'); expect(espera).to_have_text('A guardar…'); expect(espera).to_be_disabled()
    presos[0].continue_(); expect(e.aviso('Corte de Rui registado')).to_be_visible(); p.unroute('**/cortes'); assert e.srv.cortes() == 2
    # O mesmo em Guardar cliente e em Confirmar pagamento.
    p.click('#bNovo'); p.fill('#nNome', 'Ana'); p.locator('#nOk').dblclick(); expect(p.locator('#dN')).to_be_hidden(); e.calma()
    assert e.srv.contar('cliente') == 2
    e.cartao('Ana').locator('.nome').click(); p.click('#cR'); p.locator('#fR .y').dblclick(); expect(p.locator('#dR')).to_be_hidden(); e.calma()
    assert e.srv.sql("SELECT count(*)::int AS n FROM plano p JOIN cliente c ON c.id = p.cliente_id WHERE c.nome = 'Ana'")[0]['n'] == 2


def falha_de_rede(e):
    p = e.p; e.entrar(); e.novo('Rui', '', 1, dias_antes(e, 9)); e.calma(); c = e.cartao('Rui'); ids = []
    p.on('request', lambda r: ids.append((r.url.split('/')[-1], json.loads(r.post_data)['id'])) if r.method == 'POST' else None)
    # 1. O pedido nem chega ao servidor.
    p.route('**/api/**', nunca_chega); c.locator('[data-corte]').click()
    expect(e.aviso(SEM)).to_contain_text('Rui:'); e.foto('01-sem-rede'); e.cabe('aviso sem rede')
    e.usados('Rui', 1)
    p.unroute('**/api/**'); assert e.srv.cortes() == 1; e.acao(SEM, 'Repetir')
    expect(e.aviso('Corte de Rui registado')).to_be_visible(); expect(e.aviso(SEM)).to_have_count(0); assert e.srv.cortes() == 2; assert len(ids) == 2 and ids[0] == ids[1], ids
    # 2. Chega e fica guardado, mas a resposta perde-se, e a leitura do estado também falha: Repetir leva o mesmo id.
    def anular(): e.acao('Corte de Rui', 'Anular'); e.usados('Rui', 1); expect(e.aviso('Corte de Rui')).to_have_count(0); expect(e.aviso('Anulado.').first).to_be_visible(); e.calma(); ids.clear(); assert e.srv.cortes() == 1
    anular(); p.route('**/api/estado', nunca_chega); p.route('**/cortes', perder); c.locator('[data-corte]').click(); expect(e.aviso(SEM)).to_be_visible(); e.calma(); p.unroute('**/cortes'); p.unroute('**/api/estado')
    assert e.srv.cortes() == 2; e.acao(SEM, 'Repetir'); expect(e.aviso('Corte de Rui registado')).to_be_visible(); assert e.srv.cortes() == 2; assert len(ids) == 2 and ids[0] == ids[1], ids
    # 3. O mesmo, mas em vez de Repetir toca outra vez no botão do cartão: vai o mesmo id e não há pergunta.
    anular(); p.route('**/api/estado', nunca_chega); p.route('**/cortes', perder); c.locator('[data-corte]').click(); expect(e.aviso(SEM)).to_be_visible(); e.calma(); p.unroute('**/cortes'); p.unroute('**/api/estado')
    c.locator('[data-corte]').click(); expect(e.aviso('Corte de Rui registado')).to_be_visible(); expect(e.aviso(SEM)).to_have_count(0); expect(p.locator('#dA')).to_be_hidden()
    assert e.srv.cortes() == 2, 'cobrou um corte a mais'; assert len(ids) == 2 and ids[0] == ids[1], ids
    # 4. Só a resposta se perde: a leitura do estado que vem a seguir mostra que afinal ficou, e o Anular funciona.
    anular(); p.route('**/cortes', perder); c.locator('[data-corte]').click(); expect(e.aviso('Corte de Rui registado')).to_be_visible(); expect(e.aviso(SEM)).to_have_count(0); p.unroute('**/cortes')
    e.usados('Rui', 2); anular(); e.usados('Rui', 1)
    # 5. Novo cliente: resposta perdida, a janela fica aberta e Guardar outra vez não duplica.
    p.click('#bNovo'); p.fill('#nNome', 'Ana'); p.fill('#nTel', '912345678'); p.route('**/api/clientes', perder); p.click('#nOk')
    expect(p.locator('#nErro')).to_contain_text(SEM); e.foto('03-novo-sem-resposta'); p.unroute('**/api/clientes'); p.click('#nOk'); expect(p.locator('#dN')).to_be_hidden()
    assert e.srv.contar('cliente') == 2
    # 6. Renovação: igual.
    c.locator('.nome').click(); p.click('#cR'); p.route('**/planos', perder); p.click('#fR .y'); expect(p.locator('#rErro')).to_contain_text(SEM); p.unroute('**/planos')
    p.click('#fR .y'); expect(p.locator('#dR')).to_be_hidden(); assert e.srv.contar('plano') == 3; p.click('#cF')
    # 7. Um 500 conta como incerto; e abrir a página sem rede tem saída.
    p.route('**/cortes', lambda r: r.fulfill(status=500, json={'erro': 'erro_interno', 'mensagem': 'x'})); c.locator('[data-corte]').click(); expect(e.aviso(SEM).locator('[data-acao]')).to_have_text('Repetir'); p.unroute('**/cortes')
    p.route('**/api/estado', nunca_chega); p.reload(); expect(p.locator('#bTentar')).to_be_visible(); e.foto('04-abrir-sem-rede'); p.unroute('**/api/estado'); p.click('#bTentar'); expect(p.locator('article.c')).to_have_count(2)


def dois_separadores(e):
    p = e.p; e.entrar(); e.novo('Rui', '', 3, dias_antes(e, 5)); q = e.separador(); q.goto(BASE); expect(e.cartao('Rui', q)).to_be_visible()
    e.cartao('Rui').locator('[data-corte]').click(); expect(e.cartao('Rui').locator('[data-ren]')).to_be_visible()
    # q ainda mostra 3 de 4: o servidor recusa e o ecrã acerta-se.
    e.cartao('Rui', q).locator('[data-corte]').click(); expect(e.aviso('já não tem cortes', q)).to_be_visible(); e.foto('01-recusado', q)
    expect(e.cartao('Rui', q).locator('[data-ren]')).to_be_visible(); assert e.srv.cortes() == 4
    # Os dois renovam: em "sem prazo" são dois pagamentos válidos, por isso q tem de ver o de p.
    e.cartao('Rui').locator('[data-ren]').click(); p.uncheck('#rCorta'); p.click('#fR .y'); expect(p.locator('#dR')).to_be_hidden()
    # p apaga o cliente; q abre a ficha antiga e tenta renovar.
    e.cartao('Rui').locator('.nome').click(); p.click('#cX'); p.click('#aSim'); expect(p.locator('article.c')).to_have_count(0)
    e.cartao('Rui', q).locator('.nome').click(); q.click('#cR'); q.click('#fR .y')
    expect(q.locator('#rErro')).to_contain_text('já foi apagado'); e.foto('02-apagado', q); q.click('#dR [data-fechar]'); expect(q.locator('article.c')).to_have_count(0)
    # p sai: q não pode continuar a gravar.
    p.click('#bDef'); p.click('#bSair'); expect(p.locator('#entrada')).to_be_visible()
    q.click('#bNovo'); q.fill('#nNome', 'Depois de sair'); q.click('#nOk'); expect(q.locator('#entrada')).to_be_visible(); expect(q.locator('#eNota')).to_contain_text('A sessão acabou')
    assert e.srv.contar('cliente') == 0


def renovar_ecra_desatualizado(e):
    """Dois separadores com o mesmo plano gasto: renova-se num; o outro ainda mostra Renovar, e o servidor pergunta antes de gravar."""
    p = e.p; e.entrar(); e.novo('Rui', '', 4, dias_antes(e, 5)); q = e.separador(); q.goto(BASE); expect(e.cartao('Rui', q)).to_be_visible()
    e.cartao('Rui').locator('[data-ren]').click(); p.click('#fR .y'); expect(p.locator('#dR')).to_be_hidden()
    e.cartao('Rui', q).locator('[data-ren]').click(); q.click('#fR .y'); expect(q.locator('#aT')).to_have_text('Já tem um corte hoje'); e.foto('01-segunda-renovacao', q)
    q.click('#dA button[value=nao]'); e.calma(q); n = e.srv.contar('plano')
    assert n == 2, f'ficaram {n} planos sem nenhum aviso de que já estava renovado'


def sessao_acabada(e):
    p = e.p; e.entrar(); e.novo('Rui', '912345678', 1, dias_antes(e, 5)); e.calma(); e.srv.sql('DELETE FROM sessao')
    def voltar(): p.fill('#eNome', 'dono'); p.fill('#ePass', e.srv.password); p.click('#fE button'); expect(e.cartao('Rui')).to_be_visible(); e.calma()
    e.cartao('Rui').locator('[data-corte]').click(); expect(p.locator('#entrada')).to_be_visible(); expect(p.locator('#eNota')).to_have_text('A sessão acabou. Entra outra vez e confirma se o último registo ficou guardado.'); e.foto('01-acabou')
    assert e.srv.cortes() == 1; assert 'Rui' not in p.content() and '912' not in p.content()
    voltar()
    e.cartao('Rui').locator('[data-corte]').click(); expect(e.aviso('Corte de Rui registado')).to_be_visible(); assert e.srv.cortes() == 2
    # Só a ler, sem nada por confirmar, a frase é a curta.
    e.calma(); e.srv.sql('DELETE FROM sessao'); e.atualizar(); expect(p.locator('#eNota')).to_have_text('A sessão acabou. Entra outra vez.'); voltar()
    # Com a ficha aberta e uma janela por cima.
    e.cartao('Rui').locator('.nome').click(); p.click('#cE'); e.srv.sql('DELETE FROM sessao'); p.fill('#nNome', 'Segredo'); p.click('#nOk')
    expect(p.locator('#entrada')).to_be_visible(); assert p.locator('dialog[open]').count() == 0; assert 'Segredo' not in p.content()
    assert p.evaluate("[...document.querySelectorAll('input')].every(i => !i.value || i.type === 'checkbox')")
    voltar()
    # 31 dias sem uso, pelo relógio do servidor.
    e.srv.mandar(dias=31); e.cartao('Rui').locator('.nome').click(); p.click('#cX'); p.click('#aSim'); expect(p.locator('#entrada')).to_be_visible(); assert e.srv.contar('cliente') == 1


def voltar_depois_de_sair(e):
    p = e.p; e.entrar(); e.novo('Rui Segredo', '912345678', 1)
    p.goto(BASE + '/logo.svg'); p.go_back(); expect(e.cartao('Rui Segredo')).to_be_visible()
    p.click('#bDef'); p.click('#bSair'); expect(p.locator('#entrada')).to_be_visible(); expect(p.locator('#eNota')).to_have_text('Saíste da conta.'); e.foto('01-saiu')
    assert 'Segredo' not in p.content()
    for _ in range(2):
        p.go_back(); p.wait_for_timeout(500)
        if p.url.rstrip('/') == BASE: assert 'Segredo' not in p.content(); expect(p.locator('#app')).to_be_hidden()
    p.goto(BASE); expect(p.locator('#entrada')).to_be_visible(); expect(p.locator('#app')).to_be_hidden(); e.foto('02-voltou')
    assert e.ctx.request.get(BASE + '/api/estado').status == 401


def prazo_e_viragem_do_dia(e):
    """Página aberta de um dia para o outro: ao voltar a ela mostra o dia e o prazo novos."""
    p = e.p; e.entrar(); p.click('#bDef'); p.select_option('#dPrazo', 'perde'); p.click('#fD .y'); expect(p.locator('#dD')).to_be_hidden()
    e.novo('Rui', '', 1); expect(e.cartao('Rui').locator('.est')).to_contain_text('até'); e.calma(); e.srv.mandar(dias=27)
    e.atualizar(); e.calma(); expect(e.cartao('Rui').locator('[data-corte]')).to_be_visible()
    e.srv.mandar(dias=32); e.srv.sql("UPDATE sessao SET usada_em = now() + interval '32 days'"); e.atualizar()
    expect(e.cartao('Rui').locator('.est')).to_contain_text('Acabou o prazo'); expect(e.cartao('Rui').locator('[data-ren]')).to_be_visible(); e.foto('01-expirado')
    e.cartao('Rui').locator('.nome').click(); limite = p.get_attribute('#cDia', 'max'); assert limite == e.srv.sql("SELECT to_char(pago + interval '1 month', 'YYYY-MM-DD') AS d FROM plano")[0]['d']
    p.fill('#cDia', limite); p.click('#cG'); expect(e.aviso('Corte de Rui registado')).to_be_visible(); assert e.srv.cortes() == 2


def dois_clientes_rede_lenta(e):
    """Dois cortes de clientes diferentes a caminho ao mesmo tempo, e as respostas chegam pela ordem trocada."""
    p = e.p; e.entrar()
    for nome in ('Ana', 'Rui'): e.novo(nome, '', 1, dias_antes(e, 5))
    e.calma(); presos = []; p.route('**/cortes', lambda r: presos.append(r))
    for nome in ('Ana', 'Rui'): e.cartao(nome).locator('[data-corte]').click()
    for nome in ('Ana', 'Rui'): expect(e.cartao(nome).locator('button.y')).to_have_text('A guardar…')
    p.wait_for_timeout(200); assert len(presos) == 2, f'saíram {len(presos)} pedidos'; e.foto('01-a-guardar'); assert e.srv.cortes() == 2
    presos[1].continue_(); expect(e.aviso('Corte de Rui registado')).to_be_visible(); e.usados('Rui', 2)
    expect(e.cartao('Rui').locator('button.y')).to_have_text('Registar corte'); expect(e.cartao('Ana').locator('button.y')).to_have_text('A guardar…')
    presos[0].continue_(); expect(e.aviso('Corte de Ana registado')).to_be_visible(); e.usados('Ana', 2); e.calma(); e.usados('Rui', 2)
    expect(e.aviso('Corte de Rui registado')).to_be_visible(); e.foto('02-dois-avisos'); e.cabe('dois avisos')
    assert por_cliente(e) == {'Ana': [2], 'Rui': [2]}, por_cliente(e)
    p.unroute('**/cortes'); p.reload(); e.usados('Ana', 2); e.usados('Rui', 2)


def anular_durante_outra_escrita(e):
    """Anular o corte do Rui enquanto o da Ana ainda vai a caminho: nenhum espera pelo outro nem se perde."""
    p = e.p; e.entrar()
    for nome in ('Ana', 'Rui'): e.novo(nome, '', 1, dias_antes(e, 5))
    e.cartao('Rui').locator('[data-corte]').click(); expect(e.aviso('Corte de Rui registado')).to_be_visible(); e.calma()
    presos = []; p.route('**/cortes', lambda r: presos.append(r)); e.cartao('Ana').locator('[data-corte]').click()
    expect(e.cartao('Ana').locator('button.y')).to_have_text('A guardar…')
    e.acao('Corte de Rui', 'Anular'); expect(e.aviso('Anulado.')).to_be_visible(); e.usados('Rui', 1)
    assert por_cliente(e) == {'Ana': [1], 'Rui': [1]}, por_cliente(e); expect(e.cartao('Ana').locator('button.y')).to_have_text('A guardar…')
    presos[0].continue_(); expect(e.aviso('Corte de Ana registado')).to_be_visible(); e.calma(); p.unroute('**/cortes')
    e.usados('Ana', 2); e.usados('Rui', 1); assert por_cliente(e) == {'Ana': [2], 'Rui': [1]}, por_cliente(e)


def reabrir_janela_por_confirmar(e):
    """Renovar e Novo cliente sem resposta, janela fechada e aberta outra vez, confirmada de novo: um só pagamento."""
    p = e.p; e.entrar(); e.novo('Rui', '', 4, dias_antes(e, 5)); e.calma()
    for nome, rota in (('gravou', perder), ('nunca chegou', nunca_chega)):
        # Renovação. Sem leitura do estado, a página não tem como saber se ficou.
        if nome == 'nunca chegou': e.srv.sql('DELETE FROM cliente'); p.reload(); e.novo('Rui', '', 4, dias_antes(e, 5)); e.calma()
        p.route('**/api/estado', nunca_chega); p.route('**/planos', rota)
        e.cartao('Rui').locator('[data-ren]').click(); p.fill('#rPreco', '45.5'); p.click('#fR .y'); expect(p.locator('#rErro')).to_contain_text(SEM); e.calma()
        assert e.srv.contar('plano') == (2 if rota is perder else 1), nome
        p.click('#dR [data-fechar]'); expect(p.locator('#dR')).to_be_hidden(); p.unroute('**/planos')
        e.cartao('Rui').locator('[data-ren]').click(); expect(p.locator('#rErro')).to_contain_text('ficou por confirmar'); assert p.input_value('#rPreco') == '45.5'; e.foto('01-renovar-reaberto'); e.cabe('renovar reaberto')
        p.click('#fR .y'); expect(p.locator('#dR')).to_be_hidden(); expect(e.aviso('Plano de Rui renovado: 45,50')).to_be_visible(); p.unroute('**/api/estado')
        pagos = e.srv.sql('SELECT preco_centimos AS c FROM plano ORDER BY ordem'); assert [x['c'] for x in pagos] == [5000, 4550], (nome, pagos)
        # Novo cliente.
        p.route('**/api/estado', nunca_chega); p.route('**/api/clientes', rota)
        p.click('#bNovo'); p.fill('#nNome', 'Ana'); p.fill('#nTel', '912345678'); p.select_option('#nUsados', '2'); p.click('#nOk'); expect(p.locator('#nErro')).to_contain_text(SEM); e.calma()
        p.click('#dN [data-fechar]'); expect(p.locator('#dN')).to_be_hidden(); p.unroute('**/api/clientes')
        p.click('#bNovo'); expect(p.locator('#nErro')).to_contain_text('ficou por confirmar'); assert [p.input_value(x) for x in ('#nNome', '#nTel', '#nUsados')] == ['Ana', '912345678', '2']
        p.click('#nOk'); expect(p.locator('#dN')).to_be_hidden(); expect(e.aviso('Ana ficou com o plano ativo')).to_be_visible(); p.unroute('**/api/estado')
        assert por_cliente(e) == {'Ana': [2], 'Rui': [4, 1]}, (nome, por_cliente(e))
        # Confirmado, o rascunho acabou: a janela seguinte vem limpa.
        p.click('#bNovo'); assert p.input_value('#nNome') == ''; expect(p.locator('#nErro')).to_be_hidden(); p.click('#dN [data-fechar]')
    # Com a leitura do estado a funcionar, a própria página descobre que o pagamento ficou guardado.
    e.srv.sql('DELETE FROM cliente'); p.reload(); e.novo('Rui', '', 4, dias_antes(e, 5)); e.calma(); p.route('**/planos', perder)
    e.cartao('Rui').locator('[data-ren]').click(); p.click('#fR .y'); expect(p.locator('#rErro')).to_contain_text(SEM); e.calma(); p.unroute('**/planos'); p.click('#dR [data-fechar]')
    expect(e.aviso('Renovação de Rui: afinal ficou guardado.')).to_be_visible(); e.usados('Rui', 1); assert e.srv.contar('plano') == 2


def repetir_depois_da_meia_noite(e):
    """O corte foi tentado a 10 de julho às 23:59 de Lisboa e repetido já a 11: fica a 10, tenha ou não chegado à primeira."""
    p = e.p; dias = "SELECT to_char(dia, 'YYYY-MM-DD') AS d FROM corte ORDER BY n"
    for nome, rota in (('nunca chegou', nunca_chega), ('gravou', perder)):
        e.hora('2027-07-10T22:59:30Z')
        if nome == 'gravou': e.srv.sql('DELETE FROM cliente')
        e.srv.sql('DELETE FROM sessao'); e.entrar(); e.novo('Rui', '', 1, '2027-07-05'); e.calma()
        p.route('**/api/estado', nunca_chega); p.route('**/cortes', rota); e.cartao('Rui').locator('[data-corte]').click(); expect(e.aviso(SEM)).to_be_visible(); e.calma()
        e.hora('2027-07-10T23:00:30Z'); p.unroute('**/cortes'); p.unroute('**/api/estado')
        if nome == 'nunca chegou':  # A página já sabe que mudou o dia, e mesmo assim repete com o dia original.
            e.atualizar(); e.calma()
        e.acao(SEM, 'Repetir'); expect(e.aviso('Corte de Rui registado')).to_be_visible(); assert [x['d'] for x in e.srv.sql(dias)] == ['2027-07-05', '2027-07-10'], (nome, e.srv.sql(dias))
    # O corte seguinte, já no dia 11, é outro e fica a 11 sem perguntas.
    e.calma(); e.cartao('Rui').locator('[data-corte]').click(); e.usados('Rui', 3); assert e.srv.sql(dias)[-1]['d'] == '2027-07-11'


def pagina_de_ontem_sem_rede(e):
    """A página ficou aberta de ontem; hoje toca-se em Registar corte sem rede e repete-se: o corte é de hoje, não de ontem."""
    p = e.p
    for nome, rota in (('gravou', perder), ('nunca chegou', nunca_chega)):
        e.hora('2027-07-10T17:00:00Z'); e.srv.sql('DELETE FROM cliente'); e.srv.sql('DELETE FROM sessao'); e.entrar(); e.novo('Rui', '', 1, '2027-07-05'); e.calma()
        e.hora('2027-07-11T09:00:00Z'); p.route('**/api/estado', nunca_chega); p.route('**/cortes', rota)
        e.cartao('Rui').locator('[data-corte]').click(); expect(e.aviso(SEM)).to_be_visible(); e.calma(); p.unroute('**/cortes'); p.unroute('**/api/estado')
        e.acao(SEM, 'Repetir'); expect(e.aviso('Corte de Rui registado')).to_be_visible(); e.usados('Rui', 2)
        dias = [x['d'] for x in e.srv.sql("SELECT to_char(dia, 'YYYY-MM-DD') AS d FROM corte ORDER BY n")]
        assert dias == ['2027-07-05', '2027-07-11'], f'{nome}: o corte feito e repetido a 2027-07-11 ficou a {dias[1:]}'


def relogio_do_telemovel_adiantado(e):
    """Com o telemóvel uns dias à frente, o corte fica no dia do servidor em vez de ser recusado."""
    p = e.p; e.entrar(); e.novo('Rui', '', 1, dias_antes(e, 5)); e.calma(); hoje = dias_antes(e, 0)
    p.clock.set_system_time('2031-01-01T12:00:00Z'); e.cartao('Rui').locator('[data-corte]').click(); expect(e.aviso('Corte de Rui registado')).to_be_visible()
    assert e.srv.sql("SELECT to_char(dia, 'YYYY-MM-DD') AS d FROM corte ORDER BY n")[-1]['d'] == hoje


def aviso_antigo_nao_desfaz_o_novo(e):
    """Só o aviso mais recente de cada cliente pode anular. O de outro cliente fica."""
    p = e.p; e.entrar(); e.novo('Ana', '', 1, dias_antes(e, 5)); e.novo('Rui', '', 3, dias_antes(e, 5))
    # Criação seguida de corte: o Anular da criação apagaria o cliente com o corte.
    e.cartao('Rui').locator('[data-corte]').click(); expect(e.aviso('Corte de Rui registado')).to_be_visible(); expect(e.aviso('Rui ficou com')).to_have_count(0); expect(e.aviso('Ana ficou com')).to_be_visible(); e.foto('01-avisos')
    # Corte seguido de renovação: o do corte sai.
    e.cartao('Rui').locator('[data-ren]').click(); p.uncheck('#rCorta'); p.click('#fR .y'); expect(e.aviso('Plano de Rui renovado')).to_be_visible(); expect(e.aviso('Corte de Rui')).to_have_count(0)
    # Renovação seguida de corte: anular desfaz só o corte, e o plano pago continua.
    e.cartao('Rui').locator('.nome').click(); p.fill('#cDia', p.get_attribute('#cDia', 'min')); p.click('#cG'); p.click('#aSim')  # É hoje, e hoje já cortou.
    expect(e.aviso('Corte de Rui registado')).to_be_visible(); expect(e.aviso('Plano de Rui')).to_have_count(0); assert por_cliente(e) == {'Ana': [1], 'Rui': [4, 1]}, por_cliente(e)
    e.acao('Corte de Rui', 'Anular'); expect(e.aviso('Anulado.')).to_be_visible(); assert por_cliente(e) == {'Ana': [1], 'Rui': [4, 0]}, por_cliente(e)
    expect(e.cartao('Ana')).to_be_visible()


def repetir_antigo_nao_apaga_o_novo(e):
    """Anular a criação ficou sem resposta e sem efeito; regista-se um corte. Repetir esse aviso não pode levar o corte novo."""
    p = e.p; e.entrar(); e.novo('Rui', '', 1, dias_antes(e, 5)); e.calma()
    p.route(re.compile(r'/api/clientes/[^/]+$'), nunca_chega); e.acao('Rui ficou com', 'Anular'); expect(e.aviso(SEM)).to_be_visible(); e.calma(); p.unroute(re.compile(r'/api/clientes/[^/]+$')); assert e.srv.contar('cliente') == 1
    e.cartao('Rui').locator('[data-corte]').click(); expect(e.aviso('Corte de Rui registado')).to_be_visible(); e.calma(); e.foto('01-dois-avisos'); assert e.srv.cortes() == 2
    antigo = e.aviso(SEM).locator('[data-acao]')
    if antigo.count(): antigo.click(); e.calma()
    if p.locator('#dA').is_visible(): return  # Perguntar antes de apagar também serve.
    assert (e.srv.contar('cliente'), e.srv.cortes()) == (1, 2), f'Repetir apagou o cliente, o pagamento e o corte novo: {por_cliente(e)}'


def anulacao_por_confirmar(e):
    """Uma anulação sem resposta diz o que faz repetir, larga-se se entretanto se registar mais, e resolve-se sozinha se afinal ficou."""
    p = e.p; e.entrar(); e.novo('Rui', '', 1, dias_antes(e, 5)); e.calma(); um = re.compile(r'/api/clientes/[^/]+$')
    p.route(um, nunca_chega); e.acao('Rui ficou com', 'Anular'); expect(e.aviso('Repetir volta a tentar anular')).to_be_visible(); e.cabe('anulação sem resposta'); e.calma(); p.unroute(um)
    e.cartao('Rui').locator('[data-corte]').click(); expect(e.aviso('Rui: não anulei: entretanto registaste mais coisas.')).to_be_visible(); expect(e.aviso(SEM)).to_have_count(0); e.foto('01-largada')
    # Apagar cliente, confirmado, sem resposta: também não se pode repetir depois de outro corte.
    e.cartao('Rui').locator('.nome').click(); p.click('#cX'); p.route(um, nunca_chega); p.click('#aSim'); expect(e.aviso('Repetir volta a tentar apagar')).to_be_visible(); e.calma(); p.unroute(um)
    e.cartao('Rui').locator('[data-corte]').click(); p.click('#aSim'); expect(e.aviso('Rui: não apaguei')).to_be_visible(); expect(e.aviso(SEM)).to_have_count(0); assert por_cliente(e) == {'Rui': [3]}
    # O corte foi mesmo anulado e só a resposta se perdeu.
    e.calma(); p.route(re.compile('/cortes/'), perder); e.acao('Corte de Rui', 'Anular'); expect(e.aviso('Anulado.')).to_be_visible(); expect(e.aviso(SEM)).to_have_count(0); assert por_cliente(e) == {'Rui': [2]}


def resposta_depois_de_sair(e):
    """A sessão acaba com pedidos a caminho: o que chegar depois não pode pôr nomes no ecrã de entrada."""
    p = e.p; e.entrar()
    for nome in ('Ana Segredo', 'Rui Segredo'): e.novo(nome, '912345678' if nome[0] == 'A' else '', 1, dias_antes(e, 5))
    e.calma(); presos = []; p.route('**/cortes', lambda r: presos.append(r)); p.route('**/api/clientes', lambda r: presos.append(r))
    for nome in ('Ana Segredo', 'Rui Segredo'): e.cartao(nome).locator('[data-corte]').click()
    p.click('#bNovo'); p.fill('#nNome', 'Zé Segredo'); p.click('#nOk'); p.wait_for_timeout(200); assert len(presos) == 3
    e.srv.sql('DELETE FROM sessao'); presos[0].continue_(); expect(p.locator('#entrada')).to_be_visible(); p.fill('#eNome', 'dono')
    presos[1].continue_(); presos[2].abort(); e.calma(); p.wait_for_timeout(200); e.foto('01-entrada')
    assert 'Segredo' not in p.content() and '912' not in p.content(); expect(p.locator('#toast')).to_be_hidden()
    expect(p.locator('#eNota')).to_contain_text('A sessão acabou'); assert p.input_value('#eNome') == 'dono'
    assert p.locator('#rE').text_content() == '–' and p.locator('#filtros button').count() == 0


def renovacao_lenta_outro_cliente(e):
    """Enquanto a renovação da Ana vai a caminho, a janela do Rui funciona."""
    p = e.p; e.entrar()
    for nome in ('Ana', 'Rui'): e.novo(nome, '', 4, dias_antes(e, 5))
    e.calma(); presos = []; p.route('**/planos', lambda r: r.continue_() if presos else presos.append(r))
    e.cartao('Ana').locator('[data-ren]').click(); p.click('#rOk'); expect(p.locator('#rOk')).to_have_text('A guardar…'); expect(p.locator('#rOk')).to_be_disabled(); p.click('#dR [data-fechar]')
    e.cartao('Rui').locator('[data-ren]').click(); expect(p.locator('#rOk')).to_have_text('Confirmar pagamento'); expect(p.locator('#rOk')).to_be_enabled(); p.click('#rOk'); expect(p.locator('#dR')).to_be_hidden()
    presos[0].continue_(); expect(e.aviso('Plano de Ana renovado')).to_be_visible(); assert por_cliente(e) == {'Ana': [4, 1], 'Rui': [4, 1]}


def foco_do_teclado(e):
    p = e.p; e.entrar(); e.novo('Rui', '', 1, dias_antes(e, 5)); e.calma(); foco = lambda: p.evaluate('document.activeElement?.dataset?.k ?? ""')
    b = e.cartao('Rui').locator('[data-corte]'); b.focus(); quem = foco(); presos = []; p.route('**/cortes', lambda r: presos.append(r))
    p.keyboard.press('Enter'); expect(e.cartao('Rui').locator('button.y')).to_have_text('A guardar…'); assert foco() == quem; p.keyboard.press('Enter'); p.wait_for_timeout(100); assert len(presos) == 1
    presos[0].continue_(); e.usados('Rui', 2); e.calma(); p.unroute('**/cortes'); assert foco() == quem, 'perdeu o foco depois do corte'
    p.keyboard.press('Enter'); expect(p.locator('#dA')).to_be_visible(); p.keyboard.press('Escape'); expect(p.locator('#dA')).to_be_hidden(); e.calma(); assert foco() == quem, 'perdeu o foco depois da pergunta'


def confirmacao_presa_a_data(e):
    """Aceitar um segundo corte num dia não vale para outro dia escolhido depois."""
    p = e.p; ontem, hoje = dias_antes(e, 1), dias_antes(e, 0); e.entrar(); e.novo('Rui', '', 1, ontem); e.cartao('Rui').locator('[data-corte]').click(); e.usados('Rui', 2); e.calma()
    e.cartao('Rui').locator('.nome').click(); p.click('#cR'); p.check('#rCorta'); pedidos = []
    p.route('**/planos', lambda r: (pedidos.append(json.loads(r.request.post_data)), r.abort() if pedidos[-1]['confirmar'] else r.continue_()))
    p.click('#rOk'); p.click('#aSim'); expect(p.locator('#rErro')).to_contain_text(SEM); e.calma()
    p.fill('#rPago', ontem); p.click('#rOk'); expect(p.locator('#dA')).to_be_visible()
    assert [(x['pago'], x['confirmar']) for x in pedidos] == [(hoje, False), (hoje, True), (ontem, False)], pedidos


def totais_desatualizados(e):
    """O corte fica guardado, mas os totais não se conseguem ler: aparece a barra, e Atualizar resolve."""
    p = e.p; e.entrar(); e.novo('Rui', '', 3, dias_antes(e, 5)); e.calma(); expect(p.locator('#velho')).to_be_hidden()
    p.route('**/api/estado', nunca_chega); e.cartao('Rui').locator('[data-corte]').click(); expect(e.aviso('Corte de Rui registado')).to_be_visible(); expect(p.locator('#velho')).to_be_visible(); e.usados('Rui', 4)
    expect(p.locator('#rR')).to_have_text('0'); e.foto('01-barra'); e.cabe('barra'); p.click('#bAtualizar'); e.calma(); expect(p.locator('#velho')).to_be_visible()
    p.unroute('**/api/estado'); p.click('#bAtualizar'); expect(p.locator('#velho')).to_be_hidden(); expect(p.locator('#rR')).to_have_text('1')


def por_cliente(e):
    """Cortes de cada plano, por cliente, lidos na base de dados."""
    linhas = e.srv.sql('SELECT c.nome, count(k.id)::int AS n FROM cliente c JOIN plano p ON p.cliente_id = c.id LEFT JOIN corte k ON k.plano_id = p.id GROUP BY c.nome, p.id ORDER BY c.nome, p.ordem')
    return {x['nome']: [y['n'] for y in linhas if y['nome'] == x['nome']] for x in linhas}


CENARIOS = [fluxo_principal, nomes_estranhos, nome_comprido_no_aviso, toque_duplo, falha_de_rede, dois_separadores, renovar_ecra_desatualizado, sessao_acabada, voltar_depois_de_sair, prazo_e_viragem_do_dia,
            dois_clientes_rede_lenta, anular_durante_outra_escrita, reabrir_janela_por_confirmar, repetir_depois_da_meia_noite, pagina_de_ontem_sem_rede, relogio_do_telemovel_adiantado, aviso_antigo_nao_desfaz_o_novo, repetir_antigo_nao_apaga_o_novo, totais_desatualizados,
            anulacao_por_confirmar, resposta_depois_de_sair, renovacao_lenta_outro_cliente, foco_do_teclado, confirmacao_presa_a_data]
so = os.environ.get('CENARIO')
passou, falhou = 0, []
srv = Servidor()
try:
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome')
        for largura in (390, 360):
            for cenario in CENARIOS:
                if so and so != cenario.__name__: continue
                srv.mandar(dias=0)
                for s in ('DELETE FROM cliente', 'DELETE FROM sessao', "UPDATE definicoes SET preco_centimos = 5000, cortes = 4, prazo = 'nenhum'"): srv.sql(s)
                e = Ecra(browser, srv, largura, cenario.__name__)
                try:
                    cenario(e); assert not e.problemas, e.problemas
                    passou += 1; print(f'ok     {largura} {cenario.__name__}', flush=True)
                except Exception as erro:
                    falhou.append(f'{largura} {cenario.__name__}'); e.foto('FALHA')
                    linha = [f.lineno for f in traceback.extract_tb(erro.__traceback__) if f.filename.endswith('ecra.py')][-1]
                    print(f'FALHOU {largura} {cenario.__name__}, linha {linha}: {str(erro)[:600]}', flush=True)
                e.ctx.close()
        browser.close()
finally:
    srv.fechar()
print(f'{passou} passaram, {len(falhou)} falharam. Imagens em {IMAGENS}')
sys.exit(1 if falhou else 0)
