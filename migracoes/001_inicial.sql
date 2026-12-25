-- Dinheiro em cêntimos inteiros. O saldo não existe em lado nenhum: conta-se a partir dos cortes.

-- Só há um utilizador (o barbeiro): o CHECK impede uma segunda conta.
CREATE TABLE utilizador (
  id            smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  nome          text NOT NULL UNIQUE CHECK (length(nome) BETWEEN 1 AND 40),
  password_hash text NOT NULL,
  criado_em     timestamptz NOT NULL DEFAULT now()
);

-- Guarda-se só o SHA-256 do token: quem ler a base de dados não consegue entrar com ele.
CREATE TABLE sessao (
  token_hash    bytea PRIMARY KEY CHECK (length(token_hash) = 32),
  utilizador_id smallint NOT NULL REFERENCES utilizador ON DELETE CASCADE,
  criada_em     timestamptz NOT NULL,
  usada_em      timestamptz NOT NULL
);

CREATE TABLE definicoes (
  id             smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  preco_centimos integer NOT NULL CHECK (preco_centimos BETWEEN 0 AND 999999),
  cortes         integer NOT NULL CHECK (cortes BETWEEN 1 AND 20),
  prazo          text NOT NULL CHECK (prazo IN ('nenhum', 'perde', 'acumula'))
);
INSERT INTO definicoes (preco_centimos, cortes, prazo) VALUES (5000, 4, 'nenhum');

CREATE TABLE cliente (
  id        uuid PRIMARY KEY,
  nome      text NOT NULL CHECK (length(nome) BETWEEN 1 AND 80),
  telemovel text CONSTRAINT cliente_telemovel_unico UNIQUE CHECK (telemovel ~ '^[0-9]{10,15}$'),
  criado_em timestamptz NOT NULL DEFAULT now()
);

-- "ordem" é a posição do plano no cliente (1, 2, 3...). O plano atual é o de maior ordem.
CREATE TABLE plano (
  id             uuid PRIMARY KEY,
  cliente_id     uuid NOT NULL REFERENCES cliente ON DELETE CASCADE,
  ordem          integer NOT NULL CHECK (ordem >= 1),
  pago           date NOT NULL CHECK (pago >= DATE '2000-01-01'),
  preco_centimos integer NOT NULL CHECK (preco_centimos BETWEEN 0 AND 999999),
  total          integer NOT NULL CHECK (total >= 1),
  extra          integer NOT NULL DEFAULT 0,
  UNIQUE (cliente_id, ordem),
  CHECK (extra >= 0 AND extra < total)
);

-- "inicial" marca os cortes criados no mesmo pedido que o plano; serve para saber se a renovação ainda se pode anular.
CREATE TABLE corte (
  id       uuid PRIMARY KEY,
  plano_id uuid NOT NULL REFERENCES plano ON DELETE CASCADE,
  n        bigint GENERATED ALWAYS AS IDENTITY,
  dia      date,
  inicial  boolean NOT NULL DEFAULT false
);
CREATE INDEX corte_plano ON corte (plano_id);
