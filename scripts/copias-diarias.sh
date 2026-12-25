#!/bin/sh
# Uma cópia ao arrancar e depois de 24 em 24 horas. Se falhar, tenta outra vez passada uma hora.
set -u
while true; do
  if copia.sh; then sleep 86400; else echo 'ERRO: a cópia falhou' >&2; sleep 3600; fi
done
