#!/bin/sh
# INT-041 — Humo de sólo lectura sobre el entorno de demostración (OrbStack, http://charales.orb.local/).
# Ninguna petición escribe: sin cookie la API responde 401 antes de consultar la base, y el CSRF (Origin ajeno)
# responde 403 antes de ejecutar nada. No se intenta iniciar sesión (escribiría auditoría y límites de intentos).
# Las consultas dentro de la VM son SELECT/lecturas de configuración como root (orb -m charales -u root).
set -u
H=http://charales.orb.local
req() { printf '\n$ %s\n' "$*"; "$@" ; echo; }
echo "Fecha: $(date '+%Y-%m-%d %H:%M:%S %Z')"
req curl -s -o /dev/null -w 'GET / → HTTP %{http_code}, %{content_type}, %{size_download} bytes\n' "$H/"
req sh -c "curl -s '$H/' | grep -o '<app-root[^>]*>' | head -1"
req curl -s -w '\n→ HTTP %{http_code}' "$H/auth/session"
req curl -s -w '\n→ HTTP %{http_code}' -X POST -H 'Content-Type: application/json' \
  -d '{"service":"PlayerService","method":"search","args":[]}' "$H/api/rpc"
req curl -s -w '\n→ HTTP %{http_code}' -X POST -H 'Content-Type: application/json' -H 'Origin: http://sitio-ajeno.example' \
  -d '{"service":"PlayerService","method":"search","args":[]}' "$H/api/rpc"
req curl -s -o /dev/null -w 'GET /health desde el Mac → HTTP %{http_code}\n' "$H/health"
req curl -s -w '\n→ HTTP %{http_code}' -X POST -H 'Content-Type: application/json' \
  -d '{"service":"PlayerService","method":"borrarTodo","args":[]}' "$H/api/rpc"
echo
echo '--- Dentro de la VM (sólo lectura) ---'
orb -m charales -u root sh -c '
  echo "release activa: $(readlink -f /srv/charales/current)"
  echo "servicios: $(systemctl is-active mariadb charales-api httpd | tr "\n" " ")"
  echo "health (local): $(curl -s http://127.0.0.2:3000/health)"
  echo "DB_NAME en uso: $(grep -h ^DB_NAME /etc/charales/api-oficial.env)"
  mariadb -e "SHOW DATABASES LIKE \"escuela_futbol%\""
  for d in escuela_futbol escuela_futbol_oficial; do
    echo "== $d"
    mariadb $d -e "SELECT (SELECT COUNT(*) FROM jugadores) jugadores, (SELECT COUNT(*) FROM tutores) tutores,
      (SELECT COUNT(*) FROM sesiones_entrenamiento) sesiones, (SELECT COUNT(*) FROM asistencias) asistencias,
      (SELECT COUNT(*) FROM partidos) partidos, (SELECT COUNT(*) FROM pagos) pagos, (SELECT COUNT(*) FROM usuarios) usuarios"
  done'
