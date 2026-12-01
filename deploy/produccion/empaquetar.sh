#!/bin/sh
# Arma el entregable de producción, independiente del repositorio (README-INSTALACION.md):
#   <destino>/ENTREGA-CHARALES-<AAAA-MM-DD>-<commit>/   y   <destino>/ENTREGA-CHARALES-…tar.gz (+ .tar.gz.sha256)
# Sólo desde un árbol limpio: el contenido corresponde exactamente al commit. Sin datos de demostración (ni la semilla
# de pruebas: api/demo.ts, .build/seed.mjs), sin .env reales, pruebas, cachés ni dependencias de desarrollo.
#   sh deploy/produccion/empaquetar.sh [destino] [archivo-de-resultados-de-pruebas]
# Necesita las dependencias de desarrollo instaladas (npm ci) para compilar.
set -eu
cd "$(dirname "$0")/../.."
DEST=${1:-entrega}
RESULTS=${2:-}
[ -z "$(git status --porcelain)" ] || { echo "El árbol tiene cambios sin commit: el paquete debe salir de un commit." >&2; exit 1; }

COMMIT=$(git rev-parse HEAD)
SHORT=$(git rev-parse --short=7 HEAD)
BRANCH=$(git rev-parse --abbrev-ref HEAD)
DAY=$(date -u +%F)
NAME=ENTREGA-CHARALES-$DAY-$SHORT
OUT=$DEST/$NAME

rm -rf dist api/.build
npm run build
npm run api:build
B=dist/project/browser
# Lo mismo que exige la E2E «the production build carries no fictitious data»: datos, cuentas y la página técnica.
if grep -rlE '@example\.com|demo1234|Datos desde la API|Av\. Siempre Viva' "$B" >/dev/null; then
  echo "El build de producción contiene datos o cuentas de demostración." >&2; exit 1
fi

rm -rf "$OUT" "$OUT.tar.gz" "$OUT.tar.gz.sha256"
mkdir -p "$OUT/frontend" "$OUT/backend/api/.build" "$OUT/database" "$OUT/deployment" "$OUT/docs"
cp -R "$B" "$OUT/frontend/dist"

# API: el código que ejecuta Node (TypeScript nativo) y el dominio ya compilado. Ni pruebas ni datos ficticios.
git ls-files api db/mariadb/010_permisos_app.sql db/mariadb/migrations docs/escuela_futbol_mariadb.sql \
    db/mariadb/scripts/backup.sh db/mariadb/scripts/restore.sh db/mariadb/scripts/verify-backup.sh \
    package.json package-lock.json LICENSE |
  grep -Ev '\.test\.ts$|^api/(test-db\.ts|demo\.ts|perf-data\.sql|domain/)' |
  COPYFILE_DISABLE=1 tar -cf - -T - | tar -xf - -C "$OUT/backend"
cp api/.build/domain.mjs "$OUT/backend/api/.build/"
mkdir -p "$OUT/backend/bin" && cp deploy/produccion/bin/*.sh "$OUT/backend/bin/" && chmod 755 "$OUT/backend/bin/"*.sh
(cd "$OUT/backend" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error)
if find "$OUT/backend/node_modules" -name '*.node' | grep -q .; then
  echo "Hay módulos nativos: el paquete dejaría de ser portable entre plataformas." >&2; exit 1
fi
rm -f "$OUT/backend/node_modules/.package-lock.json"

cp deploy/mariadb/cuentas.sql deploy/produccion/mariadb-charales.cnf deploy/produccion/mariadb-tz.conf "$OUT/database/"
for f in api.env.example admin.env.example charales-api.service charales-api-hardening.conf charales-backup.service \
  charales-backup.timer journald-charales.conf apache-charales.conf nginx-charales.conf nginx-security-headers.conf; do
  cp "deploy/produccion/$f" "$OUT/deployment/"
done
cp docs/deployment/PROCEDIMIENTO_PRODUCCION.md docs/API.md \
  docs/AUTHORIZATION.md docs/database/MARIADB.md "$OUT/docs/"
cp deploy/produccion/README-INSTALACION.md LICENSE "$OUT/"
find "$OUT" \( -name .DS_Store -o -name '._*' -o -name '*.log' \) -exec rm -f {} +

# Nada que parezca un secreto o un archivo local.
if find "$OUT" \( -name '.env' -o -name '*.env' -o -name '*.pem' -o -name '*.key' -o -name '.my.cnf' -o -name '*.sql.gz' \) | grep -q . ||
   grep -rIlE 'BEGIN [A-Z ]*PRIVATE KEY|re_[A-Za-z0-9]{20,}|/Users/|orb\.local' "$OUT" --exclude-dir=node_modules | grep -q .; then
  echo "El paquete contiene algo que parece un secreto o una ruta local." >&2; exit 1
fi

ver() { node -p 'require(process.argv[1]).version' "$(cd "$OUT/backend/node_modules/$1" && pwd)/package.json"; }
count() { find "$OUT/$1" -type f | wc -l | tr -d ' '; }
size() { du -sh "$OUT/$1" | cut -f1; }
{
  echo "# Manifiesto de la entrega"
  echo
  echo "| Campo | Valor |"
  echo "| --- | --- |"
  echo "| Versión de entrega | \`$NAME\` |"
  echo "| Commit | \`$COMMIT\` |"
  echo "| Rama de origen | \`$BRANCH\` |"
  echo "| Fecha de compilación | $(date -u '+%Y-%m-%d %H:%M:%S UTC') |"
  echo "| Compilado con | Node $(node --version), npm $(npm --version), $(uname -s) $(uname -m) |"
  echo "| Node.js requerido | \`$(node -p "require('./package.json').engines.node")\` |"
  echo "| Angular | $(ver @angular/core) (incluido: frontend compilado y dominio de la API) |"
  echo "| Driver mariadb | $(ver mariadb) |"
  echo "| MariaDB requerido | 10.6 o mayor (probado con 10.11) |"
  echo
  echo "## Compilación"
  echo
  echo '```sh'
  echo "npm ci                                   # dependencias de desarrollo, sólo para compilar"
  echo "npm run build                            # Angular, configuración production → frontend/dist"
  echo "npm run api:build                        # dominio de la API (esbuild) → backend/api/.build/domain.mjs"
  echo "npm ci --omit=dev --ignore-scripts       # en backend/: dependencias de producción"
  echo "sh deploy/produccion/empaquetar.sh       # este paquete"
  echo '```'
  echo
  echo "## Pruebas"
  echo
  if [ -n "$RESULTS" ] && [ -f "$RESULTS" ]; then cat "$RESULTS"; else echo "No se adjuntaron resultados de pruebas."; fi
  echo
  echo "## Contenido"
  echo
  echo "| Carpeta | Archivos | Tamaño | Qué es |"
  echo "| --- | ---: | ---: | --- |"
  echo "| \`frontend/dist/\` | $(count frontend/dist) | $(size frontend/dist) | Aplicación Angular compilada (DocumentRoot): index.html, JS, CSS, favicon, manifest, iconos |"
  echo "| \`backend/api/\` | $(count backend/api) | $(size backend/api) | API (Node, TypeScript nativo) y \`.build/domain.mjs\` |"
  echo "| \`backend/bin/\` | $(count backend/bin) | $(size backend/bin) | Preparar la base, crear administrador, enlace de acceso, salud |"
  echo "| \`backend/db/\`, \`backend/docs/\` | $(( $(count backend/db) + $(count backend/docs) )) | | Esquema, migraciones 001–010, permisos, respaldo/restauración/verificación |"
  echo "| \`backend/node_modules/\` | $(count backend/node_modules) | $(size backend/node_modules) | Sólo dependencias de producción, JavaScript puro |"
  echo "| \`database/\` | $(count database) | | Cuentas con privilegios mínimos (plantilla), configuración de MariaDB |"
  echo "| \`deployment/\` | $(count deployment) | | systemd, Apache, Nginx, journald, plantillas de variables (sin valores) |"
  echo "| \`docs/\` | $(count docs) | | Guías de referencia |"
  echo
  echo "No incluye: contraseñas, tokens, archivos .env reales, claves, respaldos, datos de personas, datos ni cuentas de"
  echo "demostración (\`api/demo.ts\` y la semilla de pruebas se quedan en el repositorio), pruebas, dependencias de desarrollo."
  echo
  echo "## Limitaciones conocidas"
  echo
  echo "- Los enlaces de \`docs/\` apuntan a otros documentos del repositorio que no viajan en el paquete."
  echo "- Sin correo configurado (\`MAIL_PROVIDER=none\`) las invitaciones y la recuperación de contraseña por correo responden 503: el acceso se da con \`backend/bin/charales-access-link.sh\`."
  echo "- TLS no se configura aquí: la plantilla de Apache es HTTP; con HTTPS, \`APP_URL=https://…\` y sin \`COOKIE_SECURE=false\`."
  echo "- La plantilla de Nginx no se probó con \`nginx -t\` en esta entrega; la de Apache sí (AlmaLinux 9)."
  echo "- Respaldos: no se borran solos ni se copian fuera del servidor."
  echo "- El bundle contiene la frase del aviso «Instalación de demostración con datos ficticios.» de la pantalla de acceso: sólo se muestra con el entorno \`demo\` (APP_ENVIRONMENT, probado en environment-notes.spec.ts); en producción nunca aparece." 
  echo
  echo "Integridad: \`sha256sum -c SHA256SUMS\` (todos los archivos salvo SHA256SUMS)."
} > "$OUT/MANIFEST.md"

(cd "$OUT" && find . -type f ! -name SHA256SUMS | LC_ALL=C sort | sed 's#^\./##' | while IFS= read -r f; do shasum -a 256 "$f"; done > SHA256SUMS)
(cd "$DEST" && COPYFILE_DISABLE=1 tar --no-xattrs --no-mac-metadata --uid 0 --gid 0 --uname root --gname root \
  -czf "$NAME.tar.gz" "$NAME" && shasum -a 256 "$NAME.tar.gz" > "$NAME.tar.gz.sha256")
echo "Entrega: $OUT ($(du -sh "$OUT" | cut -f1)) · $OUT.tar.gz ($(du -h "$OUT.tar.gz" | cut -f1)) · $(cut -d' ' -f1 "$OUT.tar.gz.sha256")"
