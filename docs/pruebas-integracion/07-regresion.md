# 07 · Defectos y pruebas de regresión

## 1. DEF-01 — Doble envío crea registros duplicados

| Campo                | Detalle                                                                                                                                                                                                                                                                                                                                               |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Detectado por        | INT-039 (primera versión: doble clic en «Guardar» de Sedes) y un sondeo en «Programar sesión»                                                                                                                                                                                                                                                         |
| Síntoma              | Dos clics seguidos (o Enter + clic) enviaban **dos** peticiones. En sesiones de entrenamiento se crearon **dos filas** (`sesiones_entrenamiento` 5 y 6, mismo objetivo y horario). En Sedes, la segunda petición chocaba con la regla de nombre único y la pantalla mostraba «Ya existe una sede con ese nombre.» aunque la sede sí se había guardado |
| Evidencia antes      | [`antes-correccion/salida-antes.txt`](evidencias/errores/antes-correccion/salida-antes.txt) (`actual: 2, expected: 1`), [`int-resultados-antes.json`](evidencias/errores/antes-correccion/int-resultados-antes.json) (dos `TrainingService.program → 200` y dos filas), [captura](evidencias/errores/antes-correccion/INT-039-fallo.png)              |
| Causa raíz           | `Submission.run()` (`src/app/shared/submission.ts`) no impedía una segunda ejecución mientras la primera estaba en curso. Los botones usan `[disabled]="submission.busy()"`, pero en Angular zoneless ese atributo se aplica en la siguiente detección de cambios: el segundo clic llega antes                                                        |
| Responsable          | Frontend (no backend: la API ejecuta correctamente cada petición que recibe)                                                                                                                                                                                                                                                                          |
| Impacto              | Todos los formularios y acciones que usan `Submission` (33 instancias): datos duplicados donde no hay regla de unicidad (verificado en sesiones de entrenamiento) y mensajes de error falsos donde sí la hay (verificado en sedes)                                                                                                                    |
| Corrección           | `if (this.busy()) return false;` al inicio de `run()`: la segunda llamada se ignora sin cambiar el estado. Se revisó que ningún flujo anida `run()` dentro de otro `run()` (búsqueda en todo `src/app`: 0). Sin cambios de contrato, de API ni de base                                                                                                |
| Pruebas de regresión | `src/app/shared/shared.spec.ts` › «Submission (one operation at a time)» (2 pruebas; la primera **falla sin la corrección** y pasa con ella) · `e2e/integracion.e2e.ts` INT-039 (sesión y sede: una petición y una fila)                                                                                                                              |
| Estado               | **Corregido y verificado** en el código del repositorio. **No desplegado** en OrbStack (la release activa `5c15d69` no lo incluye; desplegar requiere autorización)                                                                                                                                                                                   |

No se encontraron otros defectos. La única observación es de contrato, no un defecto: un registro inexistente devuelve 400
(regla de negocio), como define `docs/API.md` (02 § 6).

## 2. Suites ejecutadas tras la corrección

Todas sobre la rama con la corrección, el MariaDB aislado y Chrome headless, el 2026-12-01.

| Suite                    | Comando                                                        | Antes (línea base)             | Después                                                             | Salida                                                                                                              |
| ------------------------ | -------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Unitarias Angular        | `npx ng test --watch=false`                                    | 305/305 (30 archivos)          | **307/307** (+2 de DEF-01)                                          | [txt](evidencias/reportes/regresion-ng-test.txt)                                                                    |
| Tipos API, dominio y E2E | `npm run api:typecheck`                                        | OK                             | **OK**                                                              | [txt](evidencias/reportes/regresion-api-typecheck.txt)                                                              |
| API sobre MariaDB        | `npm run api:test`                                             | 439/460 (21 fallas de entorno) | **459/460**; la 1 restante, de entorno, repetida y aprobada (abajo) | [txt](evidencias/reportes/regresion-api-test.txt)                                                                   |
| Respaldo/restauración    | `node --test api/verify-backup.test.ts` con `.my.cnf` temporal | —                              | **21/21**                                                           | [txt](evidencias/reportes/regresion-verify-backup.txt)                                                              |
| E2E (todas)              | `npm run e2e`                                                  | 30/30 existentes               | **70/70** (30 existentes + 40 de integración)                       | [txt](evidencias/reportes/regresion-e2e.txt)                                                                        |
| Build producción         | `npm run build`                                                | OK                             | **OK**                                                              | [txt](evidencias/reportes/regresion-build.txt)                                                                      |
| Build servidor / demo    | `npm run build:servidor`, `npm run build:demo`                 | —                              | **OK / OK**                                                         | [servidor](evidencias/reportes/regresion-build-servidor.txt) · [demo](evidencias/reportes/regresion-build-demo.txt) |
| Formato                  | `npx prettier --check .` · `git diff --check`                  | —                              | **OK** · **OK**                                                     | —                                                                                                                   |

**Fallas de entorno de la API (no del código):** las pruebas de `api/verify-backup.test.ts` llaman a los scripts
`backup.sh`/`verify-backup.sh`, que usan los clientes `mariadb` y `mariadb-dump` con su configuración estándar
(`~/.my.cnf`, como en la CI). En este Mac no hay servidor en `/tmp/mysql.sock`; el MariaDB aislado escucha en
`127.0.0.1:33061`. En la línea base fallaron las 21; con `MYSQL_HOST`/`MYSQL_TCP_PORT` pasaron 20 (`mariadb-dump` no
toma el puerto de esas variables); con un `HOME` temporal cuyo `.my.cnf` apunta al servidor aislado pasaron **21/21**.
No se tocó el `~/.my.cnf` real.

**No ejecutado:** `postman collection run` (CLI de Postman no instalada; no se tocó `api/` ni `postman/`) y
`npm run db:mariadb:test-backup` (no se tocó `db/mariadb`).

## 3. Módulos existentes

La E2E existente (`e2e/app.e2e.ts`, 30 pruebas) recorre cada página del menú de los 5 roles a 375/768/1280 px sin errores
ni excepciones, además de altas, pagos, confirmaciones y recuperación de contraseña: **30/30** después de la corrección.
Ninguna funcionalidad previamente operativa quedó afectada.
