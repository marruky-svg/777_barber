"""Percorre a app construída (dist/) no Chrome, servida numa subpasta como no GitHub Pages.

Uso: npm run build && python3 testes/ecra.py [pasta para as imagens]
Precisa de: pip install playwright. Usa o Chrome instalado (variável CHROME para outro caminho).
"""
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from datetime import date, timedelta
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

RAIZ = Path(__file__).resolve().parent.parent
IMAGENS = Path(sys.argv[1]) if len(sys.argv) > 1 else None
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'
MESES = 'janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro'.split()
HOJE = date.today()
problemas: list[str] = []


def dia(n):
    return (HOJE - timedelta(days=n)).isoformat()


def extenso(iso):
    a, m, d = map(int, iso.split('-'))
    return f'{d} de {MESES[m - 1]}' + ('' if a == HOJE.year else f' de {a}')


class Servidor:
    def __init__(self, pasta):
        with socket.socket() as s:
            s.bind(('127.0.0.1', 0))
            self.porta = s.getsockname()[1]
        self.pasta = pasta
        self.url = f'http://localhost:{self.porta}/planos/'
        self.ligar()

    def ligar(self):
        self.processo = subprocess.Popen(['node', RAIZ / 'scripts/servir.mjs', str(self.porta)],
                                         env={**os.environ, 'PASTA': str(self.pasta)}, stdout=subprocess.PIPE)
        self.processo.stdout.readline()

    def desligar(self):
        self.processo.terminate()
        self.processo.wait()


def vigiar(contexto, url):
    contexto.on('request', lambda r: None if r.url.startswith((url, 'blob:')) else problemas.append(f'pedido externo: {r.url}'))
    contexto.on('console', lambda m: problemas.append(f'consola: {m.text}') if m.type in ('error', 'warning') else None)
    contexto.on('weberror', lambda e: problemas.append(f'erro: {e.error}'))


def foto(p, nome):
    """Guarda a imagem e confirma que nada sai do ecrã para o lado nem há alvos pequenos."""
    p.wait_for_timeout(250)
    largura = p.viewport_size['width']
    fora = p.evaluate('''() => {
      const w = innerWidth, maus = [];
      if (document.documentElement.scrollWidth > w) maus.push('página com ' + document.documentElement.scrollWidth);
      const topo = document.querySelector('dialog[open]') ?? document;
      for (const e of topo.querySelectorAll('*')) { const r = e.getBoundingClientRect();
        if (r.width && (r.right > w + 1 || r.left < -1) && !e.closest('svg')) maus.push(e.tagName + '.' + e.className + ' ' + Math.round(r.right)); }
      for (const e of topo.querySelectorAll('button,a,select,input:not([type=checkbox]):not([type=radio])')) { const r = e.getBoundingClientRect();
        if (r.width && (r.width < 43.9 || r.height < 43.9)) maus.push('alvo pequeno: ' + e.textContent.slice(0, 30) + ' ' + r.width + 'x' + r.height); }
      return maus.slice(0, 5); }''')
    if fora:
        problemas.append(f'{nome} a {largura}px: {fora}')
    if IMAGENS:
        IMAGENS.mkdir(parents=True, exist_ok=True)
        p.screenshot(path=IMAGENS / f'{nome}-{largura}.png')


def aviso(p, texto):
    expect(p.locator('#aviso')).to_contain_text(texto)


def confirmar(p, botao):
    p.wait_for_timeout(500)  # os botões de confirmação ignoram toques imediatos
    p.get_by_role('button', name=botao, exact=True).click()


def cartao(p, nome):
    return p.locator('article', has=p.get_by_role('link', name=nome, exact=True))


def novo(p, nome, usados='1', pago=None, telemovel='', tipo=None):
    p.get_by_role('button', name='Novo cliente').click()
    d = p.locator('dialog')
    d.get_by_label('Nome').fill(nome)
    d.get_by_label('Telemóvel').fill(telemovel)
    if tipo:
        d.get_by_label('Tipo de plano').select_option(label=tipo)
    if pago:
        d.get_by_label('Pagou em').fill(pago)
    d.get_by_label('Cortes já usados').select_option(usados)
    return d


def guardar_novo(p, d):
    d.get_by_role('button', name='Guardar cliente').click()
    expect(d).to_have_count(0)


def percurso(navegador, largura):
    pasta = Path(tempfile.mkdtemp(prefix='planos-'))
    shutil.copytree(RAIZ / 'dist', pasta / 'dist')
    servidor = Servidor(pasta / 'dist')
    contexto = navegador.new_context(viewport={'width': largura, 'height': 780}, user_agent=UA, has_touch=True, is_mobile=True,
                                     device_scale_factor=2, locale='pt-PT', accept_downloads=True)
    contexto.set_default_timeout(6000)
    vigiar(contexto, servidor.url)
    p = contexto.new_page()
    try:
        p.goto(servidor.url)
        expect(p.get_by_role('heading', name='Primeiro, instala a app')).to_be_visible()
        foto(p, '01-instalar')
        p.get_by_role('button', name='Continuar mesmo assim').click()
        expect(p.get_by_role('heading', name='Ainda não há clientes')).to_be_visible()
        foto(p, '02-vazio')

        # Tipo de plano novo
        p.get_by_role('link', name='Definições').click()
        p.get_by_role('button', name='Novo tipo de plano').click()
        d = p.locator('dialog')
        d.get_by_label('Nome').fill('Corte e barba')
        d.get_by_label('Preço').fill('12,345')
        d.get_by_label('Número de cortes').fill('2')
        d.get_by_role('button', name='Guardar').click()
        expect(d.get_by_role('alert')).to_contain_text('valor em euros')
        d.get_by_label('Preço').fill('37,50')
        d.get_by_role('button', name='Guardar').click()
        aviso(p, 'Tipo de plano guardado')
        foto(p, '03-definicoes')
        p.get_by_role('button', name='Voltar').click()

        # Clientes: um que paga e corta hoje, um a meio, um com HTML no nome
        d = novo(p, 'Rui Silva', telemovel='912 345 678')
        foto(p, '04-novo')
        guardar_novo(p, d)
        aviso(p, 'Restam 3 cortes')
        expect(cartao(p, 'Rui Silva')).to_contain_text(re.compile(r'Último: hoje às \d\d:\d\d'))
        d = novo(p, 'Tiago Costa', telemovel='+351 912345678')
        d.get_by_role('button', name='Guardar cliente').click()
        expect(d.get_by_role('alert')).to_contain_text('já é de Rui Silva')
        d.get_by_label('Telemóvel').fill('')
        d.get_by_label('Pagou em').fill(dia(20))
        d.get_by_label('Cortes já usados').select_option('2')
        guardar_novo(p, d)
        expect(cartao(p, 'Tiago Costa')).to_contain_text('Restam 2 cortes')
        guardar_novo(p, novo(p, '<img src=x onerror=alert(1)>', pago=dia(9), tipo='Corte e barba: 2 cortes, 37,50 €'))
        assert p.locator('#lista img').count() == 0

        # Registar corte; no mesmo dia pergunta; Anular
        cartao(p, 'Tiago Costa').get_by_role('button', name='Registar corte').click()
        aviso(p, 'Corte de Tiago Costa registado, hoje às')
        expect(cartao(p, 'Tiago Costa')).to_contain_text('Resta 1 corte')
        foto(p, '05-registado')
        p.wait_for_timeout(800)  # um toque logo a seguir no mesmo sítio não conta, de propósito
        cartao(p, 'Tiago Costa').get_by_role('button', name='Registar corte').click()
        expect(p.get_by_role('heading', name='Dois cortes no mesmo dia?')).to_be_visible()
        foto(p, '06-mesmo-dia')
        p.get_by_role('button', name='Cancelar').click()
        expect(cartao(p, 'Tiago Costa')).to_contain_text('Resta 1 corte')
        cartao(p, 'Tiago Costa').get_by_role('button', name='Registar corte').click()
        confirmar(p, 'Sim, são dois')
        aviso(p, 'Era o último')
        expect(cartao(p, 'Tiago Costa')).to_contain_text('Plano gasto')
        confirmar(p, 'Anular')
        aviso(p, 'Anulado')
        expect(cartao(p, 'Tiago Costa')).to_contain_text('Resta 1 corte')

        # Corte esquecido gasta o plano; renovar com outro tipo
        p.get_by_role('link', name='Tiago Costa').click()
        p.get_by_role('button', name='Corte esquecido').click()
        d = p.locator('dialog')
        d.get_by_label('Dia').fill(dia(25))
        d.get_by_label('Hora').fill('11:30')
        d.get_by_role('button', name='Registar corte').click()
        expect(d.get_by_role('alert')).to_contain_text('não pode ser antes')
        d.get_by_label('Dia').fill(dia(8))
        foto(p, '07-esquecido')
        d.get_by_role('button', name='Registar corte').click()
        aviso(p, f'{extenso(dia(8))} às 11:30')
        expect(p.locator('.hist li').nth(2)).to_contain_text('11:30')  # entrou antes do corte de hoje
        p.get_by_role('button', name='Renovar').click()
        d = p.locator('dialog')
        d.get_by_label('Tipo de plano').select_option(label='Corte e barba: 2 cortes, 37,50 €')
        expect(d.get_by_label('Valor pago')).to_have_value('37,50')
        foto(p, '08-renovar')
        d.get_by_role('button', name='Confirmar pagamento').click()
        confirmar(p, 'Sim, são dois')
        aviso(p, 'renovado: Corte e barba')
        expect(p.locator('.ficha .c')).to_contain_text('Resta 1 corte')

        # Corrigir a hora de um corte antigo
        p.get_by_role('button', name=re.compile(f'Corrigir 3.º corte, {extenso(dia(8))}')).click()
        d = p.locator('dialog')
        d.get_by_label('Hora').fill('12:45')
        foto(p, '09-corrigir')
        d.get_by_role('button', name='Guardar correção').click()
        aviso(p, 'às 12:45')
        p.get_by_role('button', name='Fechar aviso').click()
        foto(p, '10-ficha')

        # Calendário
        p.get_by_role('link', name='Calendário').click()
        casa_hoje = p.locator(f'[data-dia="{HOJE.isoformat()}"]')
        expect(casa_hoje).to_have_attribute('aria-label', re.compile('hoje, 3 cortes, 2 pagamentos'))
        expect(p.locator('.dia')).to_contain_text('1.º de 2')
        expect(p.locator('.calendario')).to_contain_text('1 corte não tem data')
        foto(p, '11-calendario')
        alvo = dia(8)
        if alvo[:7] != HOJE.isoformat()[:7]:
            p.get_by_role('button', name='Mês anterior').click()
        p.locator(f'[data-dia="{alvo}"]').click()
        expect(p.locator('.dia')).to_contain_text('12:45')
        expect(p.locator('.dia')).to_contain_text('3.º de 4')
        p.get_by_role('button', name='Mês anterior').click()
        p.get_by_role('button', name='Hoje', exact=True).click()
        expect(casa_hoje).to_have_attribute('aria-pressed', 'true')
        expect(p.get_by_role('button', name='Mês seguinte')).to_be_disabled()
        p.locator('.dia').get_by_role('link', name='Rui Silva').first.click()
        expect(p.get_by_role('heading', name='Rui Silva')).to_be_visible()
        p.get_by_role('button', name='Voltar').click()
        expect(casa_hoje).to_be_visible()

        # Cópia
        p.goto(servidor.url + '#definicoes')
        expect(p.locator('#ecra')).to_contain_text('Ainda não fizeste nenhuma cópia')
        with p.expect_download() as t:
            p.get_by_role('button', name='Guardar cópia').click()
        copia = pasta / t.value.suggested_filename
        t.value.save_as(copia)
        confirmar(p, 'Não')
        aviso(p, 'não ficou feita')
        expect(p.locator('#ecra')).to_contain_text('Ainda não fizeste nenhuma cópia')
        with p.expect_download():
            p.get_by_role('button', name='Guardar cópia').click()
        confirmar(p, 'Sim, está lá')
        aviso(p, 'Cópia feita')
        expect(p.locator('#ecra')).to_contain_text('Última cópia: hoje às')
        foto(p, '12-copia-feita')
        with p.expect_download() as t:
            p.get_by_role('button', name='Exportar para Excel').click()
        assert 'Rui Silva' in Path(t.value.path()).read_text(encoding='utf-8-sig')
        confirmar(p, 'Sim, está lá')

        # Apagar um cliente e trazê-lo de volta da cópia. Um ficheiro mau não muda nada.
        p.goto(servidor.url + '#clientes')
        p.get_by_role('link', name='Tiago Costa').click()
        p.get_by_role('button', name='Apagar cliente').click()
        expect(p.locator('dialog')).to_contain_text('5 cortes e 2 pagamentos')
        confirmar(p, 'Apagar de vez')
        aviso(p, 'foi apagado')
        expect(p.locator('article')).to_have_count(2)
        mau = pasta / 'mau.json'
        dados = json.loads(copia.read_text())
        dados['clientes'][0]['planos'][0]['pago'] = '2026-02-31'
        mau.write_text(json.dumps(dados))
        p.goto(servidor.url + '#definicoes')
        with p.expect_file_chooser() as f:
            p.get_by_role('button', name='Restaurar uma cópia').click()
        f.value.set_files(mau)
        aviso(p, 'Nada mudou')
        with p.expect_file_chooser() as f:
            p.get_by_role('button', name='Restaurar uma cópia').click()
        f.value.set_files(copia)
        expect(p.locator('dialog')).to_contain_text('3 clientes, 4 planos e 7 cortes')
        expect(p.locator('dialog')).to_contain_text('1 alteração não está')
        foto(p, '13-restaurar')
        confirmar(p, 'Substituir tudo')
        aviso(p, 'Cópia restaurada')
        expect(p.locator('article')).to_have_count(3)

        # Duas janelas veem-se uma à outra
        outra = contexto.new_page()
        outra.goto(servidor.url)
        outra.get_by_role('button', name='Continuar mesmo assim').click()
        guardar_novo(outra, novo(outra, 'Zé da Outra Janela'))
        expect(cartao(p, 'Zé da Outra Janela')).to_be_visible()
        outra.close()

        # Sem rede e sem servidor
        p.evaluate('navigator.serviceWorker.ready')
        servidor.desligar()
        contexto.set_offline(True)
        p.reload()
        expect(p.locator('article')).to_have_count(4)
        assert p.evaluate("document.fonts.load('900 20px Archivo').then(() => document.fonts.check('900 20px Archivo'))")
        cartao(p, 'Zé da Outra Janela').get_by_role('button', name='Registar corte').click()
        confirmar(p, 'Sim, são dois')
        aviso(p, 'registado')
        foto(p, '14-sem-rede')
        contexto.set_offline(False)

        # Versão nova: avisa, não troca a meio de um formulário, e troca toda de uma vez
        antes = p.locator('meta[name=versao]').get_attribute('content')
        nova = pasta / 'projeto'
        shutil.copytree(RAIZ, nova, ignore=shutil.ignore_patterns('node_modules', 'dist'))
        (nova / 'node_modules').symlink_to(RAIZ / 'node_modules')
        (nova / 'publico/app.css').write_text((nova / 'publico/app.css').read_text() + '\n/* nova */\n')
        subprocess.run(['node', nova / 'scripts/construir.mjs'], check=True, stdout=subprocess.DEVNULL)
        shutil.rmtree(servidor.pasta)
        shutil.copytree(nova / 'dist', servidor.pasta)
        servidor.ligar()
        p.evaluate('navigator.serviceWorker.getRegistration().then(r => r.update())')
        expect(p.locator('#versao')).to_be_visible()
        foto(p, '15-versao-nova')
        assert p.locator('meta[name=versao]').get_attribute('content') == antes
        if largura == 320:
            with p.expect_navigation():
                p.get_by_role('button', name='Atualizar').click()
        else:
            d = novo(p, 'A Meio')
            p.evaluate("navigator.serviceWorker.getRegistration().then(r => r.waiting.postMessage('atualizar'))")  # como se fosse outra janela
            p.wait_for_timeout(2500)
            expect(d.get_by_label('Nome')).to_have_value('A Meio')
            with p.expect_navigation():
                d.get_by_role('button', name='Cancelar').click()
        expect(p.locator('article')).to_have_count(4)
        depois = p.locator('meta[name=versao]').get_attribute('content')
        assert depois != antes, 'não atualizou'
        caches = p.evaluate('caches.keys()')
        assert caches == [f'planos777:/planos/:{depois}'], caches
    except Exception:
        if IMAGENS:
            p.screenshot(path=IMAGENS / f'falhou-{largura}.png')
        raise
    finally:
        contexto.close()
        servidor.desligar()
        shutil.rmtree(pasta)


def falhas(navegador):
    """O que corre mal: partilha cancelada ou recusada, telemóvel cheio, dados estragados, toques repetidos."""
    servidor = Servidor(RAIZ / 'dist')
    contexto = navegador.new_context(viewport={'width': 390, 'height': 780}, locale='pt-PT', accept_downloads=True)
    contexto.set_default_timeout(6000)
    contexto.on('weberror', lambda e: problemas.append(f'erro: {e.error}'))
    p = contexto.new_page()
    partilhar = """erro => { navigator.canShare = () => true;
        navigator.share = async d => { window.partilhado = d.files[0].name; if (erro) throw new DOMException('x', erro); }; }"""
    try:
        p.goto(servidor.url)
        guardar_novo(p, novo(p, 'Ana', usados='0'))
        # Três toques seguidos registam um só corte: o segundo encontra a pergunta e o terceiro não a confirma.
        p.evaluate("for (let i = 0; i < 3; i++) document.querySelector('article button').click()")
        aviso(p, 'registado')
        cartao(p, 'Ana').get_by_role('button', name='Registar corte').click()
        p.get_by_role('button', name='Sim, são dois').click()
        p.get_by_role('button', name='Cancelar').click()
        expect(cartao(p, 'Ana')).to_contain_text('Restam 3 cortes')

        for erro in ('AbortError', 'NotAllowedError', None):
            p.goto(servidor.url + '#definicoes')
            p.evaluate(partilhar, erro)
            p.evaluate("dispatchEvent(new Event('hashchange'))")
            p.wait_for_timeout(500)
            p.get_by_role('button', name='Guardar cópia').click()
            if erro == 'AbortError':
                aviso(p, 'não ficou feita')
            elif erro:  # o telemóvel recusa a partilha: segue por transferência, e pergunta
                confirmar(p, 'Não')
                aviso(p, 'não ficou feita')
            else:
                aviso(p, 'Cópia feita')
            assert p.evaluate('window.partilhado').endswith('.txt')

        # Telemóvel cheio: a transação aborta, o ecrã não finge
        p.goto(servidor.url + '#clientes')
        p.evaluate("""() => { const put = IDBObjectStore.prototype.put; window.put = put;
          IDBObjectStore.prototype.put = function (v, k) { if (k === 'copia') throw new DOMException('cheio', 'QuotaExceededError'); return put.call(this, v, k); }; }""")
        d = novo(p, 'Sem Espaço')
        d.get_by_role('button', name='Guardar cliente').click()
        expect(d.get_by_role('alert')).to_contain_text('sem espaço. Nada foi guardado')
        d.get_by_role('button', name='Cancelar').click()
        p.reload()
        expect(p.locator('article')).to_have_count(1)

        # Dados estragados: diz, deixa salvar o que existe e restaurar
        p.evaluate("""() => new Promise(ok => { const r = indexedDB.open('planos777'); r.onsuccess = () => {
          const t = r.result.transaction('geral', 'readwrite'); t.objectStore('geral').put({ prazo: 'Meio prazo' }, 'definicoes');
          t.oncomplete = () => { r.result.close(); ok(); }; }; })""")
        p.reload()
        expect(p.get_by_role('heading', name='Os dados guardados têm um problema')).to_be_visible()
        foto(p, '16-estragado')
        with p.expect_download() as t:
            p.get_by_role('button', name='Guardar o que existe').click()
        assert 'Meio prazo' in Path(t.value.path()).read_text()
        confirmar(p, 'Sim, está lá')
        boa = {'app': 'planos777', 'versao': 1, 'criada': '2026-01-01T10:00:00.000Z', 'clientes': [],
               'definicoes': {'prazo': 'nenhum', 'tipos': [{'id': 'a', 'nome': 'Cortes', 'precoCentimos': 5000, 'cortes': 4, 'arquivado': False}]}}
        with p.expect_file_chooser() as f:
            p.get_by_role('button', name='Restaurar uma cópia').click()
        f.value.set_files({'name': 'boa.json', 'mimeType': 'application/json', 'buffer': json.dumps(boa).encode()})
        confirmar(p, 'Substituir tudo')
        expect(p.get_by_role('heading', name='Ainda não há clientes')).to_be_visible()

        # Navegador sem IndexedDB
        sem = contexto.new_page()
        sem.add_init_script("Object.defineProperty(window, 'indexedDB', { value: undefined })")
        sem.goto(servidor.url)
        expect(sem.locator('#ecra')).to_contain_text('não deixa guardar dados')
    finally:
        contexto.close()
        servidor.desligar()


with sync_playwright() as pw:
    navegador = pw.chromium.launch(executable_path=CHROME, args=['--disable-background-networking', '--disable-component-update', '--disable-sync'])
    for largura in (390, 320):
        inicio = time.time()
        percurso(navegador, largura)
        print(f'{largura}px: percurso completo em {time.time() - inicio:.0f} s')
    falhas(navegador)
    print('falhas: percurso completo')
    navegador.close()
if problemas:
    print('\n'.join(problemas))
    sys.exit(1)
print('Sem pedidos externos, erros na consola, alvos pequenos nem conteúdo cortado.')
