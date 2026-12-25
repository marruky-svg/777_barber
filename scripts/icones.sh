#!/bin/sh
# Refaz os ícones a partir do logótipo. Só é preciso correr se o logótipo mudar. Precisa de rsvg-convert.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp)
# $1 ficheiro, $2 tamanho, $3 parte da largura que o logótipo ocupa
icone() {
  { printf '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000"><rect width="1000" height="1000" fill="#0d0d0d"/>'
    awk -v f="$3" 'BEGIN { e = 1000 * f / 840; printf "<g transform=\"translate(%.2f %.2f) scale(%.5f)\">", 500 - 420 * e, 500 - 330 * e, e }'
    sed -e '1s/<svg[^>]*>//' -e 's/<\/svg>//' publico/logo.svg
    printf '</g></svg>'; } > "$tmp"
  rsvg-convert -w "$2" -h "$2" "$tmp" -o "publico/icones/$1"
}
icone 192.png 192 .84
icone 512.png 512 .84
icone apple-touch-icon.png 180 .8
# O Android corta em círculo: o desenho tem de caber nos 80% do centro.
icone maskable-512.png 512 .6
rm "$tmp"
