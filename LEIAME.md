# Planos 777

Registo dos planos de cortes da 777 Barber House. Um plano dá 4 cortes, o do dia do pagamento já conta, e o 5.º é a renovação.

Node 22, TypeScript, Fastify e PostgreSQL 16, sem ORM e sem framework no browser.

## Onde está cada coisa

| Ficheiro | O que faz |
|---|---|
| `src/regras.ts` | Todas as regras do negócio, em funções puras. Começar por aqui |
| `src/app.ts` | Monta o servidor: cabeçalhos, sessão obrigatória, CSRF, erros e logs |
| `src/rotas/` | Os endereços da API e a validação dos pedidos |
| `src/dados.ts`, `src/bd.ts` | Leituras, transações e migrações |
| `src/sessoes.ts`, `src/password.ts`, `src/limites.ts` | Sessões, Argon2id e travão ao login |
| `src/config.ts` | Variáveis de ambiente. Recusa configurações inseguras |
| `migracoes/` | SQL por ordem. Nunca alterar um ficheiro já aplicado: criar `002_...sql` |
| `public/` | A página. Só mostra o que o servidor calcula |

## Instalar num servidor

Precisas de um servidor Linux com Docker (e Compose), 1 GB de memória, as portas 80 e 443 abertas, e um domínio a apontar para ele.

No DNS cria só o registo **A** (IPv4), sem **AAAA**. Pela rede do Docker, os visitantes IPv6 podiam chegar à app todos com o mesmo IP, e um atacante gastava as tentativas de login de toda a gente.

1. **No teu computador**, não no servidor, instala o [age](https://github.com/FiloSottile/age) e cria a chave das cópias:

   ```
   age-keygen -o chave-copias.txt
   ```

   Guarda o ficheiro em dois sítios seguros, por exemplo um gestor de passwords e uma pen. **Sem ele as cópias não se abrem.** O servidor só recebe a chave pública (`age1...`), por isso quem o invadir não consegue ler as cópias antigas.

2. No servidor, dentro da pasta do projeto, prepara a configuração:

   ```
   cp .env.exemplo .env
   chmod 600 .env
   mkdir -p copias
   id -u; id -g
   nano .env
   ```

   Os dois números que o `id` mostrar vão para `COPIAS_UID` e `COPIAS_GID`. A pasta `copias/` tem de ser criada por ti antes do primeiro arranque: se for o Docker a criá-la fica do root e as cópias falham.

3. Arranca:

   ```
   docker compose up -d --build
   docker compose ps
   ```

4. Cria a conta do barbeiro. A password é pedida sem aparecer no ecrã e tem no mínimo 12 caracteres:

   ```
   docker compose exec app node dist/comandos/criar-utilizador.js
   ```

5. Abre `https://o-teu-dominio` no telemóvel e entra.

6. Confirma que a app vê os IPs verdadeiros. Entra com os dados móveis do telemóvel e compara `remoteAddress` com o IP que um site como `ifconfig.me` mostra nesse telemóvel:

   ```
   docker compose logs app | grep remoteAddress | tail
   ```

   Se aparecer sempre `172.30.77.x`, o limite de tentativas por IP não está a funcionar e é preciso corrigir antes de usar.

As passwords da base de dados só são usadas na primeira vez que ela é criada. Mudá-las depois no `.env` não chega, também é preciso mudá-las no PostgreSQL.

A rede interna usa `172.30.77.0/24`. Se já estiver ocupada no servidor, muda-a em `compose.yaml` nos cinco sítios onde aparece `172.30.77`.

## Mudar a password

Também termina todas as sessões. É o que se faz se o telemóvel se perder.

```
docker compose exec app node dist/comandos/mudar-password.js
```

## Se o login ficar bloqueado

São 10 tentativas por IP em cada 15 minutos e 50 no total. O bloqueio acaba sozinho ao fim desse tempo. Um telemóvel onde ele já entrou tem uma contagem à parte e não é afetado por ataques de fora.

Um aparelho **novo**, ou um onde se apagaram os cookies ou se mudou a password, não tem essa proteção: durante um ataque continuado pode ficar sem conseguir entrar. Para resolver, avisa-o para ter a página aberta e reinicia a app, que guarda os contadores em memória, e ele entra logo a seguir:

```
docker compose restart app
```

A partir daí esse aparelho já é conhecido. Se o ataque não parar, este comando mostra os IPs que mais tentaram entrar, para os bloqueares na firewall do servidor:

```
docker compose logs --no-log-prefix app | grep api/entrar | grep -o '"remoteAddress":"[^"]*"' | sort | uniq -c | sort -rn | head
```

## Atualizar

Faz primeiro uma cópia. As migrações novas aplicam-se sozinhas no arranque.

```
docker compose exec copias copia.sh
docker compose build --pull
docker compose pull caddy bd
docker compose up -d
```

## Cópias de segurança

O serviço `copias` faz uma cópia cifrada por dia em `copias/` e apaga as que passam de `RETENCAO_DIAS`. Em `docker compose ps` aparece `unhealthy` se a última tiver mais de 26 horas.

**Estas cópias estão no mesmo servidor.** Leva-as regularmente para outro sítio, por exemplo, a partir do teu computador:

```
rsync -a utilizador@servidor:planos777/copias/ ./copias-777/
```

Um cliente apagado na app continua nas cópias até elas expirarem.

## Restaurar

Leva a chave privada para o servidor só durante o restauro. Experimenta isto uma vez antes de precisares. Serve também para cópias feitas antes de uma atualização: as migrações em falta aplicam-se quando a app arranca.

```
docker compose stop app
docker compose run --rm -v "$PWD/chave-copias.txt:/chave.txt:ro" copias restaurar.sh /copias/planos-AAAAMMDD-HHMMSS.dump.age /chave.txt
docker compose start app
rm chave-copias.txt
```

## Desenvolver

Precisas de Node 22.18 ou mais recente e de um PostgreSQL 16 local. Cria um ficheiro `.env.dev` (não vai para o servidor):

```
NODE_ENV=development
ORIGEM=http://localhost:3000
DATABASE_URL=postgres://planos:teste@localhost:5432/planos
```

```
npm ci
npm run build
node --env-file=.env.dev dist/comandos/criar-utilizador.js
node --env-file=.env.dev --watch src/servidor.ts
```

Abre exatamente o endereço de `ORIGEM`: `127.0.0.1` em vez de `localhost` faz recusar as escritas. Em `http://localhost` os cookies vão sem `Secure`; em produção a app nem arranca sem https.

Testes: `TESTE_DATABASE_URL=postgres://... npm test`. O utilizador da base de dados tem de poder criar bases de dados, porque cada ficheiro de testes cria a sua e apaga-a no fim.

Testes no browser, a 390 e a 360 px, com rede lenta e com falhas. Precisam de Google Chrome em `/usr/bin/google-chrome` e de Python com Playwright (`pip install playwright`). As imagens ficam na pasta indicada:

```
TESTE_DATABASE_URL=postgres://... python3 testes/ecra.py /tmp/ecra
```

Com `CENARIO=nome_da_funcao` corre só um.
