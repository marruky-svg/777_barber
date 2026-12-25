#!/bin/sh
# Substitui os dados atuais pelos de uma cópia: restaurar.sh FICHEIRO.dump.age CHAVE_PRIVADA
# Usa PGHOST, PGUSER, PGPASSWORD e PGDATABASE. Pára a app primeiro.
set -eu
umask 077
[ $# -eq 2 ] || { echo 'Uso: restaurar.sh FICHEIRO.dump.age CHAVE_PRIVADA' >&2; exit 2; }

trabalho=$(mktemp -d)
trap 'rm -rf "$trabalho"' EXIT
# Decifra tudo antes de tocar na base de dados. Se a chave ou o ficheiro estiverem errados, pára aqui.
age --decrypt --identity "$2" --output "$trabalho/dump" "$1"
# Passa a SQL num passo à parte, e não num pipe, para uma falha aqui também parar tudo.
pg_restore --no-owner --no-privileges --file="$trabalho/sql" "$trabalho/dump"

printf 'Isto substitui TODOS os dados de "%s". Escreve sim para continuar: ' "$PGDATABASE"
read -r resposta
[ "$resposta" = sim ] || { echo 'Cancelado.'; exit 1; }

# Apaga tudo o que é da app antes de restaurar. Assim também sai o que uma migração mais recente do que a
# cópia tenha criado; a app volta a aplicá-la quando arrancar. DROP OWNED não toca na base de dados em si.
# Uma só transação: ou fica tudo restaurado ou nada muda. As sessões da altura da cópia não voltam a valer.
{
  echo 'DROP OWNED BY CURRENT_USER;'
  cat "$trabalho/sql"
  echo 'DELETE FROM public.sessao;'
} > "$trabalho/tudo.sql"
psql -v ON_ERROR_STOP=1 --no-psqlrc --quiet --single-transaction --file="$trabalho/tudo.sql" > /dev/null
echo 'Restaurado. É preciso entrar outra vez, com a password que valia na data da cópia.'
