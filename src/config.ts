/** Configuração, só por variáveis de ambiente. Se algo estiver mal, a app não arranca. */
import { isIP } from 'node:net';

export interface Config {
  producao: boolean;
  /** Endereço público, tal como o browser o envia em Origin (sem barra no fim). */
  origem: string;
  /** Cookies Secure e HSTS. Só é falso em desenvolvimento, em http://localhost. */
  https: boolean;
  endereco: string;
  porta: number;
  bdUrl: string;
  /** IP do proxy à frente. Só a ele se aceita o X-Forwarded-For. */
  proxies: string[];
  nivelLog: string;
}

const LOCAIS = ['localhost', '127.0.0.1', '[::1]'];
const NIVEIS = ['fatal', 'error', 'warn', 'info', 'silent'];

export function lerConfig(env: NodeJS.ProcessEnv): Config {
  const erros: string[] = [];
  const falta = (nome: string): string => {
    const valor = env[nome]?.trim() ?? '';
    if (!valor) erros.push(`${nome} em falta`);
    return valor;
  };

  // Sem NODE_ENV conta como produção: esquecer a variável nunca deixa a app menos segura.
  const ambiente = env.NODE_ENV || 'production';
  if (!['production', 'development', 'test'].includes(ambiente)) erros.push('NODE_ENV inválido');
  const producao = ambiente !== 'development' && ambiente !== 'test';

  const origem = falta('ORIGEM');
  const url = URL.canParse(origem) ? new URL(origem) : null;
  if (origem && url?.origin !== origem) erros.push('ORIGEM tem de ser só o endereço, por exemplo https://planos.exemplo.pt');
  const https = url?.protocol === 'https:';
  if (origem && !https) {
    if (producao) erros.push('ORIGEM tem de ser https em produção');
    else if (!url || url.protocol !== 'http:' || !LOCAIS.includes(url.hostname)) erros.push('ORIGEM sem https só pode ser localhost');
  }

  const bdUrl = lerBdUrl(env, producao, erros);

  const proxies = (env.PROXY_CONFIAVEL ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (proxies.some((p) => !isIP(p))) erros.push('PROXY_CONFIAVEL só aceita endereços IP, separados por vírgulas');
  if (producao && !proxies.length) erros.push('PROXY_CONFIAVEL em falta (IP do proxy com HTTPS)');

  const porta = Number(env.PORTA || 3000);
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) erros.push('PORTA inválida');
  const nivelLog = env.NIVEL_LOG || 'info';
  if (!NIVEIS.includes(nivelLog)) erros.push(`NIVEL_LOG tem de ser um de: ${NIVEIS.join(', ')}`);

  parar(erros);
  return { producao, origem, https, endereco: env.ENDERECO || '127.0.0.1', porta, bdUrl, proxies, nivelLog };
}

/** Os comandos de terminal só precisam da base de dados. */
export function lerConfigBd(env: NodeJS.ProcessEnv): string {
  const erros: string[] = [];
  const url = lerBdUrl(env, env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test', erros);
  parar(erros);
  return url;
}

function lerBdUrl(env: NodeJS.ProcessEnv, producao: boolean, erros: string[]): string {
  const texto = env.DATABASE_URL?.trim() ?? '';
  if (!texto) {
    erros.push('DATABASE_URL em falta');
  } else if (!URL.canParse(texto) || !/^postgres(ql)?:$/.test(new URL(texto).protocol)) {
    // Sem mostrar o valor: tem a password lá dentro.
    erros.push('DATABASE_URL inválida');
  } else if (producao && new URL(texto).password.length < 16) {
    erros.push('A password em DATABASE_URL tem de ter pelo menos 16 caracteres em produção');
  }
  return texto;
}

function parar(erros: string[]): void {
  if (erros.length) throw new Error(`Configuração inválida:\n- ${erros.join('\n- ')}`);
}
