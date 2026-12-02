# Instalación oficial de Charales (base limpia, sin datos de demostración)

Procedimiento para instalar Charales en una escuela: esquema completo, sin registros ficticios, sin cuentas ni
contraseñas predeterminadas, y un primer administrador creado de forma segura. Ensayado el 2026-12-01 en AlmaLinux 9.9
(ARM64) con MariaDB 10.11, Node 24 y Apache 2.4, sobre una base aislada (§ 6).

La arquitectura y el endurecimiento del servidor son los de [`ORBSTACK_DEMO.md`](ORBSTACK_DEMO.md) y
[`PROCEDIMIENTO_PRODUCCION.md`](PROCEDIMIENTO_PRODUCCION.md) (API bajo systemd, Apache delante, MariaDB sin TCP,
cuentas separadas). Esta guía sólo cambia lo que hace oficial a la instalación.

Para instalar en otro servidor sin el repositorio: el paquete de `sh deploy/produccion/empaquetar.sh` y su
[`README-INSTALACION.md`](../../deploy/produccion/README-INSTALACION.md) (frontend compilado, API con sus dependencias
de producción, plantillas genéricas y scripts `bin/`, sin la semilla de pruebas).

## 1. Qué build y qué configuración

| Pieza           | Oficial                                                                                      | No usar                                                                                             |
| --------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Frontend        | `npm run build` (configuración `production`; API en el mismo origen)                         | `build:demo`, `ng serve`, `-c development`                                                          |
|                 | `npm run build:servidor` sólo para el servidor del curso (API en otro puerto, DEPLOYMENT.md) | `build:servidor:demo`                                                                               |
| API (`api.env`) | `NODE_ENV=production`, `MAIL_PROVIDER=resend` o `none`, `COOKIE_SECURE` según haya HTTPS     | `MAIL_CONSOLE=true` (la API lo rechaza)                                                             |
| Base de datos   | `npm run db:setup` y `npm run db:admin`                                                      | `db:setup -- --demo`, `-- --dev-seed`, `020_dev_seed.sql`, `docs/escuela_futbol_mariadb_checks.sql` |

El build `production` no contiene datos ficticios, credenciales de demostración ni la página técnica «Datos desde la
API» (ni su código), y no muestra la nota «Instalación de demostración» (sólo los builds `demo`): la E2E lo comprueba en cada ejecución
(«the production build carries no fictitious data…»). Con `NODE_ENV=production`, `db:setup -- --demo` y
`-- --dev-seed` se niegan antes de tocar la base.

## 2. Base de datos y cuentas

Como en ORBSTACK_DEMO.md § 7.3–7.4: MariaDB con `skip-networking`, `event_scheduler=ON`, utf8mb4 y
`TZ=America/Mexico_City`; base `escuela_futbol`; cuentas de [`deploy/mariadb/cuentas.sql`](../../deploy/mariadb/cuentas.sql)
con contraseñas aleatorias guardadas sólo en el servidor (`/etc/charales`, modo 600/640):

```sh
gen() { head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 32; }
```

## 3. Esquema limpio

Con la cuenta de esquema (`charales_admin`), **sin** opciones:

```sh
DB_SOCKET=/var/lib/mysql/mysql.sock DB_NAME=escuela_futbol DB_USER=charales_admin DB_PASSWORD=… \
  NODE_ENV=production npm run db:setup
```

En una release ya activada (`npm prune --omit=dev`, sin esbuild), `npm run db:setup` falla al compilar: usa
`node api/setup.ts` con las mismas variables, que hace lo mismo sobre `api/.build/domain.mjs` ya construido. Lo mismo
para `npm run db:admin` → `node api/create-admin.ts`.

Resultado esperado: esquema base, migraciones 001–010, matriz de permisos (106 filas) y
`usuarios: 0 · jugadores: 0`. Sólo hay catálogos del sistema: 4 roles, 59 permisos, `version_datos`, `turnos_argon`,
`correo_cupo`. Comprobación (todo debe ser 0):

```sql
SELECT (SELECT COUNT(*) FROM usuarios) usuarios, (SELECT COUNT(*) FROM jugadores) jugadores,
       (SELECT COUNT(*) FROM tutores) tutores, (SELECT COUNT(*) FROM entrenadores) entrenadores,
       (SELECT COUNT(*) FROM sedes) sedes, (SELECT COUNT(*) FROM temporadas) temporadas,
       (SELECT COUNT(*) FROM categorias) categorias, (SELECT COUNT(*) FROM pagos) pagos,
       (SELECT COUNT(*) FROM partidos) partidos, (SELECT COUNT(*) FROM avisos) avisos;
```

## 4. Primer administrador

Nunca hay una contraseña predeterminada. Dos formas, ambas con la cuenta `charales_admin`:

**A. Quien instala es el administrador.** `npm run db:admin` pide correo, nombre y contraseña (política de la app:
8–200 caracteres con letras y números, fuera de la lista de contraseñas comunes); no la muestra ni la guarda.

**B. Credencial generada y cambio obligatorio** (quien instala no es el administrador). Se crea la cuenta con una
contraseña aleatoria que nadie ve y se emite un enlace de un solo uso; la única forma de entrar es fijar su propia
contraseña con ese enlace:

```sh
cd /srv/charales/current
export DB_SOCKET=/var/lib/mysql/mysql.sock DB_NAME=escuela_futbol DB_USER=charales_admin DB_PASSWORD=…
CHARALES_ADMIN_EMAIL=direccion@su-escuela.mx CHARALES_ADMIN_NAME='Nombre Apellido' \
  CHARALES_ADMIN_PASSWORD="$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 32)Aa1" \
  node api/create-admin.ts
APP_URL=https://su-escuela.mx node api/access-link.ts direccion@su-escuela.mx   # imprime el enlace UNA vez
```

El enlace dura 60 minutos, sustituye a los anteriores de la cuenta, queda auditado y se entrega a la persona por un
canal confiable después de confirmar quién es. Al usarlo se fija la contraseña y se cierra el enlace (un segundo uso
responde 400). Si caduca, se emite otro con el mismo comando.

## 5. Verificación de la instalación

- [ ] `curl -s http://127.0.0.2:3000/health` → `{"status":"ok","database":"ok"}` y `/health` desde fuera → 403.
- [ ] El enlace del § 4 fija la contraseña (204) y no se puede reutilizar (400).
- [ ] Login con la contraseña propia (200), contraseña errónea (401), «Salir» vuelve al acceso (sesión → 401).
- [ ] Un `POST /api/rpc` con otro `Origin` → 403 (CSRF).
- [ ] Alta, edición y desactivación de una sede; siguen ahí tras `systemctl restart charales-api`.
- [ ] Todas las páginas del menú cargan sobre la base vacía, sin errores en la consola y sin textos de demostración.
- [ ] La pantalla de acceso está centrada en escritorio y en el teléfono.

## 6. Ensayo del 2026-12-01

En la VM de OrbStack, sobre un `mariadbd` 10.11 aislado (datadir y socket propios: la base `escuela_futbol` de la demo
no se tocó), con el build `production` de la rama `jorgesucre/feat/entornos-y-favicon` servido por un Apache temporal
con `deploy/orbstack/apache-charales.conf`:

| Paso                                         | Resultado                                                                                                      |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `db:setup -- --demo` con NODE_ENV=production | rechazado, sin tocar la base                                                                                   |
| `db:setup`                                   | esquema + 10 migraciones + 106 permisos; 0 registros en 15 tablas de negocio                                   |
| Primer administrador (forma B)               | creado; enlace 204, reutilizado 400                                                                            |
| Login / sesión / errónea / logout            | 200 / ADMINISTRADOR / 401 / 204 → 401                                                                          |
| CSRF                                         | otro origen 403, sin Origin 400                                                                                |
| CRUD de sedes y persistencia                 | alta, edición, baja y alta; intacta tras reiniciar la API                                                      |
| Interfaz (Chrome)                            | 31 páginas × 1280 y 375 px sin errores ni textos de demo; acceso centrado en 6 tamaños; `/admin/api` no existe |

## 7. Datos de demostración: dónde quedan

Sólo para desarrollo y pruebas, nunca en una instalación oficial: `src/app/core/data/mock-db.seed.ts` (semilla de las
pruebas de Angular y de `db:setup -- --demo`), `api/demo.ts`, `db/mariadb/020_dev_seed.sql` (obsoleto),
`docs/escuela_futbol_mariadb_checks.sql` (checks del esquema), las pruebas `api/*.test.ts`, `e2e/` y la colección
Postman. Las cuentas `@example.com` con la contraseña pública `demo1234` sólo existen en esas bases de prueba.
