/** Monta a app sem abrir porta nenhuma. Os testes passam aqui a sua base de dados e o seu relógio. */
import { fileURLToPath } from 'node:url';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import limitador from '@fastify/rate-limit';
import estaticos from '@fastify/static';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import pg from 'pg';
import type { Config } from './config.ts';
import { ErroApp, idRepetido } from './erros.ts';
import { rotasClientes } from './rotas/clientes.ts';
import { rotasEstado } from './rotas/estado.ts';
import { nomesCookies, rotasSessao } from './rotas/sessao.ts';
import { sessaoValida } from './sessoes.ts';

export interface Deps {
  bd: pg.Pool;
  agora?: () => Date;
  /** Para onde vão os logs, se não for o stdout. */
  saidaLog?: { write(linha: string): void };
}
export interface Contexto { config: Config; bd: pg.Pool; agora: () => Date }

declare module 'fastify' {
  interface FastifyContextConfig { publica?: boolean }
}

const pasta = (caminho: string) => fileURLToPath(new URL(caminho, import.meta.url));

export async function buildApp(config: Config, deps: Deps): Promise<FastifyInstance> {
  const ctx: Contexto = { config, bd: deps.bd, agora: deps.agora ?? (() => new Date()) };

  const app = Fastify({
    logger: {
      level: config.nivelLog,
      serializers: { req: resumirPedido, err: resumirErro },
      ...(deps.saidaLog && { stream: deps.saidaLog }),
    },
    // Só o proxy indicado pode dizer qual é o IP do visitante. Sem proxy, vale o IP da ligação.
    trustProxy: config.proxies.length ? config.proxies : false,
    bodyLimit: 16 * 1024,
    // Quem envia os dados a conta-gotas não fica a ocupar ligações.
    requestTimeout: 15_000,
    http: { headersTimeout: 10_000, connectionsCheckingInterval: 5_000 },
    // Por omissão o Fastify converte tipos e apaga campos a mais em silêncio. Aqui recusa-se.
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
    frameworkErrors: (erro, pedido, resposta) => { responderErro(erro, pedido, resposta); },
  });
  app.setErrorHandler(responderErro);

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        fontSrc: ["'self'"],
        imgSrc: ["'self'"],
        connectSrc: ["'self'"],
        formAction: ["'self'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: config.https ? { maxAge: 31_536_000, includeSubDomains: false } : false,
  });
  await app.register(cookie);

  // Travão geral por IP, antes de tudo o resto (incluindo a consulta da sessão). O login tem outro, mais apertado.
  await app.register(limitador, { global: false, max: 300, timeWindow: '1 minute' });
  // no-store em tudo; os ficheiros da página trocam-no pelo deles. Decidir pelo endereço falhava com /%61pi/...
  app.addHook('onRequest', async (_pedido, resposta) => { resposta.header('cache-control', 'no-store'); });
  app.addHook('onRequest', app.rateLimit());

  await app.register(async (api) => {
    api.addHook('onRequest', async (pedido) => recusarOutrasOrigens(pedido, config.origem));
    // Negar por defeito: só passa sem sessão a rota que disser explicitamente que é pública.
    const { sessao } = nomesCookies(config.https);
    api.addHook('onRequest', async (pedido) => {
      if (pedido.routeOptions.config.publica === true) return;
      if (!await sessaoValida(ctx.bd, pedido.cookies[sessao], ctx.agora())) {
        throw new ErroApp('sem_sessao', 'Entra na tua conta para continuar.', 401);
      }
    });
    api.setNotFoundHandler(naoEncontrado);
    await rotasSessao(api, ctx);
    rotasEstado(api, ctx);
    rotasClientes(api, ctx);
  }, { prefix: '/api' });

  // wildcard: false cria uma rota por ficheiro. Uma rota "/*" apanhava também /api/qualquer-coisa, fora da regra da sessão.
  // no-cache: o browser pergunta sempre se mudou (ETag), para uma versão nova aparecer logo.
  await app.register(estaticos, {
    root: pasta('../public/'), wildcard: false, cacheControl: false, setHeaders: (resposta) => { resposta.header('cache-control', 'no-cache'); },
  });
  await app.register(estaticos, {
    root: pasta('../node_modules/@fontsource-variable/archivo/files/'), prefix: '/letra/', wildcard: false, decorateReply: false, maxAge: '7d',
  });
  app.setNotFoundHandler(naoEncontrado);
  return app;
}

/**
 * Proteção contra CSRF, além do SameSite. Os browsers enviam sempre Origin nas escritas feitas por fetch,
 * e um formulário de outro site não consegue enviar application/json sem autorização.
 */
function recusarOutrasOrigens(pedido: FastifyRequest, origem: string): void {
  if (pedido.method === 'GET' || pedido.method === 'HEAD') return;
  if (pedido.headers.origin !== origem) throw new ErroApp('origem_recusada', 'Pedido recusado.', 403);
  const tipo = pedido.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
  if (tipo !== 'application/json') throw new ErroApp('tipo_invalido', 'Pedido recusado.', 415);
}

function naoEncontrado(): never {
  throw new ErroApp('nao_encontrado', 'Não encontrei o que pediste.', 404);
}

function responderErro(erro: FastifyError | Error, pedido: FastifyRequest, resposta: FastifyReply): void {
  const { estado, codigo, mensagem } = traduzirErro(erro);
  if (estado >= 500) pedido.log.error({ err: erro }, 'erro interno');
  void resposta.code(estado).header('cache-control', 'no-store').send({ erro: codigo, mensagem });
}

function traduzirErro(erro: FastifyError | Error): { estado: number; codigo: string; mensagem: string } {
  if (erro instanceof ErroApp) return { estado: erro.estado, codigo: erro.codigo, mensagem: erro.message };
  if (erro instanceof pg.DatabaseError && erro.code === '23505') {
    return erro.constraint === 'cliente_telemovel_unico'
      ? { estado: 409, codigo: 'telemovel_repetido', mensagem: 'Esse número já é de outro cliente.' }
      : traduzirErro(idRepetido());
  }
  const estado = 'statusCode' in erro ? erro.statusCode ?? 500 : 500;
  if (estado === 413) return { estado, codigo: 'pedido_grande', mensagem: 'O pedido é demasiado grande.' };
  if (estado === 415) return { estado, codigo: 'tipo_invalido', mensagem: 'Pedido recusado.' };
  if (estado === 429) return { estado, codigo: 'demasiados_pedidos', mensagem: 'Demasiados pedidos. Espera um minuto e tenta outra vez.' };
  if (estado >= 400 && estado < 500) return { estado, codigo: 'pedido_invalido', mensagem: 'Os dados enviados não estão certos.' };
  return { estado: 500, codigo: 'erro_interno', mensagem: 'Algo correu mal do nosso lado. Tenta outra vez.' };
}

/* LOGS: nunca levam corpos, cookies, nem o texto dos erros do PostgreSQL, que pode trazer nomes e telemóveis. */
function resumirPedido(pedido: FastifyRequest) {
  return { method: pedido.method, url: pedido.url.split('?')[0], remoteAddress: pedido.ip };
}

function resumirErro(erro: Error) {
  const linhas = erro.stack?.split('\n').filter((l) => l.startsWith('    at ')).join('\n') ?? '';
  if (erro instanceof pg.DatabaseError) {
    return { type: 'DatabaseError', message: `PostgreSQL ${erro.code}, ${erro.table ?? ''} ${erro.constraint ?? ''}`, stack: linhas };
  }
  return { type: erro.name, code: 'code' in erro ? String(erro.code) : undefined, message: erro.message, stack: linhas };
}
