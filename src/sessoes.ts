import { createHash, randomBytes } from 'node:crypto';
import type { Executor } from './bd.ts';

const HORA = 3_600_000;
const DIA = 24 * HORA;
const SEM_USO = 30 * DIA;
export const DURACAO_MAXIMA = 90 * DIA;

const resumir = (token: string) => createHash('sha256').update(token).digest();
const formatoToken = /^[A-Za-z0-9_-]{43}$/;

/**
 * Cria a sessão só se o hash da password ainda for o que acabou de ser verificado.
 * O FOR SHARE faz esperar por uma mudança de password em curso, que senão deixava viva uma sessão da password antiga.
 */
export async function criarSessao(bd: Executor, hashVerificado: string, agora: Date): Promise<string | null> {
  const token = randomBytes(32).toString('base64url');
  const { rowCount } = await bd.query(
    `INSERT INTO sessao (token_hash, utilizador_id, criada_em, usada_em)
     SELECT $1, u.id, $3, $3 FROM (SELECT id FROM utilizador WHERE password_hash = $2 FOR SHARE) u`,
    [resumir(token), hashVerificado, agora],
  );
  await bd.query('DELETE FROM sessao WHERE criada_em <= $1 OR usada_em <= $2', limites(agora));
  return rowCount ? token : null;
}

export async function sessaoValida(bd: Executor, token: string | undefined, agora: Date): Promise<boolean> {
  if (!token || !formatoToken.test(token)) return false;
  const chave = resumir(token);
  const { rows } = await bd.query<{ usada_em: Date }>(
    'SELECT usada_em FROM sessao WHERE token_hash = $1 AND criada_em > $2 AND usada_em > $3',
    [chave, ...limites(agora)],
  );
  if (!rows[0]) return false;
  // Atualizar no máximo de hora a hora chega para contar 30 dias e poupa uma escrita por pedido.
  if (agora.getTime() - rows[0].usada_em.getTime() > HORA) {
    await bd.query('UPDATE sessao SET usada_em = $2 WHERE token_hash = $1', [chave, agora]);
  }
  return true;
}

export async function apagarSessao(bd: Executor, token: string | undefined): Promise<void> {
  if (token) await bd.query('DELETE FROM sessao WHERE token_hash = $1', [resumir(token)]);
}

const limites = (agora: Date): [Date, Date] => [new Date(agora.getTime() - DURACAO_MAXIMA), new Date(agora.getTime() - SEM_USO)];
