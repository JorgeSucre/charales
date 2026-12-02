#!/bin/sh
# Prepara la base de DB_NAME: esquema (sólo si está vacía), migraciones pendientes y permisos. Idempotente; se niega
# con tablas ajenas y, con NODE_ENV=production, a cargar datos ficticios. Equivale a `npm run db:setup` sin compilar.
set -eu
# Variables de la API y, encima, la cuenta de ESQUEMA (README-INSTALACION.md § 5), leídas por Node (--env-file: el
# mismo formato KEY=valor de systemd; el segundo archivo manda). CHARALES_ETC cambia la carpeta (pruebas).
cd "$(dirname "$0")/.."
E=${CHARALES_ETC:-/etc/charales}
exec node --env-file="$E/api.env" --env-file-if-exists="$E/admin.env" api/setup.ts "$@"
