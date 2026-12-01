# Servidor de demostración en OrbStack (AlmaLinux 9 · ARM64)

Instalación reproducible de Charales como servidor de demostración **persistente** en una máquina de OrbStack, en un Mac
con Apple Silicon y accesible **sólo desde ese Mac**. Sigue la arquitectura de
[`PROCEDIMIENTO_PRODUCCION.md`](PROCEDIMIENTO_PRODUCCION.md) (API bajo systemd, proxy del mismo origen,
`/etc/charales/api.env`, cuentas de [`deploy/mariadb/cuentas.sql`](../../deploy/mariadb/cuentas.sql)), con **Apache**
en lugar de nginx y **HTTP**. Sin PM2 ni Docker. Los archivos de configuración están en
[`deploy/orbstack/`](../../deploy/orbstack).

**Estado al 2026-12-01** (verificado; detalle en el § 11):

| Qué                       | Estado                                                                                                         |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Release activa            | `/srv/charales/releases/234a979-api`: commit `234a979` + parches 0001 y 0002 (§ 9), build `production`         |
| Datos                     | ficticios de `db:setup -- --demo`; nunca se cargaron datos reales                                              |
| Apache                    | [`deploy/orbstack/apache-charales.conf`](../../deploy/orbstack/apache-charales.conf), endurecido (§ 10)        |
| journald                  | persistente, [`deploy/orbstack/journald-charales.conf`](../../deploy/orbstack/journald-charales.conf)          |
| Servicio de la API        | [`deploy/orbstack/charales-api.service`](../../deploy/orbstack/charales-api.service)                           |
| Endurecimiento de systemd | **propuesto, no aplicado**: [`charales-api-hardening.conf`](../../deploy/orbstack/charales-api-hardening.conf) |
| Frontend de la rama nueva | `jorgesucre/feat/entornos-y-favicon` (build `demo`, favicon): **sin desplegar**                                |

## 1. Arquitectura

```text
Safari / Chrome (macOS) ── http://charales.orb.local ──►  VM «charales» (AlmaLinux 9.9, aarch64)
                                                           ├─ httpd :80   estáticos de Angular + proxy de /api/ y /auth/
                                                           │      └─► 127.0.0.2:3000  charales-api (Node 24, systemd)
                                                           │                └─► /var/lib/mysql/mysql.sock
                                                           └─ mariadb 10.11 (sin TCP: skip-networking)
```

| Puerto / socket             | Dónde escucha        | Visible desde                                                    |
| --------------------------- | -------------------- | ---------------------------------------------------------------- |
| 80 (Apache)                 | todas las interfaces | el Mac: `charales.orb.local` (y `localhost`, § 12)               |
| 3000 (API)                  | `127.0.0.2` de la VM | sólo la VM (OrbStack reenvía al Mac `127.0.0.1`, no `127.0.0.2`) |
| `/var/lib/mysql/mysql.sock` | socket local         | sólo la VM                                                       |
| `/health`                   | a través de Apache   | sólo la VM (`Require local`; desde el Mac, 403)                  |

**Abre la app en `http://charales.orb.local/`** (escribe `http://`). Es el único origen que la API acepta (`APP_URL`):
desde `http://localhost` o `https://charales.orb.local` (proxy HTTPS de OrbStack) la página carga, pero el login
responde 403. Cuentas de la demo: `@example.com`, contraseña `demo1234` (p. ej. `admin@example.com`).

## 2. Versiones

| Componente | Versión                  | Origen                            |
| ---------- | ------------------------ | --------------------------------- |
| AlmaLinux  | 9.9, kernel OrbStack 7.2 | imagen `alma:9` de OrbStack       |
| Node.js    | 24.22.1 (npm 11.19.1)    | AppStream, módulo `nodejs:24`     |
| MariaDB    | 10.11.18                 | AppStream, módulo `mariadb:10.11` |
| Apache     | 2.4.62                   | AppStream (`httpd`)               |
| OrbStack   | 2.2.5                    | —                                 |

La API necesita Node **24.15 o mayor** (TypeScript nativo) y el esquema, MariaDB **10.6 o mayor** (el 10.5 por defecto
de AlmaLinux 9 no sirve). Ambos están en los repositorios oficiales: sin NodeSource ni repositorio de MariaDB.

## 3. Recursos

`orb create --memory 8G --cpus 4 --disk 60G alma:9 charales`. Los límites efectivos se leen del cgroup (`free`,
`nproc` y `df` muestran la máquina compartida de OrbStack):

```sh
orb -m charales cat /sys/fs/cgroup/cpu.max      # 400000 100000 → 4 CPU
orb -m charales cat /sys/fs/cgroup/memory.max   # 8589934592    → 8 GiB
orb config show | grep 'machine.charales'       # cpu, memory_mib, disk_bytes
```

Consumo medido: ~600 MiB la VM, ~250 MiB de pico la API (límite 1 GiB), journal 8 MiB.

## 4. Archivos

| Ruta                                                      | Dueño / modo                    | Contenido                                                    |
| --------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------ |
| `/srv/charales/releases/<sha>/` · `/srv/charales/current` | root, sólo lectura              | clon + build + dependencias de ejecución; enlace a la activa |
| `/srv/charales/patches/`                                  | root                            | parches de la release 234a979 (§ 9)                          |
| `/etc/charales/api.env`                                   | root:charales 640               | variables de la API (§ 6)                                    |
| `/etc/charales/admin.env`, `app.secret`                   | root 600                        | credenciales de `charales_admin` / `charales_app`            |
| `/etc/charales/backup/.my.cnf`                            | root 600                        | credenciales de `charales_backup`                            |
| `/etc/my.cnf.d/charales.cnf`                              | root 644                        | `skip-networking`, `event_scheduler=ON`, utf8mb4             |
| `/etc/systemd/system/mariadb.service.d/charales-tz.conf`  | root 644                        | `TZ=America/Mexico_City`                                     |
| `/etc/systemd/system/charales-api.service`                | root 644                        | servicio de la API                                           |
| `/etc/systemd/system/charales-backup.{service,timer}`     | root 644                        | respaldo diario                                              |
| `/etc/httpd/conf.d/charales.conf`                         | root 644                        | = `deploy/orbstack/apache-charales.conf`                     |
| `/etc/systemd/journald.conf.d/charales.conf`              | root 644                        | = `deploy/orbstack/journald-charales.conf`                   |
| `/var/log/journal/`                                       | root:systemd-journal 2755 + ACL | journal persistente (archivos 640)                           |
| `/var/backups/charales/`                                  | root 700                        | respaldos `escuela_futbol_FECHA.sql.gz` (600)                |
| `/root/charales.conf.antes-20261201-082038`               | root                            | Apache antes del endurecimiento (para volver atrás)          |

Ningún secreto está en el repositorio ni en el Mac.

## 5. Base de datos

- Base `escuela_futbol`, `utf8mb4_unicode_ci`. Cuentas de `cuentas.sql` (`@localhost`, contraseñas aleatorias de 32
  caracteres): `charales_app` (`SELECT, INSERT, UPDATE, DELETE`: la API; **verificado** que basta, F5-13),
  `charales_admin` (privilegios de esquema: `db:setup`), `charales_backup` (lectura para el volcado).
- `root` sólo por socket (`unix_socket`); sin usuarios anónimos ni base `test`. Hora `CST`, como la CI.
- Bases que dejaron las pruebas (las suites las conservan por diseño): 71 `ef_*` y `escuela_futbol_ensayo` (ensayo de
  restauración). No contienen datos reales; se pueden borrar a mano cuando ya no sirvan.

## 6. Variables de la API (`/etc/charales/api.env`)

`NODE_ENV=production`, `TZ=America/Mexico_City`, `HOST=127.0.0.2`, `PORT=3000`, `APP_URL=http://charales.orb.local`,
`COOKIE_SECURE=false` (sin HTTPS; sólo se admite con `APP_URL` `http://`), `TRUSTED_PROXIES=127.0.0.1` (Apache),
`MAIL_PROVIDER=none`, `DB_SOCKET=/var/lib/mysql/mysql.sock`, `DB_NAME=escuela_futbol`, `DB_USER=charales_app`,
`DB_POOL_SIZE=10` y `DB_PASSWORD` (secreto). Sin comentarios en la misma línea.

## 7. Instalación paso a paso

Como **root** en la VM (`orb -m charales -u root`). El repositorio del Mac se ve en la VM en la misma ruta y sólo se
lee. Ningún paso sobrescribe sin comprobar.

1. **OrbStack (en el Mac, una vez):** `orb config set machines.expose_ports_to_lan false`, después `orb stop && orb start`.
2. **Paquetes:**

   ```sh
   dnf -y module reset nodejs mariadb && dnf -y module enable nodejs:24 mariadb:10.11
   dnf -y install nodejs npm mariadb-server mariadb httpd git rsync tar gzip procps-ng iproute lsof
   ```

3. **MariaDB:** `/etc/my.cnf.d/charales.cnf` con `[mysqld]` `skip-networking`, `event_scheduler=ON`,
   `character-set-server=utf8mb4`, `collation-server=utf8mb4_unicode_ci`; drop-in
   `mariadb.service.d/charales-tz.conf` con `Environment=TZ=America/Mexico_City`;
   `systemctl daemon-reload && systemctl enable --now mariadb`.
4. **Usuario y cuentas:** `useradd --system --home-dir /srv/charales --no-create-home --shell /sbin/nologin charales`;
   directorios del § 4; `cuentas.sql` con contraseñas de `head -c 32 /dev/urandom | base64 | tr -dc A-Za-z0-9`, que
   se guardan sólo en `/etc/charales` (600).
5. **Código y build** (como `charales`, nunca root):

   ```sh
   REL=/srv/charales/releases/<sha>
   git -c safe.directory='*' clone --no-hardlinks /RUTA/DEL/REPO $REL && git -C $REL checkout --detach <sha>
   chown -R charales:charales $REL && cd $REL
   B="runuser -u charales -- env HOME=/var/tmp/charales-build NG_CLI_ANALYTICS=false"
   $B npm ci --no-audit --no-fund
   $B npm run build:demo        # desde la rama entornos-y-favicon; antes: npm run build + parches del § 9
   $B npm run api:build
   ```

6. **Esquema y datos demo** (antes de quitar las dependencias de desarrollo), con `charales_admin`:
   `DB_SOCKET=/var/lib/mysql/mysql.sock DB_NAME=escuela_futbol DB_USER=… DB_PASSWORD=… npm run db:setup -- --demo`
   (sólo en una base sin usuarios; **nunca** con datos reales).
7. **Activar:** `npm prune --omit=dev`, `chown -R root:root $REL`, `chmod -R go-w $REL`,
   `ln -sfn $REL /srv/charales/current`.
8. **Servicios:**

   ```sh
   R=/RUTA/DEL/REPO/deploy/orbstack
   install -m 644 $R/charales-api.service /etc/systemd/system/
   install -m 644 $R/apache-charales.conf /etc/httpd/conf.d/charales.conf
   install -D -m 644 $R/journald-charales.conf /etc/systemd/journald.conf.d/charales.conf
   mkdir -p /var/log/journal && systemd-tmpfiles --create --prefix /var/log/journal
   systemctl restart systemd-journald && journalctl --flush
   systemctl daemon-reload && apachectl configtest
   systemctl enable --now charales-api httpd charales-backup.timer
   ```

   `charales-backup.service`: oneshot, `HOME=/etc/charales/backup`, `UMask=0077`,
   `ExecStart=/bin/sh /srv/charales/current/db/mariadb/scripts/backup.sh escuela_futbol /var/backups/charales`;
   `.timer`: `OnCalendar=*-*-* 02:30:00 America/Mexico_City`, `Persistent=true`.

## 8. Operación

| Qué                     | Comando (root en la VM, salvo «Mac»)                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| Encender / apagar (Mac) | `orb start charales` / `orb stop charales`; los servicios arrancan solos                    |
| Estado                  | `systemctl status mariadb charales-api httpd charales-backup.timer`                         |
| Salud de la API         | `curl -s http://127.0.0.2:3000/health`                                                      |
| Logs                    | `journalctl -u charales-api` · `journalctl -t httpd-charales` · `-b -1` (arranque anterior) |
| Errores                 | `journalctl -b -p err`                                                                      |
| Tamaño del journal      | `journalctl --disk-usage` (máx. 1 GiB, 3 meses: `journald-charales.conf`)                   |
| Tras cambiar `api.env`  | `systemctl restart charales-api`                                                            |

**Actualizar:** release nueva (§ 7.5–7.7) con un respaldo antes; si hay migraciones, `db:setup` **sin** `--demo` con
`charales_admin`; `ln -sfn`, `systemctl restart charales-api && systemctl reload httpd`. Volver atrás: `ln -sfn` a la
anterior (y restaurar la base si hubo migraciones).

**Respaldos:** diario a las 02:30 (o al arrancar, si estaba apagada); manual con
`systemctl start charales-backup.service`. **No se borran solos.** Restaurar siempre en una base nueva:
`restore.sh ARCHIVO.sql.gz escuela_futbol_restaurada`, comprobar con
`verify-backup.sh escuela_futbol escuela_futbol_restaurada`, dar `SELECT, INSERT, UPDATE, DELETE` a `charales_app` y
cambiar `DB_NAME`. El `verify-backup.sh` de la release activa es el anterior (`CHECKSUM TABLE`, § 12); el de la rama
compara contenido.

## 9. Parches de la release 234a979

La release activa se construyó con dos parches locales, que ya son commits en la rama `jorgesucre/fix/cierre-demo-orbstack`
(y en `entornos-y-favicon`): `0001-reconectar-api.patch` = `00ea161` (el frontend vuelve a usar la API) y
`0002-auditoria-modulo-nulo.patch` = `a812a74` (`ng build` fallaba por TS2345). Una release hecha desde esas ramas no
necesita parches.

## 10. Seguridad

| Área                  | Estado                                                                                                                                                                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Puertos               | sólo `*:80` (Apache) y `127.0.0.2:3000` (API); MariaDB sin TCP; DHCP de OrbStack                                                                                             |
| Apache                | `TraceEnable Off`; `/icons/`, `/poweredby.png`, `/.noindex.html`, `/system_noindex_logo.png` → 403; archivos ocultos del build → 403; `ServerTokens Prod`; sin proxy abierto |
| Proxy                 | sólo `/api/…` y `/auth/…`; `Proxy` del cliente eliminada (httpoxy); `/health` sólo local                                                                                     |
| Cabeceras             | CSP, nosniff, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, una sola vez (la API pone las suyas)                                                               |
| Caché                 | inmutable sólo lo que tiene huella (`main-XXXXXXXX.js`); favicon, manifest y escudo se revalidan; SPA `no-store`                                                             |
| Cookies / CORS / CSRF | `HttpOnly; SameSite=Strict` (sin `Secure`: HTTP); CORS sólo para `APP_URL`; otro `Origin` → 403                                                                              |
| Secretos              | `/etc/charales` 640/600; ninguna contraseña en journal, logs ni release; `/proc/<pid>/environ` 400                                                                           |
| Logs                  | journal persistente (root:systemd-journal, 640 + ACL `adm`/`wheel`); `charales` no los lee                                                                                   |
| Respaldos             | root 700/600, sin cifrar (datos ficticios); `respaldo-programado.sh` (GPG) es el de producción                                                                               |
| systemd (API)         | exposición 9.2 «UNSAFE»; con la propuesta, 3.1 «OK» (§ 10.1)                                                                                                                 |

### 10.1 Propuesta de endurecimiento de la API (pendiente de autorización)

[`charales-api-hardening.conf`](../../deploy/orbstack/charales-api-hardening.conf) es un drop-in para
`/etc/systemd/system/charales-api.service.d/hardening.conf`. Añade a lo que ya tiene el servicio (NoNewPrivileges,
PrivateTmp, ProtectSystem=strict, ProtectHome, ReadOnlyPaths, InaccessiblePaths, MemoryMax): sin capacidades,
`PrivateUsers`, `PrivateDevices`, `ProtectKernel*`, `ProtectControlGroups`, `ProtectClock`, `ProtectHostname`,
`ProtectProc=invisible`, `ProcSubset=pid`, `RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6`, `RestrictNamespaces`,
`RestrictRealtime`, `RestrictSUIDSGID`, `LockPersonality`, `RemoveIPC`, `SystemCallFilter=@system-service` sin
`@privileged @resources`, `UMask=0077`. **No** `MemoryDenyWriteExecute` (rompe el JIT de V8).

Probado con la API real en una unidad transitoria (misma release, usuario, `EnvironmentFile` con otro puerto): arranca,
valida la configuración y las migraciones, conecta con MariaDB por socket, `/health` ok, `/auth/session` 401, scrypt
funciona; `CapEff` 0, `NoNewPrivs` 1, seccomp activo. No se probó un login completo con la unidad endurecida (escribiría
en la base): es la primera comprobación tras aplicarla.

Aplicarla: `install -D -m 644 deploy/orbstack/charales-api-hardening.conf
/etc/systemd/system/charales-api.service.d/hardening.conf && systemctl daemon-reload && systemctl restart charales-api`,
y verificar `/health`, un login y `journalctl -u charales-api`. Quitarla: borrar ese archivo, `daemon-reload`, `restart`.
Efectos posibles: cualquier función futura que escriba archivos, cree procesos hijos con privilegios o use otras
familias de sockets fallará con EPERM hasta ajustar el drop-in.

## 11. Verificación (2026-12-01)

| Prueba                                                      | Resultado                                                                                                                 |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| MariaDB, API, Apache, timer                                 | `active` y respondiendo; sin unidades fallidas                                                                            |
| Login, sesión, CRUD, CSRF, logout (desde el Mac)            | 200 / 200 / 200 / 403 / 204 → 401; auditoría con la IP del cliente                                                        |
| Reinicio de servicios y de la VM                            | todo arranca solo; datos y login intactos                                                                                 |
| journald tras reiniciar la VM                               | el arranque anterior y un marcador escrito antes del reinicio siguen en `journalctl -b -1`                                |
| Apache endurecido (también tras reiniciar)                  | TRACE 405; `/icons/` y alias 403; `/apifoo` → SPA; cabeceras una vez; caché correcta; app arranca en Chrome               |
| Exposición                                                  | `localhost:3000`/`3306` del Mac y la IP LAN del Mac sin respuesta                                                         |
| Rama `entornos-y-favicon` en la VM (Node 24, MariaDB 10.11) | Angular 28/28 archivos; API 442/442; checks 42/42; respaldo idéntico                                                      |
| La misma rama en el Mac (Node 26, MariaDB 13 temporal)      | Angular 28/28 archivos; API 445/445; E2E 24/24 en Chrome; builds `servidor`, `demo` y `servidor,demo`; 0 vulnerabilidades |

No hecho: E2E en la VM (no hay Chrome) y Postman (sin CLI). Validación visual sólo con Chrome headless.

## 12. Limitaciones de OrbStack y problemas conocidos

- **SELinux** desactivado (no se puede activar en el kernel de OrbStack); **firewalld** no instalado: no protegen nada.
  La protección de puertos es MariaDB sin TCP, la API en `127.0.0.2` y `machines.expose_ports_to_lan=false`.
- OrbStack reenvía al `localhost` del Mac lo que la VM escucha en `0.0.0.0` **y en `127.0.0.1`**: por eso la API está
  en `127.0.0.2`. OrbStack escucha en `*:80` del Mac; la IP LAN del propio Mac no responde, pero **no se ha probado
  desde otro dispositivo**. El cortafuegos de macOS está desactivado (decisión del usuario).
- `https://charales.orb.local`: proxy HTTPS automático de OrbStack (`network.https`); la página carga, el login no.
- La máquina ve los archivos del Mac (`isolated: false`); la API no (`InaccessiblePaths`).
- `app.start_at_login=false`: tras reiniciar el Mac, hay que abrir OrbStack.
- Apache no limita peticiones por cliente como `limit_req` de nginx; quedan los límites de intentos de la API.
- Sin HTTPS: cookie sin `Secure`; tráfico en claro dentro del Mac.
- La release activa todavía tiene el `verify-backup.sh` con `CHECKSUM TABLE`, que da falsos «DIFERENCIAS» con
  `tutor_jugador` en MariaDB 10.11 (MDEV-32079); corregido en la rama (`ca910d7`).
- `api/test-db.ts` y `api/setup.test.ts` siguen usando `CHECKSUM TABLE` para «nada cambió»: mismo riesgo latente.
