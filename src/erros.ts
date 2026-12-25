/** Erro previsto, com uma mensagem que o utilizador pode ver. Tudo o resto vira "erro interno". */
export class ErroApp extends Error {
  readonly codigo: string;
  readonly estado: number;

  constructor(codigo: string, mensagem: string, estado = 409) {
    super(mensagem);
    this.name = 'ErroApp';
    this.codigo = codigo;
    this.estado = estado;
  }
}

export const idRepetido = () => new ErroApp('id_repetido', 'Este registo já existe com outros dados. Atualiza a página e confirma.');
