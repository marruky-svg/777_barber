/**
 * Dois cuidados com o dedo no ecrã, para nenhum corte ir parar ao cliente errado nem se perder calado.
 *
 * 1. Toque duplo: a ação de um toque pode mudar o ecrã (o cartão sai da lista, abre uma janela, aparece o aviso), e o
 *    segundo toque cairia no que ficou debaixo do dedo. Durante um instante depois dessa mudança, um toque no mesmo
 *    sítio que acerte noutra coisa não conta. Só a ação do próprio toque liga esta guarda: as mudanças que vêm de
 *    outro lado (outra janela, voltar à app, meia-noite) não, e um toque ignorado não a prolonga.
 * 2. Dedo pousado: se o ecrã se redesenhasse entre pousar e levantar o dedo, o botão desaparecia e o toque perdia-se.
 */
const ESPERA_MS = 450;
/** Nos cartões e no aviso, onde o engano fica registado noutro cliente, espera um pouco mais. */
const ESPERA_CARTOES_MS = 700;
const PERTO_PX = 48;
/** Se o levantar do dedo nunca chegar, o ecrã não fica preso. */
const DEDO_MAXIMO_MS = 3000;

interface Toque { x: number; y: number; alvo: Element; quando: number }
let ultimo: Toque | null = null;
let guarda: { toque: Toque; desde: number } | null = null;

/** Chama-se ao começar uma ação. A função devolvida chama-se, uma vez, quando o resultado dela aparece no ecrã. */
export function lembrarToque(): () => void {
  let toque = ultimo;
  return () => {
    if (toque) guarda = { toque, desde: performance.now() };
    toque = null;
  };
}

/** Para o que muda logo com o toque: abrir ou fechar uma janela, ir para outro ecrã. */
export function mudouComOToque(): void {
  if (ultimo && performance.now() - ultimo.quando < 1000) lembrarToque()();
}

let dedo: ReturnType<typeof setTimeout> | null = null;
const aEspera: (() => void)[] = [];

/** Corre já, ou assim que levantar o dedo. */
export function semDedoPousado(desenhar: () => void): void {
  if (dedo === null) desenhar();
  else aEspera.push(desenhar);
}

function levantou(): void {
  if (dedo !== null) clearTimeout(dedo);
  dedo = null;
  for (const desenhar of aEspera.splice(0)) desenhar();
}

export function ligarToques(aoIgnorar: (alvo: Element) => void): void {
  document.addEventListener('pointerdown', () => {
    if (dedo !== null) clearTimeout(dedo);
    dedo = setTimeout(levantou, DEDO_MAXIMO_MS);
  }, { capture: true });
  // O "click" só chega um pouco depois de levantar o dedo.
  for (const nome of ['pointerup', 'pointercancel']) {
    document.addEventListener(nome, () => {
      if (dedo === null) return;
      clearTimeout(dedo);
      dedo = setTimeout(levantou, 60);
    }, { capture: true });
  }

  document.addEventListener('click', (ev) => {
    if (dedo !== null) setTimeout(levantou); // depois de o botão responder
    const alvo = (ev.target as Element).closest('button,a');
    // Teclado e leitor de ecrã (detail 0) não têm "o mesmo sítio".
    if (!alvo || ev.detail === 0) return;
    const agora = performance.now();
    const espera = alvo.closest('article,#aviso') ? ESPERA_CARTOES_MS : ESPERA_MS;
    if (guarda && agora - guarda.desde < espera && alvo !== guarda.toque.alvo
      && Math.hypot(ev.clientX - guarda.toque.x, ev.clientY - guarda.toque.y) < PERTO_PX) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      aoIgnorar(alvo);
      return;
    }
    ultimo = { x: ev.clientX, y: ev.clientY, alvo, quando: agora };
  }, { capture: true });
}
