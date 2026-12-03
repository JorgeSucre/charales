# 07 · Resultados de las pruebas

Todas las cifras salen de ejecuciones reales del 2026-12-01. Los registros completos están en `evidencias/` (las rutas
locales se sustituyeron por `<clon-auditoria>`, `<scratchpad>` y `<repositorio>`).

| Sonda                            | Entorno                                                |                       Escenarios |                          Ejecutados | Registro                                                                                                                                                                                              |
| -------------------------------- | ------------------------------------------------------ | -------------------------------: | ----------------------------------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend (HTTP, `node --test`)    | API real + `ef_rob_*` (MariaDB 13.1.2 temporal)        |                               22 |                                  22 | [`backend/sonda-backend.log`](evidencias/backend/sonda-backend.log) · [EVID](evidencias/backend/evidencias-backend.txt)                                                                               |
| Frontend (Vitest)                | MockDb aislada de Vitest                               |                                6 |                                   6 | [`frontend/sonda-frontend.log`](evidencias/frontend/sonda-frontend.log) · [EVID](evidencias/frontend/evidencias-frontend.txt)                                                                         |
| Navegador (Chrome headless)      | Build de producción + API real + `ef_robe_*`           |                                6 | 6 (dos corridas, mismos resultados) | [`navegador/sonda-navegador.log`](evidencias/navegador/sonda-navegador.log) · [EVID](evidencias/navegador/evidencias-navegador.txt) · [JSON](evidencias/navegador/reportes/navegador-resultados.json) |
| Integridad (SQL de sólo lectura) | `ef_rob_*`, `escuela_futbol`, `escuela_futbol_oficial` |           20 consultas × 3 bases |                                  60 | [`sql/`](evidencias/sql/)                                                                                                                                                                             |
| **Total**                        |                                                        | **34 escenarios + 20 consultas** |                         **34 + 60** |                                                                                                                                                                                                       |

Además se **diseñaron sin ejecutar** 4 escenarios, que se documentan como riesgo o hipótesis:

- P1: lo que el usuario escribió se sobrescribe cuando la carga llega tarde (ROB-010);
- P2: la cadena de esperas supera el `ProxyTimeout` después del COMMIT (ROB-012);
- P3: «Salir» sin red (ROB-009);
- P4: una escritura concurrente fuera del candado con `innodb_snapshot_isolation=OFF` (ROB-011).

En total se diseñaron **38 escenarios** y se ejecutaron **34**.

## Backend (S01–S22)

| ID  | Escenario                                                                                        | Observado                                                                              | Valoración                  |
| --- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | --------------------------- |
| S01 | 5 envíos seguidos de la misma sede                                                               | 1 × 200, 4 × 400 «Ya existe una sede con ese nombre.»; 1 fila                          | Esperado                    |
| S02 | 10 altas simultáneas de la misma sede                                                            | 1 × 200, 9 × 400; 1 fila                                                               | Esperado                    |
| S03 | 10 altas simultáneas del mismo jugador                                                           | 1 × 200, 9 × 400 «Posible duplicado…»; 1 fila                                          | Esperado                    |
| S04 | 10 inscripciones simultáneas (jugador y temporada)                                               | 1 × 200, 9 × 400; 1 inscripción, 1 cargo INS                                           | Esperado                    |
| S05 | 10 altas simultáneas del mismo tutor                                                             | **10 × 200; 10 filas**                                                                 | **ROB-006**                 |
| S06 | 5 altas simultáneas del mismo aviso                                                              | **5 × 200; 5 filas**                                                                   | **ROB-006**                 |
| S07 | Reintento de un cargo manual idéntico                                                            | **200, 200; 2 cargos**                                                                 | **ROB-004**                 |
| S08 | 10 pagos simultáneos de $400 sobre un cargo de $1,000                                            | 2 × 200, 8 × 400 «El pago excede el adeudo.»; aplicado $800, cargo PARCIAL             | Esperado                    |
| S09 | Reintento del mismo pago por transferencia (misma referencia)                                    | **200, 200; 2 pagos con la misma referencia**                                          | **ROB-003**                 |
| S10 | Dos usuarios editan el mismo jugador desde la misma lectura (uno el teléfono, otro la dirección) | 200, 200; final: teléfono **original**, dirección nueva                                | **ROB-005**                 |
| S11 | Dos altas simultáneas para el último cupo                                                        | 1 × 200, 1 × 400 «La categoría está llena (3/3)…»; 3 vigentes con cupo 3               | Esperado                    |
| S12 | Cancelar una inscripción y pagar su cargo a la vez                                               | 1 × 200 (cancelación), 1 × 400 (pago); inscripción CANCELADA, cargo CANCELADO, 0 pagos | Esperado                    |
| S13 | El cliente abandona la petición (candado ocupado y luego liberado)                               | Cliente: `AbortError`; **la sede se guardó**; reintento: 400 «Ya existe…»              | ROB-002 (servidor correcto) |
| S14 | Candado ocupado más de 10 s                                                                      | 503 «El sistema está ocupado…» tras 10 011 ms; 0 filas                                 | Esperado                    |
| S15 | 10 confirmaciones simultáneas del mismo enlace                                                   | 1 × 204, 9 × 400; 1 enlace usado                                                       | Esperado                    |
| S16 | Revocar `sedes.crear` con altas del afectado en curso                                            | Antes 200; en curso 200 (tomaron el candado antes); después **403**                    | Esperado                    |
| S17 | Desactivar una cuenta con peticiones suyas en curso                                              | En curso 200; después **401**                                                          | Esperado                    |
| S18 | Cerrar sesión con 4 escrituras en vuelo                                                          | 3 × 200, 1 × 401; logout 204; la siguiente 401                                         | Esperado                    |
| S19 | 5 peticiones con la sesión inactiva más de 30 min                                                | 5 × 401; 0 filas                                                                       | Esperado                    |
| S20 | 12 lecturas simultáneas de una sesión                                                            | 12 × 200                                                                               | Esperado                    |
| S21 | 5 consultas rápidas de registros distintos                                                       | Completadas en otro orden: 2, 1, 3, 4, 5                                               | Base de E06                 |
| S22 | 10 intentos simultáneos con contraseña errónea                                                   | 5 × 401, 5 × 429; contador exacto en 5                                                 | Esperado                    |

## Frontend (UF01–UF06)

| ID   | Escenario                                                              | Observado                                                                                  | Valoración                     |
| ---- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------ |
| UF01 | 3 × `run` en el mismo tick                                             | 1 ejecución; resultados `[true, false, false]`; `busy` liberado                            | Esperado (DEF-01)              |
| UF02 | La acción se completa pero el texto de éxito lanza una excepción       | `run` devuelve `false` y muestra el error de JavaScript al usuario                         | **ROB-008**                    |
| UF03 | Una petición que nunca responde                                        | `busy` sigue en `true` y el segundo intento se ignora                                      | ROB-013 (acotado por el proxy) |
| UF04 | «Salir» con `checkSession()` en curso                                  | Tras salir: sin sesión; tras la respuesta tardía: **sesión abierta**                       | **ROB-007**                    |
| UF05 | Tutores: recarga tardía tras vincular, con el usuario ya en otro tutor | Abierto: Jorge Ruiz; el formulario apunta a **Marta Díaz**                                 | **ROB-001**                    |
| UF06 | …y el usuario guarda                                                   | Marta Díaz (id 3) **pasa a llamarse Jorge Ruiz y a tener sus hijos**; «Tutor actualizado.» | **ROB-001**                    |

## Navegador (E01–E06)

| ID  | Escenario                                                                  | Observado                                                                           | Valoración              |
| --- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------- |
| E01 | Sedes: Enter (`requestSubmit`) y clic en el mismo instante                 | 1 petición, 1 fila, «Sede guardada.»                                                | Esperado                |
| E02 | Avisos: triple clic                                                        | 1 petición, 1 fila                                                                  | Esperado                |
| E03 | Avisos: la API guarda (200), el navegador recibe 502; el usuario reintenta | Mensaje «…inténtalo de nuevo.», formulario abierto y botón habilitado; **2 avisos** | **ROB-002**             |
| E04 | Sedes: respuesta de 3 s y cambio de módulo                                 | Botón deshabilitado mientras espera; 1 fila; 0 errores en la consola                | Esperado                |
| E05 | «Salir» con un aviso guardándose (2.5 s)                                   | Aviso guardado; `/login`; `/auth/session` → 401; 0 errores                          | Esperado                |
| E06 | Expediente A (lento, 2 s) y enseguida el B                                 | Muestra **B** (Lucía Hernández López)                                               | Esperado (`resource()`) |

## Integridad

Ver [04](04-integridad-mariadb.md): 0 inconsistencias en los 12 invariantes de las 3 bases. Los únicos duplicados
lógicos son los que crearon a propósito S05, S06, S07 y S09 en la base temporal.

## Suites existentes

No se volvieron a ejecutar en esta fase. Las últimas ejecuciones, del mismo día y sobre el commit `5331b15` sin la
corrección de DEF-01, fueron: unitarias de Angular 305/305, API 460/460, E2E 30/30 y CI del PR #34 en verde. Con
DEF-01, `docs/pruebas-integracion` informa 307/307 en Angular.
