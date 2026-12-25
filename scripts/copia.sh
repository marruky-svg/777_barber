#!/bin/sh
# Faz uma cópia cifrada da base de dados e apaga as antigas.
# Usa PGHOST, PGUSER, PGPASSWORD, PGDATABASE, CHAVE_PUBLICA, PASTA_COPIAS e RETENCAO_DIAS.
set -eu
umask 077
: "${CHAVE_PUBLICA:?}" "${PASTA_COPIAS:?}" "${RETENCAO_DIAS:?}"

destino="$PASTA_COPIAS/planos-$(date -u +%Y%m%d-%H%M%S).dump.age"
trabalho=$(mktemp -d)
trap 'rm -rf "$trabalho" "$destino.parcial"' EXIT

# Em dois passos, para uma falha do pg_dump não passar despercebida no meio de um pipe.
pg_dump --format=custom --no-owner --file="$trabalho/dump"
age --recipient "$CHAVE_PUBLICA" --output "$destino.parcial" "$trabalho/dump"
mv "$destino.parcial" "$destino"
echo "Cópia feita: $destino"

# Só se chega aqui se a cópia nova correu bem.
find "$PASTA_COPIAS" -name 'planos-*.dump.age' -mtime "+$RETENCAO_DIAS" -delete
