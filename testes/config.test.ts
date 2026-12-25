import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lerConfig } from '../src/config.ts';

const boa = { ORIGEM: 'https://planos.exemplo.pt', DATABASE_URL: 'postgres://planos:0123456789abcdef0123@bd:5432/planos', PROXY_CONFIAVEL: '172.30.77.2' };

test('produção é o ambiente por defeito e recusa configuração insegura', () => {
  assert.deepEqual([lerConfig(boa).producao, lerConfig(boa).https], [true, true]);
  const mas: Record<string, string>[] = [
    { ORIGEM: 'http://planos.exemplo.pt' }, { ORIGEM: 'http://localhost:3000' }, { ORIGEM: 'https://planos.exemplo.pt/' }, { ORIGEM: '' },
    { DATABASE_URL: 'postgres://planos:curta@bd:5432/planos' }, { DATABASE_URL: '' },
    { PROXY_CONFIAVEL: '' }, { PROXY_CONFIAVEL: '0.0.0.0/0' }, { PROXY_CONFIAVEL: 'true' }, { NODE_ENV: 'prod' }, { PORTA: 'abc' },
  ];
  for (const ma of mas) assert.throws(() => lerConfig({ ...boa, ...ma }), /Configuração inválida/, JSON.stringify(ma));
});

test('desenvolvimento aceita http só em localhost, e o erro não mostra a password da base de dados', () => {
  assert.equal(lerConfig({ ...boa, NODE_ENV: 'development', ORIGEM: 'http://localhost:3000' }).https, false);
  assert.throws(() => lerConfig({ ...boa, NODE_ENV: 'development', ORIGEM: 'http://192.168.1.5:3000' }));
  assert.throws(() => lerConfig({ ...boa, DATABASE_URL: 'mysql://a:segredo-comprido-aqui@b/c' }), (e: Error) => !e.message.includes('segredo'));
});
