# 01 · Alcance y metodología

## Estado del repositorio al iniciar (2026-12-01)

| Elemento                                                    | Estado observado                                                                                                                                                    |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rama                                                        | `jorgesucre/feat/entornos-y-favicon`, sincronizada con `origin` (HEAD `5331b15`, PR #34 abierto, sin merge)                                                         |
| Cambios sin commit (ajenos a esta auditoría, no se tocaron) | `src/app/shared/submission.ts` y `shared.spec.ts` (corrección de **DEF-01**), `e2e/integracion.e2e.ts`, `docs/pruebas-integracion/`, `docs/TESTING.md`, `entregas/` |
| Fuente de verdad auditada                                   | El **árbol de trabajo**, es decir, `5331b15` más la corrección de DEF-01 todavía sin commit                                                                         |

No se modificó código, no se hizo ningún commit, no se cambió de rama y no se desplegó nada. El único cambio en el
repositorio es esta carpeta.

## Entornos y bases de datos identificados

| Entorno                                                             | Base                                                        | Uso en esta auditoría                                                                            |
| ------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| OrbStack, versión **oficial** (release `5c15d69`, MariaDB 10.11.18) | `escuela_futbol_oficial`                                    | Sólo las consultas de integridad, dentro de una transacción `READ ONLY` terminada con `ROLLBACK` |
| OrbStack, **demo** (no activa)                                      | `escuela_futbol`                                            | Ídem                                                                                             |
| OrbStack, restos del ensayo anterior                                | `escuela_futbol_oficial_verificacion`                       | No se tocó                                                                                       |
| Mac, MariaDB 13.1.2 temporal del scratchpad (127.0.0.1:33071)       | `ef_rob_*`, `ef_robe_*` (creadas por el arnés `openTestDb`) | **Todas** las pruebas que escriben datos                                                         |

Ninguna prueba que escribe datos se ejecutó contra OrbStack. Las bases `ef_rob_*` y `ef_robe_*` son temporales y se
crearon con los datos ficticios de prueba (`api/demo.ts`). Como todas las suites desde el 2026-11-05, se conservan en
ese MariaDB temporal.

## Método

1. **Análisis estático.**
   - Se leyeron completos `submission.ts`, `confirm-dialog.ts`, `prompt-dialog.ts`, `charales-api.service.ts`,
     `api-auth.service.ts`, `api/rpc.ts` (puente de dominio, candado y transacción), `password.ts`, `auth.ts` y
     `login-limit.ts`.
   - De los servicios se revisaron las operaciones de alta, pago, inscripción y cupo.
   - El esquema se revisó en `docs/escuela_futbol_mariadb.sql` y las migraciones 001–010.
   - En las 29 páginas con componentes se buscaron puntos de entrada (`(click)`, `(ngSubmit)`, `Submission`,
     `resource()`, `effect()` y `subscribe()`).
2. **Pruebas dinámicas en una copia aislada.** Se trabajó en un clon del repositorio con el árbol de trabajo copiado
   encima, dentro del scratchpad, sin tocar el repositorio original. Hay tres sondas, cuyo código está en
   [`evidencias/sondas/`](evidencias/sondas/):
   - **Backend** (`node --test`): 22 escenarios HTTP contra la API real sobre `ef_rob_*`.
   - **Frontend** (Vitest): 6 escenarios sobre `Submission`, la sesión y la página de Tutores.
   - **Navegador** (Chrome headless): 6 escenarios con el build de producción, la API real y `ef_robe_*`. El proxy de
     la prueba tiene dos fallas controladas nuevas: respuesta lenta y respuesta perdida después del COMMIT.
3. **Integridad.** Se escribieron 20 consultas de sólo lectura ([`evidencias/sql/integridad.sql`](evidencias/sql/integridad.sql))
   y se ejecutaron en la base temporal después del estrés y en las dos bases de OrbStack.

Las cargas fueron pequeñas: como máximo 12 peticiones simultáneas y 10 intentos de inicio de sesión, siempre sobre la
base temporal. No hubo pruebas de fuerza bruta ni de saturación.

## Clasificación de los resultados

| Etiqueta              | Significado                                                                               |
| --------------------- | ----------------------------------------------------------------------------------------- |
| **Confirmado**        | Se reprodujo y hay evidencia: respuesta HTTP, fila de MariaDB, captura o salida de prueba |
| **Riesgo (estático)** | Se deduce del código; no se reprodujo                                                     |
| **Hipótesis**         | Requiere condiciones que no se pudieron reproducir                                        |
| **Esperado**          | El sistema se comportó como debe; se documenta para no volver a investigarlo              |

Severidades: CRÍTICO, ALTO, MEDIO, BAJO e INFORMATIVO, con los criterios de la solicitud.

## Limitaciones

- **Versión de MariaDB distinta.** Las pruebas dinámicas corrieron en MariaDB **13.1.2** con
  `innodb_snapshot_isolation=ON`; producción usa **10.11.18** con `OFF`. Ver ROB-011.
- **Una sola instancia de la API.** No se probaron varias instancias compartiendo la base; la caché por
  `version_datos` está diseñada para ese caso.
- **Red simulada.** La pérdida de red se simuló en el proxy de la prueba, no con cortes reales; el efecto sobre la
  aplicación es el mismo: la API confirma y el navegador recibe un 502.
- **Pruebas de navegador sin pantalla.** Corrieron en Chrome headless; la extensión de Chrome no se usó.
- **Revisión por muestreo.** De las 62 operaciones de escritura, 13 se ejercitaron dinámicamente:
  - `VenueService.save` y `CategoryService.save`;
  - `PlayerService.create` y `PlayerService.update`;
  - `EnrollmentService.enroll` y `EnrollmentService.setStatus`;
  - `TutorService.save` y `NoticeService.save`;
  - `BillingService.createCharge` y `BillingService.registerPayment`;
  - `PlayerCategoryService.assign`, `RoleService.setPermission` y `UserService.setActive`.

  Las demás se clasificaron leyendo el código ([05](05-concurrencia-e-idempotencia.md)).
