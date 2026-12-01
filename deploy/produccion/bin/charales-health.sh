#!/bin/sh
# Comprueba que la API responde y llega a MariaDB (desde la propia máquina). Usa HOST y PORT de /etc/charales/api.env
# (por omisión del código: todas las interfaces y 3000; aquí se prueba 127.0.0.1).
set -eu
E=${CHARALES_ETC:-/etc/charales}
val() { sed -n "s/^$1=//p" "$E/api.env" | tail -1; }
H=$(val HOST); P=$(val PORT)
curl -fsS "http://${H:-127.0.0.1}:${P:-3000}/health" && echo
