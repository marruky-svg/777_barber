import { transacao } from '../bd.ts';
import { criarHash } from '../password.ts';
import { correr, pedirPassword } from './terminal.ts';

await correr(async (bd) => {
  const { rows: [utilizador] } = await bd.query<{ nome: string }>('SELECT nome FROM utilizador');
  if (!utilizador) throw new Error('Ainda não há utilizador. Usa: npm run criar-utilizador');
  const hash = await criarHash(await pedirPassword(utilizador.nome));
  await transacao(bd, async (tx) => {
    // Primeiro o UPDATE, que tranca a linha: ver criarSessao() em sessoes.ts.
    await tx.query('UPDATE utilizador SET password_hash = $1', [hash]);
    await tx.query('DELETE FROM sessao');
  });
  console.log('Password mudada. Todas as sessões foram terminadas: é preciso entrar outra vez.');
});
