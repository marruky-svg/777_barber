import { hash, verify } from '@node-rs/argon2';

export const PASSWORD_MINIMO = 12;
export const PASSWORD_MAXIMO = 200;

// Argon2id é o algoritmo por omissão da biblioteca. Custos: 64 MiB de memória, 3 passagens, 1 fio.
const CUSTO = { memoryCost: 65_536, timeCost: 3, parallelism: 1 };

// O mesmo "é" pode vir em duas formas Unicode, conforme o teclado. NFC junta-as.
const normalizar = (password: string) => password.normalize('NFC');

export const criarHash = (password: string): Promise<string> => hash(normalizar(password), CUSTO);

export const verificar = (guardado: string, password: string): Promise<boolean> => verify(guardado, normalizar(password));

// O que se tentaria primeiro para entrar na conta desta barbearia.
const PREVISIVEIS = ['777', 'barb', 'password', 'palavra-passe', 'palavrapasse', '123456', '654321', 'qwerty', 'abcdef'];

/** Mensagem de erro, ou null se a password serve. */
export function problemaDaPassword(password: string, utilizador: string): string | null {
  const tamanho = [...password].length;
  if (tamanho < PASSWORD_MINIMO) return `A password tem de ter pelo menos ${PASSWORD_MINIMO} caracteres.`;
  if (password.length > PASSWORD_MAXIMO) return `A password pode ter no máximo ${PASSWORD_MAXIMO} caracteres.`;
  if (new Set(password).size < 5) return 'A password repete demasiado os mesmos caracteres.';
  const simples = password.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const proibida = [utilizador, ...PREVISIVEIS].find((p) => simples.includes(p));
  if (proibida) return `A password não pode ter "${proibida}": é das primeiras coisas que alguém tenta.`;
  return null;
}
