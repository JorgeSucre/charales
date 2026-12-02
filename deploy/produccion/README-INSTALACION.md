# Charales · instalación de producción

Este paquete instala Charales (gestión de una escuela de fútbol) en un servidor Linux limpio, sin el repositorio Git y
sin datos de demostración. Versión, commit, pruebas y contenido: `MANIFEST.md`. Integridad: `sha256sum -c SHA256SUMS`.

Probado en AlmaLinux 9.9 (ARM64) con Node.js 24.22, MariaDB 10.11 y Apache 2.4.62. Cualquier distribución con
systemd y esas versiones sirve; los comandos de paquetes son de RHEL/AlmaLinux (`dnf`).

## 1. Requisitos

| Componente     | Versión                                                    | Notas                                                  |
| -------------- | ---------------------------------------------------------- | ------------------------------------------------------ |
| Node.js        | **24.15 o mayor** (o 26)                                   | La API usa TypeScript nativo de Node: 22 no sirve      |
| MariaDB        | **10.6 o mayor** (10.11 LTS recomendado)                   | AlmaLinux 9: módulo `mariadb:10.11` (el 10.5 no sirve) |
| Apache o Nginx | Apache 2.4 (`mod_proxy_http`, `mod_headers`) o Nginx 1.25+ | Sirve el frontend y hace de proxy hacia la API         |
| systemd        | cualquiera reciente                                        | Servicio de la API, respaldos, journald                |
| curl, gzip     | cualquiera                                                 | Comprobaciones y respaldos                             |

AlmaLinux 9: `dnf module enable -y nodejs:24 mariadb:10.11 && dnf install -y nodejs mariadb-server mariadb httpd`.
No hace falta npm en el servidor: `backend/node_modules` ya trae sólo las dependencias de producción (código
JavaScript, sin módulos nativos). Si prefieres instalarlas tú: `cd backend && npm ci --omit=dev` (necesita npm y red).

## 2. Contenido y destino

```text
/srv/charales/releases/<versión>/      ← este paquete, tal cual (dueño root, sólo lectura)
├── frontend/dist/                     ← DocumentRoot de Apache/Nginx (index.html, JS, CSS, favicon, manifest, iconos)
├── backend/                           ← API: node api/server.ts (WorkingDirectory del servicio)
│   ├── api/  api/.build/domain.mjs    ← código y servicios de dominio ya compilados
│   ├── docs/escuela_futbol_mariadb.sql, db/mariadb/   ← esquema, migraciones, permisos, scripts de respaldo
│   ├── bin/                           ← charales-db-setup.sh, charales-admin.sh, charales-access-link.sh, charales-health.sh
│   └── node_modules/                  ← dependencias de producción
├── database/                          ← cuentas.sql, configuración de MariaDB
├── deployment/                        ← systemd, Apache, Nginx, journald, plantillas de variables
└── docs/                              ← guías de referencia
/srv/charales/current → releases/<versión>
```

```sh
useradd --system --home-dir /srv/charales --no-create-home --shell /sbin/nologin charales
install -d -m 755 /srv/charales/releases
tar -xzf ENTREGA-CHARALES-*.tar.gz -C /srv/charales/releases
cd /srv/charales/releases/ENTREGA-CHARALES-* && sha256sum -c --quiet SHA256SUMS && echo íntegro
chown -R root:root . && chmod -R go-w .
ln -sfn "$PWD" /srv/charales/current
```

## 3. MariaDB

```sh
install -m 644 database/mariadb-charales.cnf /etc/my.cnf.d/charales.cnf
install -D -m 644 database/mariadb-tz.conf /etc/systemd/system/mariadb.service.d/charales-tz.conf
systemctl daemon-reload && systemctl enable --now mariadb
mariadb -N -e "SELECT VERSION(), @@event_scheduler, @@skip_networking"     # ≥ 10.6 · ON · 1
```

## 4. Base de datos y cuentas (privilegios mínimos)

Contraseñas aleatorias, guardadas sólo en el servidor:

```sh
gen() { head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 32; }
ADM=$(gen); APP=$(gen); BKP=$(gen)
mariadb -e "CREATE DATABASE escuela_futbol CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
sed -e "s/CAMBIAR_ADMIN/$ADM/" -e "s/CAMBIAR_APP/$APP/" -e "s/CAMBIAR_BACKUP/$BKP/" database/cuentas.sql | mariadb
install -d -o root -g charales -m 750 /etc/charales; install -d -m 700 /etc/charales/backup
```

| Cuenta            | Privilegios sobre `escuela_futbol`                                                        | La usa                                     |
| ----------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------ |
| `charales_admin`  | esquema (CREATE, ALTER, rutinas, eventos, triggers…)                                      | `bin/charales-db-setup.sh`, administración |
| `charales_app`    | `SELECT, INSERT, UPDATE, DELETE`                                                          | la API (servicio)                          |
| `charales_backup` | lectura para el volcado (`SELECT, LOCK TABLES, SHOW VIEW, EVENT, TRIGGER` + `mysql.proc`) | el respaldo diario                         |

## 5. Variables de entorno

```sh
install -o root -g charales -m 640 deployment/api.env.example /etc/charales/api.env     # completa APP_URL y DB_PASSWORD=$APP
install -o root -g root -m 600 deployment/admin.env.example /etc/charales/admin.env     # DB_PASSWORD=$ADM
printf '[client]\nuser=charales_backup\npassword=%s\n' "$BKP" > /etc/charales/backup/.my.cnf && chmod 600 /etc/charales/backup/.my.cnf
unset ADM APP BKP
```

`deployment/api.env.example` documenta **todas** las variables que lee el código (obligatorias y opcionales). Lo mínimo:
`NODE_ENV=production`, `TZ`, `HOST=127.0.0.1`, `PORT=3000`, `APP_URL` (dirección pública exacta), `TRUSTED_PROXIES`
(IP del proxy), `MAIL_PROVIDER` (`resend` o `none`), `DB_SOCKET`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`. Sin HTTPS:
`APP_URL=http://…` y `COOKIE_SECURE=false` (la API sólo lo admite así, y avisa en el log). La API se niega a arrancar
con una configuración insegura o incompleta, y lo dice en `journalctl -u charales-api`.

## 6. Esquema y primer administrador

```sh
/srv/charales/current/backend/bin/charales-db-setup.sh      # esquema + migraciones 001–010 + permisos; usuarios: 0
```

Sin datos de demostración: no hay cuentas, jugadores ni contraseñas predeterminadas (`--demo` se niega en producción y
este paquete no incluye la semilla). Primer administrador, una de dos formas:

- **Interactiva** (quien instala es el administrador): `bin/charales-admin.sh` pide correo, nombre y contraseña.
- **Credencial generada + cambio obligatorio** (quien instala no es el administrador):

  ```sh
  cd /srv/charales/current/backend
  CHARALES_ADMIN_EMAIL=direccion@su-escuela.mx CHARALES_ADMIN_NAME='Nombre Apellido' \
    CHARALES_ADMIN_PASSWORD="$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 32)Aa1" bin/charales-admin.sh
  bin/charales-access-link.sh direccion@su-escuela.mx    # imprime UNA vez el enlace (60 min, un solo uso)
  ```

  La contraseña generada no se muestra ni se guarda; la persona entra con el enlace y fija la suya. Si vence, se emite
  otro con el mismo comando. Entrega el enlace por un canal confiable.

**Cambiar la contraseña después:** en la aplicación, menú de usuario → «Cambiar contraseña». Si se olvidó y no hay
correo configurado: `bin/charales-access-link.sh <correo>`.

## 7. Servicios

```sh
install -m 644 deployment/charales-api.service /etc/systemd/system/
install -D -m 644 deployment/charales-api-hardening.conf /etc/systemd/system/charales-api.service.d/hardening.conf
install -m 644 deployment/charales-backup.service deployment/charales-backup.timer /etc/systemd/system/
install -D -m 644 deployment/journald-charales.conf /etc/systemd/journald.conf.d/charales.conf
install -d -m 700 /var/backups/charales /var/log/journal && systemd-tmpfiles --create --prefix /var/log/journal
systemctl restart systemd-journald
systemctl daemon-reload && systemctl enable --now charales-api charales-backup.timer
/srv/charales/current/backend/bin/charales-health.sh   # {"status":"ok","database":"ok"}
```

**Apache** (`deployment/apache-charales.conf`): sustituye `escuela.example`, cópialo a `/etc/httpd/conf.d/charales.conf`,
`apachectl configtest && systemctl enable --now httpd`. **Nginx** (alternativa con TLS): `deployment/nginx-charales.conf`
y `deployment/nginx-security-headers.conf` en `/etc/nginx/snippets/charales-security-headers.conf`; `nginx -t`.

En los dos, el frontend llama a la API en el **mismo origen** (`/api/`, `/auth/`): no hay URL de API que configurar.
`/health` sólo responde desde la propia máquina. Abre en el cortafuegos sólo 80/443; nunca 3000 ni 3306.

## 8. Verificación

- [ ] `bin/charales-health.sh` → ok; `curl -s -o /dev/null -w '%{http_code}' http://<servidor>/health` desde fuera → 403.
- [ ] La página de acceso carga, centrada, sin avisos de demostración; favicon y manifest responden.
- [ ] El administrador entra; contraseña errónea → «Correo o contraseña incorrectos»; «Salir» vuelve al acceso.
- [ ] Un `POST /api/rpc` con otro `Origin` → 403.
- [ ] Alta y edición de una sede; siguen ahí tras `systemctl restart charales-api`.
- [ ] `systemctl start charales-backup.service` deja `/var/backups/charales/escuela_futbol_<fecha>.sql.gz` (600).

## 9. Actualización de una instalación existente

1. Respaldo: `systemctl start charales-backup.service`.
2. Extrae la versión nueva en `/srv/charales/releases/<nueva>` y verifica `SHA256SUMS` (como en § 2).
3. Migraciones pendientes (idempotente; no toca datos de negocio): `/srv/charales/releases/<nueva>/backend/bin/charales-db-setup.sh`.
4. `ln -sfn /srv/charales/releases/<nueva> /srv/charales/current && systemctl restart charales-api && systemctl reload httpd`.
5. Verificación (§ 8). La versión anterior queda en `releases/` para volver atrás.

## 10. Reversión

```sh
ln -sfn /srv/charales/releases/<anterior> /srv/charales/current
systemctl restart charales-api && systemctl reload httpd
```

Si la versión nueva aplicó migraciones, restaura también la base desde el respaldo del paso 9.1, **siempre en una base
nueva** (`backend/db/mariadb/scripts/restore.sh <archivo> escuela_futbol_restaurada`, se niega si existe), compárala
(`verify-backup.sh escuela_futbol escuela_futbol_restaurada`), dale a `charales_app` `SELECT, INSERT, UPDATE, DELETE`
sobre ella y cambia `DB_NAME` en `/etc/charales/api.env`.

## 11. Respaldos y registros

Respaldo diario 02:30 (y al arrancar si estaba apagado) en `/var/backups/charales`, modo 600, **sin borrar los
anteriores**: revisa el espacio y copia alguno fuera del servidor. Contienen datos personales, también de menores.
Registros: `journalctl -u charales-api`, `journalctl -t httpd-charales` (Apache), persistentes con límite de 1 GiB.

Más detalle en `docs/`: `PROCEDIMIENTO_PRODUCCION.md` (operación, monitoreo, retención), `API.md` (referencia de la
API), `AUTHORIZATION.md` (roles y permisos) y `MARIADB.md` (modelo de datos).
