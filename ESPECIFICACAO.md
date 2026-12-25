# Planos 777: especificação

App web para um barbeiro (um só utilizador, no telemóvel) gerir planos de cortes pré-pagos. Vai estar exposta à internet e guarda nomes, telemóveis e pagamentos. Todo o texto visível, nomes de domínio no código e comentários em português europeu. Código pequeno e legível: quem mantém é um programador júnior.

## Stack (fixa)

Node 22, TypeScript `strict`, Fastify 5, `pg` com SQL parametrizado (sem ORM), PostgreSQL 16, `@node-rs/argon2`, `@fastify/cookie`, `@fastify/helmet`, `@fastify/rate-limit`, `@fastify/static`, testes com `node:test` contra PostgreSQL real. Frontend sem framework, servido pelo mesmo servidor. Não acrescentar dependências sem necessidade forte. `package-lock.json` incluído, versões exatas.

## Regras de negócio

1. Um plano custa 50 € e dá 4 cortes (configurável). O corte do dia do pagamento conta como o 1.º dos 4.
2. Gastos os 4, o seguinte só entra num plano novo: o 5.º corte é a renovação e conta como 1.º do novo.
3. O saldo NUNCA é guardado: conta-se a partir dos cortes.
4. Prazo configurável, válido para todos os planos: `nenhum` (por defeito), `perde` (um mês, o que sobra perde-se), `acumula` (um mês, o que sobra passa para o plano seguinte). O último dia válido é o mesmo dia do mês seguinte, inclusive, limitado ao fim do mês (31 jan -> 28/29 fev). Depois disso o plano está `expirado` e não aceita cortes com data posterior ao fim; um corte esquecido com data dentro do prazo continua a poder ser registado, se houver saldo.
5. Preço e número de cortes ficam copiados em cada plano: mudar as definições não altera planos antigos.
6. Renovar com cortes por usar: em `nenhum` e `acumula` as sobras somam-se ao plano novo (`extra`). Em `perde`, só se pode renovar com o plano gasto ou expirado, e nada passa; se ainda havia cortes por usar, a data do pagamento novo tem de ser posterior ao último dia válido do plano antigo (400 `pagamento_no_prazo`).
7. Um cliente não pode ter dois cortes no mesmo dia sem confirmação explícita (`confirmar: true`); sem ela, 409 `corte_no_mesmo_dia`.
8. Datas entre o pagamento do plano e hoje, nunca no futuro. "Hoje" é calculado no servidor em `Europe/Lisbon`. Cortes importados podem não ter data (`null`).
9. Cliente que já vai a meio: cria-se com data do pagamento e cortes já usados (0 a total). O 1.º fica com a data do pagamento, os outros sem data.
10. Anular: apagar um corte do plano atual; anular a última renovação (só o plano mais recente, nunca o primeiro, e só se não tiver mais do que o corte criado com a renovação).
11. Apagar um cliente apaga tudo o que é dele.
12. Telemóvel opcional, normalizado (9 algarismos passam a 351...), único entre clientes quando existe.
13. "Recebido este mês" = soma do preço dos planos pagos no mês corrente.

As regras vivem em funções puras (`src/regras.ts`), usadas pelo servidor. O servidor é a autoridade; o browser só mostra.

## Dados

Tabelas `utilizador`, `sessao`, `cliente`, `plano`, `corte`, `definicoes` (uma linha). Dinheiro em cêntimos inteiros. Datas `date` tratadas como texto `AAAA-MM-DD`, nunca `Date` com fuso. Restrições na própria base de dados (CHECK, UNIQUE, FK ON DELETE CASCADE). Migrações em ficheiros SQL, aplicadas no arranque com advisory lock.

Escritas sobre um cliente: transação com `SELECT ... FOR UPDATE` na linha do cliente. Os ids de cliente, plano e corte são UUID gerados pelo browser e servem de chave de idempotência: repetir o mesmo pedido com o mesmo id devolve o mesmo resultado sem duplicar; o mesmo id usado noutro cliente dá erro. Se o registo tiver mudado entretanto (nome editado, corte apagado), a repetição é recusada com 409 `id_repetido`, sem duplicar nada.

## API (JSON)

`POST /api/entrar`, `POST /api/sair`, `GET /api/estado` (definições, hoje, clientes com planos e cortes, saldo calculado, resumo), `POST /api/clientes`, `PATCH /api/clientes/:id`, `DELETE /api/clientes/:id`, `POST /api/clientes/:id/cortes`, `DELETE /api/clientes/:id/cortes/:corteId`, `POST /api/clientes/:id/planos`, `DELETE /api/clientes/:id/planos/:planoId`, `PUT /api/definicoes`, `GET /api/saude` (sem dados). As escritas devolvem o cliente atualizado. Erros: `{ "erro": "codigo", "mensagem": "texto para o utilizador" }`, sem detalhes internos.

## Segurança

- Tudo em `/api` exige sessão, exceto `entrar` e `saude`. Negar por defeito.
- Sessão: token aleatório de 256 bits em cookie `HttpOnly; Secure; SameSite=Strict; Path=/` com prefixo `__Host-`; na base de dados só o SHA-256 do token. Expira ao fim de 30 dias sem uso e 90 dias no total. Sair apaga a sessão. Mudar a password apaga todas.
- Password com Argon2id, mínimo 12 caracteres, criada por comando de terminal que a pede sem a mostrar (nunca por argumento). Sem registo público nem password por defeito.
- Limite de tentativas de login por IP e também global por conta, sem permitir bloquear o dono para sempre. Mesma resposta e tempo semelhante para utilizador inexistente e password errada.
- CSRF: além de SameSite, recusar escritas cujo `Origin` não seja a origem configurada ou que não sejam `application/json`.
- Validação com esquemas Fastify, `additionalProperties: false`, limites de tamanho. Corpo máximo 16 KB.
- Cabeçalhos: CSP sem `unsafe-inline` nem origens externas, HSTS, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy: no-referrer`. `Cache-Control: no-store` em `/api`.
- Logs sem passwords, cookies, nomes ou telemóveis.
- `trustProxy` limitado ao proxy à frente, para o IP não poder ser forjado.
- Configuração só por variáveis de ambiente, validadas no arranque; a app não arranca com configuração insegura em produção.

## Ecrã

Partir de `/home/claude/referencia/index.html` (aspeto, textos e fluxos já aprovados: cartões com navalhas, Registar corte com Anular, Renovar, ficha, pesquisa, filtros, definições, copiar para folha de cálculo, saldo por WhatsApp). Tirar o modo de exemplos e tudo o que for `window.claude`. Separar em `public/index.html`, `app.css`, `app.js` para cumprir a CSP (sem estilos nem scripts inline). Letra Archivo servida localmente (`@fontsource-variable/archivo`), sem Google Fonts. Juntar ecrã de entrada e botão Sair. Valores vindos de dados sempre escapados ou por `textContent`. Falha de rede: mostrar que não ficou guardado e permitir repetir com o mesmo id.

## Instalação

`Dockerfile` (multi-stage, utilizador sem privilégios), `compose.yaml` com app, PostgreSQL sem porta exposta, Caddy com HTTPS automático e cópia diária da base de dados cifrada com retenção; `.env.exemplo`; scripts para criar utilizador, mudar password, fazer cópia e restaurar; `LEIAME.md` com instalação num servidor, atualização, cópias e restauro.
