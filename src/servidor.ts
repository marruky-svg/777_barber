import { buildApp } from './app.ts';
import { criarPool, migrar } from './bd.ts';
import { lerConfig, type Config } from './config.ts';

let config: Config;
try {
  config = lerConfig(process.env);
} catch (erro) {
  console.error((erro as Error).message);
  process.exit(1);
}

const bd = criarPool(config.bdUrl);
await migrar(bd);
const app = await buildApp(config, { bd });
await app.listen({ host: config.endereco, port: config.porta });

// Ao parar (docker stop, Ctrl+C), acaba os pedidos em curso antes de sair.
let aParar = false;
async function parar(): Promise<void> {
  if (aParar) return;
  aParar = true;
  await app.close();
  await bd.end();
}
process.on('SIGTERM', () => void parar());
process.on('SIGINT', () => void parar());
