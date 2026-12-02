#!/bin/sh
# Uso: charales-access-link.sh <correo>. Imprime UNA vez un enlace de acceso de un solo uso (60 min, auditado) para
# que esa cuenta fije su contraseña. Sustituye los enlaces anteriores de la cuenta. Entrégalo por un canal confiable.
set -eu
# Variables de la API y, encima, la cuenta de ESQUEMA (README-INSTALACION.md § 5), leídas por Node (--env-file: el
# mismo formato KEY=valor de systemd; el segundo archivo manda). CHARALES_ETC cambia la carpeta (pruebas).
cd "$(dirname "$0")/.."
E=${CHARALES_ETC:-/etc/charales}
exec node --env-file="$E/api.env" --env-file-if-exists="$E/admin.env" api/access-link.ts "$@"
