import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import type pg from 'pg';
import { criarPool, migrar } from '../bd.ts';
import { lerConfigBd } from '../config.ts';
import { problemaDaPassword } from '../password.ts';

/** Faz uma pergunta no terminal. Com "esconder", o que se escreve não aparece no ecrã. */
export async function perguntar(texto: string, esconder = false): Promise<string> {
  if (!process.stdin.isTTY) throw new Error('Corre este comando num terminal interativo (com docker, usa "exec -it" ou "run -it").');
  process.stdout.write(texto);
  const mudo = new Writable({ write: (_pedaco, _codificacao, fim) => fim() });
  const leitor = createInterface({ input: process.stdin, output: esconder ? mudo : process.stdout, terminal: true, historySize: 0 });
  leitor.on('SIGINT', () => { process.stdout.write('\n'); process.exit(130); });
  const resposta = await leitor.question('');
  leitor.close();
  if (esconder) process.stdout.write('\n');
  return resposta;
}

export async function pedirPassword(utilizador: string): Promise<string> {
  const password = await perguntar('Password nova (não aparece no ecrã): ', true);
  const problema = problemaDaPassword(password, utilizador);
  if (problema) throw new Error(problema);
  if (await perguntar('Repete a password: ', true) !== password) throw new Error('As duas passwords não são iguais.');
  return password;
}

/** Corre um comando com a base de dados pronta e mostra os erros sem rasto técnico. */
export async function correr(comando: (bd: pg.Pool) => Promise<void>): Promise<void> {
  let bd: pg.Pool | undefined;
  try {
    bd = criarPool(lerConfigBd(process.env));
    await migrar(bd);
    await comando(bd);
  } catch (erro) {
    console.error(`Erro: ${(erro as Error).message}`);
    process.exitCode = 1;
  } finally {
    await bd?.end();
  }
}
