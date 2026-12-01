#!/bin/sh
# HU-076 · Compara dos bases: esquema, número de filas y CONTENIDO de TODAS las tablas, y sus rutinas, eventos,
# triggers y vistas. Uso: sh db/mariadb/scripts/verify-backup.sh <base_original> <base_restaurada>   (exit 1 si difieren)
#
# Contenido: un hash por fila, SHA2 de HEX(QUOTE(columna)) de cada columna en orden. QUOTE distingue NULL de 'NULL' y de
# '', conserva la escala de DECIMAL y las fracciones de segundo; HEX hace que el separador no pueda aparecer dentro de un
# valor. Los hashes de fila se ordenan y se resumen con SHA-256: compara el multiconjunto de filas, sin depender del
# orden físico ni de una clave primaria. No se usa CHECKSUM TABLE: en MariaDB 10.11 su resultado cambia, con los mismos
# datos, según el estado de la tabla en la caché del servidor cuando tiene columnas generadas STORED (tutor_jugador; ver
# MDEV-32079 y docs/deployment/ORBSTACK_DEMO.md § 12).
set -eu
SRC="${1:?Uso: verify-backup.sh <original> <restaurada>}"
DST="${2:?Uso: verify-backup.sh <original> <restaurada>}"
q() { mariadb -N --batch -e "$1"; }
if command -v sha256sum > /dev/null 2>&1; then sha() { sha256sum | cut -c1-64; }; else sha() { shasum -a 256 | cut -c1-64; }; fi
for db in "$SRC" "$DST"; do
  [ -n "$(q "SHOW DATABASES LIKE '$db'")" ] || { echo "verify-backup.sh: no existe la base $db" >&2; exit 1; }
done
fail=0
tables_of() { q "SELECT table_name FROM information_schema.tables WHERE table_schema='$1' AND table_type='BASE TABLE' ORDER BY table_name"; }
ta=$(tables_of "$SRC"); tb=$(tables_of "$DST")
if [ "$ta" != "$tb" ]; then
  echo "DIFERENTE: tablas — sólo en $SRC: $(printf '%s\n' "$ta" | grep -vxF "$tb" | tr '\n' ' ')— sólo en $DST: $(printf '%s\n' "$tb" | grep -vxF "$ta" | tr '\n' ' ')"
  fail=1
fi
# El DDL sin AUTO_INCREMENT=N (el siguiente id libre no es un dato) y la lista de columnas para el hash.
ddl() { q "SHOW CREATE TABLE \`$1\`.\`$2\`" | cut -f2- | sed 's/ AUTO_INCREMENT=[0-9]*//' | sha; }
digest() {
  q "SELECT SHA2(CONCAT_WS(',', $3), 256) AS h FROM \`$1\`.\`$2\` ORDER BY h" | sha
}
n=0
for t in $ta; do
  printf '%s\n' "$tb" | grep -qxF "$t" || continue
  n=$((n + 1))
  cols=$(q "SELECT GROUP_CONCAT(CONCAT('HEX(QUOTE(\`', REPLACE(column_name, '\`', '\`\`'), '\`))') ORDER BY ordinal_position SEPARATOR ', ') FROM information_schema.columns WHERE table_schema='$SRC' AND table_name='$t'")
  a=$(q "SELECT COUNT(*) FROM \`$SRC\`.\`$t\`"); b=$(q "SELECT COUNT(*) FROM \`$DST\`.\`$t\`")
  sa=$(ddl "$SRC" "$t"); sb=$(ddl "$DST" "$t")
  ca=$(digest "$SRC" "$t" "$cols"); cb=$(digest "$DST" "$t" "$cols" 2> /dev/null || echo error)
  s=OK
  [ "$sa" = "$sb" ] || s="DIFERENTE (esquema)"
  { [ "$a" = "$b" ] && [ "$ca" = "$cb" ]; } || { [ "$s" = OK ] && s="DIFERENTE (datos)" || s="DIFERENTE (esquema y datos)"; }
  [ "$s" = OK ] || fail=1
  printf '%-34s filas %6s / %6s  contenido %.12s / %.12s  %s\n' "$t" "$a" "$b" "$ca" "$cb" "$s"
done
echo "Tablas comparadas: $n"
# Rutinas, eventos, triggers y vistas, con su definición (y el estado de los eventos: uno restaurado DISABLED no
# correría). El nombre de la base dentro de una definición se normaliza para que la copia pueda llamarse distinto.
objects() {
  q "SELECT CONCAT('rutina ', routine_type, ' ', routine_name, ' ', SHA2(routine_definition, 256)) FROM information_schema.routines WHERE routine_schema='$1'
     UNION ALL SELECT CONCAT('evento ', event_name, ' ', status, ' ', IFNULL(interval_value, ''), ' ', IFNULL(interval_field, ''), ' ', SHA2(event_definition, 256)) FROM information_schema.events WHERE event_schema='$1'
     UNION ALL SELECT CONCAT('trigger ', trigger_name, ' ', action_timing, ' ', event_manipulation, ' ', event_object_table, ' ', SHA2(action_statement, 256)) FROM information_schema.triggers WHERE trigger_schema='$1'
     UNION ALL SELECT CONCAT('vista ', table_name, ' ', SHA2(REPLACE(view_definition, '\`$1\`.', ''), 256)) FROM information_schema.views WHERE table_schema='$1'
     ORDER BY 1"
}
oa=$(objects "$SRC"); ob=$(objects "$DST")
if [ "$oa" != "$ob" ]; then
  echo "DIFERENTE: rutinas, eventos, triggers o vistas"
  printf '%s\n' "$oa" | grep -vxF "$ob" | sed "s/^/  sólo en $SRC: /" || true
  printf '%s\n' "$ob" | grep -vxF "$oa" | sed "s/^/  sólo en $DST: /" || true
  fail=1
fi
echo "Rutinas, eventos, triggers y vistas comparados: $(printf '%s\n' "$oa" | grep -c . || true)"
[ "$fail" -eq 0 ] && echo "RESULTADO: OK, el respaldo es idéntico" || { echo "RESULTADO: DIFERENCIAS"; exit 1; }
