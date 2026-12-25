/** Peças dos esquemas de validação e o formato em que um cliente sai na API. */
import { saldo, type Cliente, type Definicoes } from '../regras.ts';

// Só minúsculas, como o crypto.randomUUID() do browser e o PostgreSQL: assim os ids comparam-se como texto.
export const uuid = { type: 'string', pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' };
export const data = { type: 'string', format: 'date', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' };
export const precoCentimos = { type: 'integer', minimum: 0, maximum: 999_999 };
// Sem caracteres de controlo (o PostgreSQL recusa o \0).
export const nome = { type: 'string', minLength: 1, maxLength: 80, pattern: '^[^\\u0000-\\u001f\\u007f]*$' };
export const telemovel = { type: 'string', nullable: true, maxLength: 20 };

export function verCliente(cliente: Cliente, def: Definicoes, hoje: string) {
  return {
    id: cliente.id,
    nome: cliente.nome,
    telemovel: cliente.telemovel,
    planos: cliente.planos.map((p) => ({ ...p, cortes: p.cortes.map(({ id, dia }) => ({ id, dia })) })),
    saldo: saldo(cliente.planos, def.prazo, hoje),
  };
}
