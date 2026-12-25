import { criarHash } from '../password.ts';
import { correr, pedirPassword, perguntar } from './terminal.ts';

await correr(async (bd) => {
  if ((await bd.query('SELECT 1 FROM utilizador')).rowCount) {
    throw new Error('Já existe um utilizador. Para trocar a password usa: npm run mudar-password');
  }
  const nome = (await perguntar('Nome de utilizador: ')).trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(nome)) throw new Error('O nome tem de ter 3 a 40 letras sem acentos, algarismos, ponto, hífen ou _.');
  const hash = await criarHash(await pedirPassword(nome));
  await bd.query('INSERT INTO utilizador (nome, password_hash) VALUES ($1, $2)', [nome, hash]);
  console.log(`Utilizador "${nome}" criado.`);
});
