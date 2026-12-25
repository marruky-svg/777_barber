const VERSAO = "2fd07f1a78";
const PAGINA = 'index.html';
const FICHEIROS = [["app-2fd07f1a78/acoes.js","3IygzVCQC/5HtFmlY+qoHgwVs39UlHdOtFb4pGwSeU8="],["app-2fd07f1a78/app.css","4T2EpIA5hnKlIK8zfId0n74Br0uXFWpp3XJ2yPCQq5I="],["app-2fd07f1a78/app.js","8M+AOZdnjmQrlyhcj6DgxE1OtmrG20n48/3qN3WDzCw="],["app-2fd07f1a78/atualizar.js","RgQrNeISLSuMl0UYKqDhrbiB+vgr3QR0tqzzS6MmFmM="],["app-2fd07f1a78/cabecalho.js","VBKT3kgNpldkylLzyB0oYV+dILHi4ltrEUaS7jymyo0="],["app-2fd07f1a78/calendario.js","S4sdslkPGn4MjiS0qejGAAqIsBgtq/dg2v2suosLEoc="],["app-2fd07f1a78/copia.js","UR108gstUh34yk2u0ckbwXReIOLLL4AzBSeXjouBD4g="],["app-2fd07f1a78/dados.js","UZYG2QkyBHbXkV5sy96go2k6HoOD9ekYW3/QNmLL/iY="],["app-2fd07f1a78/dialogos.js","CanYQXo31dSovAyaCs5LQaoYQt5T/vVzPVH7gIo8Tvg="],["app-2fd07f1a78/ecra-calendario.js","qPPLLhbam+47c/ejoysuWjzLYW6bF9pr7XkhYuQy9Zg="],["app-2fd07f1a78/ecra-clientes.js","40RAbxyVUiYllz25AAI2g2LteBvwWO8njkEj8BSA8xc="],["app-2fd07f1a78/ecra-definicoes.js","ZiXM4tRPijXzZ8klcDYCzk4h4Su766KK4reM7ev2TP0="],["app-2fd07f1a78/ecra-ficha.js","AdcNR2EY08qUKiPGiJfwfHWb7uo9F1iTLXagoiFv5GM="],["app-2fd07f1a78/ficheiros.js","UlJ1TdbAM2N/R4lMSVyT05gLg5xF+EFWxWHzyoLH9Fc="],["app-2fd07f1a78/formato.js","krcM4AnlN9yeyxYPM7xaHf3zHdh8RkXUCKFqSlxRqJk="],["app-2fd07f1a78/formularios.js","AS9hcpzvwjbh5dfhRMxvfl0/6eSJi3njkn+322pmbDg="],["app-2fd07f1a78/instalar.js","2udrVNuBa6e5qAFIO5bfE0AWuHVqUjvseaKgSdbIlco="],["app-2fd07f1a78/letra/LICENCA.txt","w8hALuwOMdyadoUSNbHAKgu4IUiLLbjjW8wqtgyo/Cs="],["app-2fd07f1a78/letra/archivo-latin-ext-wdth-normal.woff2","VxfzcFlmDKXImbrWxI7iLDrFXLPEhAVSQWidD5BaGoY="],["app-2fd07f1a78/letra/archivo-latin-wdth-normal.woff2","46KOreIakAxxVaJHdX9LKDTAe7fvB61++lXOuqwej14="],["app-2fd07f1a78/logo.svg","wvsGrTSY4OyvRkvCrX27bylRj88jJ38F9WyFWAteoWc="],["app-2fd07f1a78/nucleo.js","xSDK6noYy0U8pj3JFU8Mk34/w5oR6ipob0Ke1K5KT/c="],["app-2fd07f1a78/regras.js","yTS6SBRn7NripR0dlK8Jv/7wPXOD+lwxwlFqL0ROySo="],["app-2fd07f1a78/toques.js","+ORSIJMd2D97Z1TaY0mo9EvZV2XlB57beL1okw4AwsA="],["app-2fd07f1a78/validar.js","6Hg8Z2otv3sX14yj1co+RiPvYGNdQf/pSvUCVxwPAww="],["icones/192.png","FdVm6QetqGbNBCI/zydBVj20xl4IDoFoIucAgQh57kM="],["icones/512.png","p5oYr9sRuxcCgCrGeNZAMjObgwy0QxoxcvtBreKFLes="],["icones/apple-touch-icon.png","xbKso0eFFYq4lXcQdkYXAVjC+8fI5YWn5qc8y5dGHf4="],["icones/maskable-512.png","6PqFvTT0R7+J6hY8VfqAoEEsxuoSPYfN8u2rrSuU1e8="],["index.html","Lb8djo9tssKrHIrLMB0tIJTKXF4SwcvSnNfdIGPaXGk="],["manifest.webmanifest","VZUiQydiFnTSc62YhLelMgtjogALJ74DC93D9TBkL6I="]];
"use strict";
const eu = self;
// O caminho entra no nome porque a mesma origem (utilizador.github.io) pode ter mais do que uma app.
const PREFIXO = `planos777:${new URL(eu.registration.scope).pathname}:`;
const CACHE = PREFIXO + VERSAO;
/**
 * Com "integrity", se o servidor ainda estiver a publicar e devolver um ficheiro de outra versão, a instalação
 * falha toda e continua a versão anterior. O navegador tenta de novo mais tarde.
 */
async function guardarFicheiros() {
    const cache = await caches.open(CACHE);
    await cache.addAll(FICHEIROS.map(([caminho, sha]) => new Request(caminho, { cache: 'reload', integrity: `sha256-${sha}` })));
}
eu.addEventListener('install', (ev) => ev.waitUntil(guardarFicheiros()));
// Sem skipWaiting na instalação: a versão nova espera que ele toque em Atualizar.
eu.addEventListener('message', (ev) => {
    if (ev.data === 'atualizar')
        void eu.skipWaiting();
    // O telemóvel pode ter apagado a cache sem tirar o service worker: volta a enchê-la.
    if (ev.data === 'guardar')
        ev.waitUntil(guardarFicheiros().catch(() => { }).then(() => ev.ports[0]?.postMessage('acabou')));
});
eu.addEventListener('activate', (ev) => {
    ev.waitUntil(caches.keys().then((nomes) => Promise.all(nomes.filter((n) => n.startsWith(PREFIXO) && n !== CACHE).map((n) => caches.delete(n)))));
});
eu.addEventListener('fetch', (ev) => {
    const { request } = ev;
    if (request.method !== 'GET' || !request.url.startsWith(eu.registration.scope))
        return;
    ev.respondWith((async () => {
        const cache = await caches.open(CACHE);
        const guardado = await cache.match(request.mode === 'navigate' ? PAGINA : request, { ignoreSearch: true });
        return guardado ?? fetch(request);
    })());
});
