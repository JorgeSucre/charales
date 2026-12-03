# 04 · Integridad de MariaDB (área D)

No se agregaron restricciones ni se cambió el esquema. Todo lo de esta sección es lectura del DDL y consultas de sólo
lectura ([`evidencias/sql/integridad.sql`](evidencias/sql/integridad.sql), dentro de una transacción `READ ONLY` que
termina en `ROLLBACK`).

## Restricciones que ya protegen contra duplicados y estados inválidos

| Regla de negocio                                                                                                       | Restricción                                                                            |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Una inscripción por jugador y temporada                                                                                | `uq_inscripcion_jugador_temporada`                                                     |
| Una categoría vigente por jugador                                                                                      | `uq_jugador_categoria_vigente`, con una columna generada que vale NULL en las cerradas |
| Una mensualidad por jugador, concepto y periodo                                                                        | `uq_cargo_periodo_concepto`                                                            |
| Una asistencia por sesión y jugador                                                                                    | `uq_asistencia_sesion_jugador`                                                         |
| Un contacto principal por jugador                                                                                      | `uq_tutor_jugador_un_principal`                                                        |
| Una temporada actual                                                                                                   | `uq_temporada_actual`                                                                  |
| Folio de pago único                                                                                                    | `pagos.folio UNIQUE`                                                                   |
| Nombres únicos de sede, temporada, concepto, producto y rival; correo único de usuario; identificador único de jugador | `UNIQUE` en cada tabla                                                                 |
| Un pedido de uniforme por cargo, del mismo jugador                                                                     | `uq_pedido_uniforme_cargo` y FK compuesta                                              |
| Aplicación de un pago sobre un cargo del mismo jugador                                                                 | FK compuestas sobre `uq_pago_id_jugador` y `uq_cargo_id_jugador`                       |
| Montos positivos, fechas coherentes, estado de cancelación con motivo, entrega con fecha                               | 39 restricciones `CHECK`                                                               |

## Tablas sin clave lógica, donde un reintento puede duplicar

| Tabla                                                                                                                                  | Por qué no hay clave natural                                                                                                                            | Comprobado                                               |
| -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `pagos`                                                                                                                                | El folio lo genera el servicio en cada intento (`nextFolio`); `referencia` no es única, y por diseño no lo es para los pagos históricos (migración 004) | S09: 2 pagos con la misma referencia                     |
| `cargos` sin `periodo` (manuales, uniforme, inscripción)                                                                               | `UNIQUE (jugador, concepto, periodo)` ignora los NULL                                                                                                   | S07: 2 cargos idénticos                                  |
| `tutores`                                                                                                                              | Sin clave; dos tutores pueden llamarse igual                                                                                                            | S05: 10 idénticos                                        |
| `avisos`                                                                                                                               | Sin clave                                                                                                                                               | S06: 5 idénticos; E03: 2 tras un reintento               |
| `descuentos`, `pedidos_uniforme` (+ su cargo), `sesiones_entrenamiento` manuales, `partidos`, `horarios_entrenamiento`, `competencias` | Sin clave lógica                                                                                                                                        | Estático (DEF-01 ya lo vio en sesiones de entrenamiento) |

La solución no es necesariamente una restricción `UNIQUE`. Dos tutores pueden llamarse igual y un jugador puede tener
dos cargos de uniforme el mismo día. Lo que falta es **idempotencia de la petición**; ver
[05](05-concurrencia-e-idempotencia.md).

## Resultados de las consultas de integridad

20 comprobaciones: 12 de invariantes (I01–I12), 7 de duplicados lógicos (D01–D07) y 1 de presencia (V01, `version_datos`).

| Base                                                              | Invariantes I01–I12 | Duplicados D01–D07                                                                                           | Archivo                                                                                     |
| ----------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `ef_rob_*` (temporal, **después** de los 22 escenarios de estrés) | **0 en todas**      | D01 = 9 tutores, D02 = 4 avisos, D03 = 1 cargo, D04 = 1 pago: exactamente lo que crearon S05, S06, S07 y S09 | [`resultado-base-temporal-ef_rob.txt`](evidencias/sql/resultado-base-temporal-ef_rob.txt)   |
| `escuela_futbol` (demo, OrbStack)                                 | 0 en todas          | 0 en todos                                                                                                   | [`resultado-orbstack-solo-lectura.txt`](evidencias/sql/resultado-orbstack-solo-lectura.txt) |
| `escuela_futbol_oficial` (OrbStack)                               | 0 en todas          | 0 en todos                                                                                                   | ídem                                                                                        |

Invariantes comprobados, todos en 0:

- sobrepago;
- cargo PAGADO con saldo;
- cargo PENDIENTE con pagos;
- cargo PARCIAL sin pagos;
- cargo CANCELADO con pagos;
- pago cuyo importe no coincide con sus aplicaciones;
- inscripción cancelada con su cargo vivo;
- pedido vivo con el cargo cancelado;
- dos categorías vigentes para un jugador;
- categoría por encima de su cupo;
- sesión abierta de una cuenta inactiva;
- enlace de acceso vivo de una cuenta inactiva.

**Conclusión:** bajo concurrencia **no se encontraron** contadores desincronizados, saldos incorrectos, registros
huérfanos ni operaciones a medias. Las FK impiden los huérfanos, y la transacción con el candado global garantiza la
atomicidad entre tablas. Los defectos de datos encontrados son **duplicados lógicos** (ROB-003, ROB-004, ROB-006) y
**actualizaciones perdidas** (ROB-005, ROB-001): son de la capa de aplicación, no del motor.

## Aislamiento y `GET_LOCK`

- **Uso correcto del candado.** `GET_LOCK` se toma **antes** de `BEGIN`, de modo que la instantánea de la transacción
  ya incluye todo lo que confirmó la operación anterior, y se libera en `finally`. Si la conexión se corta, MariaDB
  libera el candado al cerrar la sesión.
- **Lo que no protege.** El candado no protege las escrituras de los endpoints de autenticación ni las del evento
  diario. Lo compensan tres cosas:
  1. esas tablas se leen frescas en cada petición;
  2. `applyChanges` sólo escribe las columnas que cambiaron;
  3. el evento incrementa `version_datos`.
- **Aislamiento distinto en producción.** Las pruebas corren en MariaDB 13.1.2 con REPEATABLE-READ e
  `innodb_snapshot_isolation=ON`: una escritura sobre una fila cambiada después de la instantánea falla con 1020 y se
  reintenta. Producción (OrbStack) usa MariaDB **10.11.18** con REPEATABLE-READ y `innodb_snapshot_isolation=**OFF**`:
  esa escritura **se aplica en silencio** sobre la versión más reciente. Ver ROB-011.
