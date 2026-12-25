import { randomBytes } from 'node:crypto';
import limitador from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import type { Contexto } from '../app.ts';
import { ErroApp } from '../erros.ts';
import { criarAparelho, lerAparelho, LimiteLogin } from '../limites.ts';
import { criarHash, PASSWORD_MAXIMO, verificar } from '../password.ts';
import { apagarSessao, criarSessao, DURACAO_MAXIMA } from '../sessoes.ts';

/**
 * Em https os nomes levam __Host-, que obriga o browser a exigir Secure, Path=/ e nenhum Domain.
 * Em http://localhost (só possível em desenvolvimento, ver config.ts) esse prefixo não é aceite em todos os browsers.
 */
export function nomesCookies(https: boolean) {
  return https ? { sessao: '__Host-sessao', aparelho: '__Host-aparelho' } : { sessao: 'sessao', aparelho: 'aparelho' };
}

const esquemaEntrar = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['utilizador', 'password'],
    properties: {
      utilizador: { type: 'string', minLength: 1, maxLength: 40 },
      password: { type: 'string', minLength: 1, maxLength: PASSWORD_MAXIMO },
    },
  },
};

export async function rotasSessao(api: FastifyInstance, { config, bd, agora }: Contexto): Promise<void> {
  const nomes = nomesCookies(config.https);
  const cookie = { httpOnly: true, secure: config.https, sameSite: 'strict', path: '/' } as const;
  const limite = new LimiteLogin();
  // Enquanto não houver conta criada, verifica-se contra este hash, para demorar o mesmo.
  const hashFalso = await criarHash(randomBytes(32).toString('hex'));

  api.post<{ Body: { utilizador: string; password: string } }>(
    '/entrar', { config: { publica: true }, schema: esquemaEntrar },
    async (pedido, resposta) => {
      const { utilizador, password } = pedido.body;
      const { rows: [conta] } = await bd.query<{ nome: string; hash: string }>('SELECT nome, password_hash AS hash FROM utilizador');

      const ip = limitador.normalizeIP(pedido.ip);
      const aparelho = lerAparelho(pedido.cookies[nomes.aparelho], conta?.hash);
      const espera = limite.reservar(ip, aparelho, agora().getTime());
      if (espera > 0) {
        pedido.log.warn('login travado por excesso de tentativas');
        resposta.header('retry-after', espera);
        throw new ErroApp('demasiadas_tentativas', `Demasiadas tentativas. Tenta outra vez daqui a ${Math.ceil(espera / 60)} min.`, 429);
      }

      // A password é sempre verificada, mesmo com o nome errado: a resposta e o tempo são os mesmos.
      const passwordCerta = await verificar(conta?.hash ?? hashFalso, password);
      const nomeCerto = conta?.nome === utilizador.trim().toLowerCase();
      const token = conta && nomeCerto && passwordCerta ? await criarSessao(bd, conta.hash, agora()) : null;
      if (!conta || !token) {
        pedido.log.warn('login falhado');
        throw new ErroApp('credenciais_erradas', 'Utilizador ou password errados.', 401);
      }

      limite.acertou(ip, aparelho);
      await apagarSessao(bd, pedido.cookies[nomes.sessao]);
      const maxAge = DURACAO_MAXIMA / 1000;
      resposta.setCookie(nomes.sessao, token, { ...cookie, maxAge });
      resposta.setCookie(nomes.aparelho, criarAparelho(conta.hash), { ...cookie, maxAge: 365 * 86_400 });
      return { ok: true };
    },
  );

  api.post('/sair', async (pedido, resposta) => {
    await apagarSessao(bd, pedido.cookies[nomes.sessao]);
    resposta.clearCookie(nomes.sessao, cookie);
    return { ok: true };
  });
}
