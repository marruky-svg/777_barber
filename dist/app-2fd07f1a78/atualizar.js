/** Regista o service worker e trata das versões novas da app. */
import { el, haDialogoAberto } from './dialogos.js';
import { estaAGuardar } from './nucleo.js';
export async function ligarServiceWorker() {
    if (!('serviceWorker' in navigator))
        return;
    const sw = navigator.serviceWorker;
    // Na primeira visita também muda o "controller", mas aí não há nada para recarregar.
    let haviaVersao = sw.controller !== null;
    // Nunca a meio de um formulário (outra janela pode ter pedido a atualização) nem de uma gravação.
    const recarregar = () => { if (haDialogoAberto() || estaAGuardar())
        setTimeout(recarregar, 500);
    else
        location.reload(); };
    sw.addEventListener('controllerchange', () => {
        if (haviaVersao)
            recarregar();
        haviaVersao = true;
    });
    try {
        const registo = await sw.register('sw.js', { updateViaCache: 'none' });
        const verEspera = () => {
            const nova = registo.waiting;
            if (!nova || !registo.active)
                return;
            el('#versao').hidden = false;
            el('#atualizar').onclick = () => {
                el('#atualizar').textContent = 'A atualizar…';
                // Uma página que abriu sem service worker não recebe "controllerchange".
                nova.addEventListener('statechange', () => { if (nova.state === 'activated' && !sw.controller)
                    recarregar(); });
                nova.postMessage('atualizar');
            };
        };
        const seguir = () => registo.installing?.addEventListener('statechange', verEspera);
        verEspera();
        seguir();
        registo.addEventListener('updatefound', seguir);
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden && navigator.onLine)
                registo.update().catch(() => { });
        });
    }
    catch (e) {
        console.warn('Sem service worker: a app só abre com internet.', e);
    }
}
/** Os ficheiros da versão que está aberta já estão todos no telemóvel? A cache só fica com ficheiros se a instalação acabou bem. */
export async function prontaSemInternet() {
    try {
        const registo = await navigator.serviceWorker.getRegistration();
        if (!registo?.active)
            return false;
        const versao = el('meta[name=versao]').content;
        const nome = `planos777:${new URL(registo.scope).pathname}:${versao}`;
        return await caches.has(nome) && await (await caches.open(nome)).match(new URL('index.html', registo.scope)) !== undefined;
    }
    catch {
        return false; // navegador sem service worker, ou com o armazenamento bloqueado
    }
}
/** Tenta outra vez guardar os ficheiros, e espera pelo resultado (30 segundos no máximo). */
export async function prepararSemInternet() {
    let registo;
    try {
        registo = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
        const limite = new Promise((ok) => setTimeout(ok, 30_000));
        if (registo.active)
            await registo.update();
        const nova = registo.installing;
        if (nova)
            await Promise.race([limite, new Promise((ok) => nova.addEventListener('statechange', () => { if (nova.state !== 'installing')
                    ok(); }))]);
        if (!registo.active)
            await Promise.race([navigator.serviceWorker.ready, limite]);
        // O servidor já só tem os ficheiros da versão nova: é essa que se tem de usar.
        if (!registo.waiting && registo.active && !await prontaSemInternet()) {
            const canal = new MessageChannel();
            const resposta = new Promise((ok) => { canal.port1.onmessage = () => ok(); });
            registo.active.postMessage('guardar', [canal.port2]);
            await Promise.race([resposta, limite]);
        }
    }
    catch (e) {
        console.warn('Não consegui guardar a app para usar sem internet.', e);
    }
    if (await prontaSemInternet())
        return 'pronta';
    return registo?.waiting ? 'versao-nova' : 'falhou';
}
