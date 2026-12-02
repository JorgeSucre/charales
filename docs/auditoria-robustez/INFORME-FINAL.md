# Informe final · Auditoría de robustez, concurrencia e integridad

Charales · 2026-12-01 · fase 1, sólo auditoría. No se corrigió nada: la corrección queda pendiente de autorización.

## Archivos y módulos auditados

| Capa                                  | Archivos                                                                                                                                                                        |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Envío y diálogos                      | `shared/submission.ts`, `shared/confirm-dialog.ts`, `shared/prompt-dialog.ts`, `shared/load-state.ts`                                                                           |
| Cliente y sesión                      | `core/api/charales-api.service.ts`, `rpc-methods.ts`, `rpc-services.ts`, `core/auth/api-auth.service.ts`, `session.store.ts`, `authorization.service.ts`                        |
| Páginas (29 archivos con componentes) | En detalle: tutores, avisos, sedes, jugadores (lista, expediente y formulario), partidos, inscripciones, uniformes, portal y shell. En las demás, búsqueda de puntos de entrada |
| Servicios de dominio (22)             | En detalle: cobranza (pagos, cargos, descuentos), inscripciones, cupo de categoría, jugadores, tutores, avisos, uniformes, roles. En los demás, búsqueda de reglas de duplicado |
| API                                   | `api/rpc.ts`, `auth.ts`, `password.ts`, `login-limit.ts`, `mail.ts` (tiempos límite), `access-link.ts`, `server.ts`                                                             |
| Base de datos                         | `docs/escuela_futbol_mariadb.sql` y migraciones 001–010                                                                                                                         |
| Despliegue                            | `deploy/produccion/apache-charales.conf` (`ProxyTimeout`)                                                                                                                       |

## Cifras de cierre

| Criterio                               | Valor                                                                                           |
| -------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Operaciones analizadas                 | **132**: 126 RPC (22 servicios; 62 de escritura y 64 de lectura) y 6 endpoints de autenticación |
| Escenarios diseñados                   | **38**: 22 de backend, 6 de frontend, 6 de navegador y 4 sólo de análisis                       |
| Escenarios ejecutados                  | **34**, más 20 consultas de integridad × 3 bases = 60 consultas                                 |
| Defectos confirmados                   | **10**: ROB-001 a ROB-008, ROB-013 (unitaria) y ROB-011 (configuración)                         |
| Riesgos sin reproducir                 | **4**: ROB-009, ROB-010, ROB-012 y ROB-014                                                      |
| Comportamientos esperados documentados | 21 escenarios, que no hace falta volver a investigar (07)                                       |

### Por severidad

| Severidad   | Cantidad | Hallazgos                                                                                                                                                                    |
| ----------- | -------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CRÍTICO     |        0 | —                                                                                                                                                                            |
| ALTO        |        4 | ROB-001 (Tutores sobrescribe a otro tutor), ROB-002 (respuesta perdida y reintento duplicado), ROB-003 (pagos duplicados), ROB-004 (cargos, descuentos y pedidos duplicados) |
| MEDIO       |        2 | ROB-005 (actualización perdida), ROB-006 (altas sin regla de duplicado)                                                                                                      |
| BAJO        |        4 | ROB-007, ROB-008, ROB-009, ROB-010                                                                                                                                           |
| INFORMATIVO |        4 | ROB-011, ROB-012, ROB-013, ROB-014                                                                                                                                           |

## Impacto potencial sobre los datos

- **Dinero.** Pagos, cargos, descuentos y pedidos de uniforme se pueden duplicar con un reintento (ROB-002, ROB-003,
  ROB-004). El sobrepago sí está bloqueado (S08), así que el daño se limita a pagos parciales y a cargos o descuentos
  extra.
- **Datos personales.** Un tutor puede quedar con los datos y los hijos de otro (ROB-001). Cambios simultáneos de dos
  personas se pierden sin aviso (ROB-005).
- **Comunicación y calendario.** Avisos a familias, sesiones y partidos repetidos (ROB-006, ROB-002).
- **Lo que no se encontró.** Registros huérfanos, operaciones a medias, saldos o estados incompatibles, sobrecupo, ni
  acceso no autorizado. Las bases demo y oficial de OrbStack dieron 0 en las 20 comprobaciones.

## Recomendaciones prioritarias

1. **ROB-001.** Descartar la respuesta de `refresh()` si el usuario cambió de tutor, y fijar el id del formulario al
   abrirlo. Es un cambio pequeño y local.
2. **ROB-002 (a).** En las escrituras, cambiar el mensaje de 0, 502 y 504 por «No se pudo confirmar si se guardó:
   revisa antes de repetir» y recargar la lista. Junto con ROB-008, que separa el formato del texto de éxito.
3. **ROB-003 y ROB-004.** Clave de idempotencia por envío en `registerPayment`, `createCharge`, `addDiscount` y
   `createOrder`, y advertir de una referencia de pago repetida.
4. **ROB-005.** Control optimista con `updatedAt` en las ediciones.
5. **ROB-006.** Reglas de «posible duplicado» en tutores, avisos, sesiones y partidos.
6. **ROB-011.** Ejecutar la suite de la API también contra MariaDB 10.11, la versión de producción.

## Limitaciones

- Las pruebas que escriben datos usaron MariaDB **13.1.2** con `innodb_snapshot_isolation=ON`; producción usa
  **10.11.18** con `OFF` (ROB-011). Sólo las consultas de integridad, de lectura, se hicieron sobre 10.11.
- Una sola instancia de la API; no se probaron varias instancias sobre la misma base.
- La pérdida de red se simuló en el proxy de la prueba. Chrome sin pantalla; no se usó la extensión de Chrome.
- De las 62 escrituras, 13 se ejercitaron dinámicamente; las 49 restantes se clasificaron leyendo el código
  ([05](05-concurrencia-e-idempotencia.md)).
- UF05 y UF06 corrieron sobre la MockDb de Vitest, que usa los mismos servicios que la API. La ventana de tiempo de
  ROB-001 en producción es la duración de un `TutorService.get`.
- Que las pruebas pasen **no** significa que el sistema no tenga defectos: sólo cubren los escenarios descritos aquí.

## Estado del entorno al terminar

- **Repositorio:** sólo se agregó `docs/auditoria-robustez/`. Los cambios previos sin commit (DEF-01,
  `docs/pruebas-integracion/`, `entregas/`, etc.) quedan como estaban. Sin commits ni cambios de rama.
- **OrbStack:** sin cambios. Sólo hubo lecturas dentro de transacciones `READ ONLY` terminadas en `ROLLBACK`.
- **Bases temporales:** `ef_rob_*` y `ef_robe_*` en el MariaDB temporal del scratchpad, que no es una base
  compartida.

## Siguiente paso

Revisar los hallazgos y autorizar la **fase 2**: corregir los defectos confirmados en el orden recomendado, convertir
cada sonda (S/UF/E) en una prueba de regresión del proyecto y verificar cada solución.
