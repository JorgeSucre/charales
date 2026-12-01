#!/bin/sh
# Crea un ADMINISTRADOR. Interactivo: pide correo, nombre y contraseña (no la muestra ni la guarda). Nunca sobrescribe
# una cuenta existente. Para la forma con contraseña generada y enlace de un solo uso: README-INSTALACION.md § 6.
set -eu
# Variables de la API y, encima, la cuenta de ESQUEMA (README-INSTALACION.md § 5), leídas por Node (--env-file: el
# mismo formato KEY=valor de systemd; el segundo archivo manda). CHARALES_ETC cambia la carpeta (pruebas).
cd "$(dirname "$0")/.."
E=${CHARALES_ETC:-/etc/charales}
exec node --env-file="$E/api.env" --env-file-if-exists="$E/admin.env" api/create-admin.ts "$@"
