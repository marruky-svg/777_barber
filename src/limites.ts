/**
 * Travão às tentativas de login, em memória (há uma só instância da app).
 *
 * Contadores numa janela fixa de 15 minutos: por IP e global. Uma tentativa recusada não conta nem prolonga
 * a janela, por isso o bloqueio acaba sempre. Mesmo assim, alguém com muitos IPs podia gastar o contador
 * global em todas as janelas; para o dono não ficar de fora, um aparelho onde ele já entrou tem um cookie
 * assinado e um contador só seu, que não depende dos outros dois.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const JANELA = 15 * 60_000;
export const MAX_POR_IP = 10;
export const MAX_POR_APARELHO = 10;
export const MAX_GLOBAL = 50;

export class LimiteLogin {
  readonly #contas = new Map<string, { n: number; ate: number }>();

  /** Reserva uma tentativa. Devolve 0 se pode avançar, ou os segundos que faltam. */
  reservar(ip: string, aparelho: string | null, agora: number): number {
    for (const [chave, conta] of this.#contas) if (conta.ate <= agora) this.#contas.delete(chave);
    const chaves = this.#chaves(ip, aparelho);
    const cheia = chaves.map(([chave, max]) => ({ conta: this.#contas.get(chave), max })).find(({ conta, max }) => conta && conta.n >= max);
    if (cheia?.conta) return Math.ceil((cheia.conta.ate - agora) / 1000);
    // Conta-se antes de verificar a password, senão muitos pedidos ao mesmo tempo passavam todos.
    for (const [chave] of chaves) {
      const conta = this.#contas.get(chave) ?? { n: 0, ate: agora + JANELA };
      conta.n++;
      this.#contas.set(chave, conta);
    }
    return 0;
  }

  /** Login certo: devolve a tentativa reservada. */
  acertou(ip: string, aparelho: string | null): void {
    for (const [chave] of this.#chaves(ip, aparelho)) {
      const conta = this.#contas.get(chave);
      if (conta) conta.n--;
    }
  }

  #chaves(ip: string, aparelho: string | null): [string, number][] {
    return aparelho ? [[`aparelho:${aparelho}`, MAX_POR_APARELHO]] : [[`ip:${ip}`, MAX_POR_IP], ['global', MAX_GLOBAL]];
  }
}

/*
 * Cookie de aparelho conhecido: "<aleatório>.<assinatura>". Não dá acesso a nada, só ao contador próprio.
 * A chave é o hash da password guardado, que é secreto e muda com ela: mudar a password anula todos os aparelhos.
 */
const assinar = (id: string, hashPassword: string) => createHmac('sha256', hashPassword).update(`aparelho:${id}`).digest();

export function criarAparelho(hashPassword: string): string {
  const id = randomBytes(16).toString('base64url');
  return `${id}.${assinar(id, hashPassword).toString('base64url')}`;
}

/** O identificador do aparelho, ou null se o cookie não foi assinado por nós. */
export function lerAparelho(cookie: string | undefined, hashPassword: string | undefined): string | null {
  const [id, assinatura] = (cookie ?? '').split('.');
  if (!id || !assinatura || !hashPassword) return null;
  const recebida = Buffer.from(assinatura, 'base64url');
  const certa = assinar(id, hashPassword);
  return recebida.length === certa.length && timingSafeEqual(recebida, certa) ? id : null;
}
