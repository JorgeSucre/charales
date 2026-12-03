# 10 · Cierre integral

2026-12-02. Fase de verificación de ROB-001 a ROB-006 y resolución de ROB-007 a ROB-014.

## 1. Resumen ejecutivo

- **14 hallazgos revisados.** 11 tienen corrección (ROB-001 a ROB-010 y ROB-013); ROB-014 la tiene parcial; ROB-011 y ROB-012 quedan como riesgos documentados.
- **La revisión encontró defectos en las correcciones de la fase 2**, ya corregidos: ROB-002 (el 502 estaba clasificado al revés para Apache), ROB-001 (faltaba el cambio de tutor mientras se guarda), ROB-005 (el reintento propio se tomaba por «otra persona») y ROB-006 (un duplicado histórico no se podía editar).
- **Dos pruebas protegidas fallaban al cerrar la fase** (resuelto después con autorización, ver § 13)**:** INT-038 espera el texto incorrecto para el 502, e INT-039 depende de ella. La propuesta de una línea está en [`INT-038-propuesta.patch`](evidencias/cierre/INT-038-propuesta.patch), **sin aplicar**. En una copia con ese cambio, la suite pasa 40/40.
- Sin dependencias, migraciones, columnas, índices ni mecanismos genéricos.

## 2. Estado inicial

Rama `jorgesucre/feat/entornos-y-favicon`, commit `5331b15`, sincronizada con `origin`. 231 archivos modificados o sin seguimiento (DEF-01, `docs/pruebas-integracion/`, `entregas/`, fase 2 y auditoría), copiados y con huella SHA-256 antes de empezar.

## 3. Los 14 hallazgos

| ID      | Clasificación                                                    | Resolución                                                                                                                                                                                                      |
| ------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ROB-001 | Confirmado; corrección **incompleta**                            | La respuesta tardía ya se descartaba. Faltaba: abrir B **mientras se guarda** A cerraba B y borraba lo escrito. Ahora B permanece                                                                               |
| ROB-002 | Confirmado; corrección **equivocada** para Apache                | 0, 502 y 504: «puede que sí se haya guardado». 503 sin JSON: «No se pudo conectar» (no se entregó). 503 con JSON: el mensaje de la API (la rechazó)                                                             |
| ROB-003 | Corregido y verificado                                           | Sin cambios. Ver límites en § 9                                                                                                                                                                                 |
| ROB-004 | Corregido y verificado                                           | Sin cambios. `createOrder` sin regla: no hay identidad fiable                                                                                                                                                   |
| ROB-005 | Confirmado; **falso conflicto** en el reintento                  | Un campo que ya contiene lo que se guarda no es conflicto. Las llamadas sin `original` siguen con «gana el último»                                                                                              |
| ROB-006 | Confirmado; regla **demasiado amplia** y alcance incompleto      | Tutores: sólo en el alta. Se añaden sesiones, partidos, horarios y competencias                                                                                                                                 |
| ROB-007 | Confirmado                                                       | Se descarta una comprobación de sesión pedida antes de un acceso o una salida (en ambos sentidos)                                                                                                               |
| ROB-008 | Confirmado con una respuesta artificial                          | El texto de éxito ya no convierte en error una operación hecha                                                                                                                                                  |
| ROB-009 | **Confirmado** en navegador (era riesgo): la sesión sigue en 200 | Se avisa en la pantalla de acceso. No se puede cerrar sin red: la cookie es HttpOnly                                                                                                                            |
| ROB-010 | **Confirmado** en navegador (era riesgo)                         | Jugador: formulario `inert` hasta cargar. Portal: la recarga no pisa lo escrito                                                                                                                                 |
| ROB-011 | Diferencia de entorno, sin defecto                               | API 478/478 en 10.11.18 (OFF) y en 13.1.2 (ON). La CI usa 11.8; no se cambió                                                                                                                                    |
| ROB-012 | Riesgo condicionado, no corregido                                | Candado ocupado 9 s + correo de 9.8 s: **18.9 s**, por debajo de los 30. Superarlos exige reintentos por bloqueo encadenados o esperar un bloqueo de fila (hasta 50 s). Si ocurre, aplica el mensaje de ROB-002 |
| ROB-013 | Confirmado                                                       | Límite de 90 s en el cliente, mayor que Apache (30) y nginx (60). Sin proxy, como en el servidor del curso, no había ninguno                                                                                    |
| ROB-014 | Limitación aceptable; corrección parcial                         | Si se pierde la respuesta, el mensaje es el de resultado incierto. El 400 de un enlace ya usado no cambia                                                                                                       |

La recomendación original de ROB-010 («copiar sólo si `!dirty`») **no se siguió** en jugador: si la carga llega tarde, deja vacíos los demás campos, y al cambiar de jugador puede mezclar datos.

## 4. Correcciones y archivos de esta fase

| Archivo de producción                                           | Cambio                    |  Líneas |
| --------------------------------------------------------------- | ------------------------- | ------: |
| `core/api/charales-api.service.ts`                              | ROB-002, 013, 014         | +23 −12 |
| `core/auth/api-auth.service.ts`                                 | ROB-007, 009              |  +15 −1 |
| `features/auth/login.page.ts`                                   | ROB-009 (aviso)           |      +7 |
| `shared/submission.ts`                                          | ROB-008; conserva DEF-01  |   +8 −1 |
| `core/services/player.service.ts`                               | ROB-005                   |   +6 −2 |
| `features/players/players.pages.ts`                             | ROB-010                   |   +8 −1 |
| `features/parent-portal/portal.pages.ts`                        | ROB-010                   |   +3 −1 |
| `features/tutors/tutors.page.ts`                                | ROB-001                   |   +4 −1 |
| `features/tutors/tutor.service.ts`                              | ROB-006 (sólo en el alta) |   +2 −2 |
| `features/trainings/training.service.ts`, `schedule.service.ts` | ROB-006                   | +16, +9 |
| `features/matches/match.service.ts`                             | ROB-006                   |     +12 |
| `core/services/competition.service.ts`                          | ROB-006                   |  +15 −1 |

Pruebas: `api/robustez.test.ts` (+7), `charales-api.service.spec.ts`, `shared.spec.ts` (+1; contenía cambios previos, que se conservan), `tutors.page.spec.ts` (+1), `players.pages.spec.ts` (+2), y nuevos `api-auth.service.spec.ts` (4) y `portal.pages.spec.ts` (1).

La prueba de ROB-002 que escribí en la fase 2 afirmaba lo contrario para el 502. Se reescribió porque **era incorrecta**: lo demuestra § 6.

## 5. Pruebas ejecutadas

Sobre el código final, MariaDB **10.11.18** aislada:

| Suite                                                                                     | Resultado                             |
| ----------------------------------------------------------------------------------------- | ------------------------------------- |
| Angular                                                                                   | 325/325                               |
| API                                                                                       | 478/478 (también en 13.1.2)           |
| Esquema y respaldo                                                                        | 42/42; respaldo idéntico              |
| E2E (`npm run e2e`)                                                                       | **68/70**: fallan INT-038 e INT-039   |
| `integracion.e2e.ts`, 3 repeticiones                                                      | 38/40 cada una, las mismas dos        |
| Copia con la propuesta de INT-038                                                         | 40/40                                 |
| 22 sondas de concurrencia de la auditoría                                                 | 22/22, más la de apertura de sesiones |
| Sondas de navegador F1–F4                                                                 | 4/4                                   |
| Builds `production`, `servidor`, `demo`; tipos; Prettier; archivos sensibles; `npm audit` | OK; 0 vulnerabilidades                |

**No ejecutado:** nginx real, varias instancias de la API, MariaDB 11.8 (la de la CI), otros navegadores que Chrome 158, y la extensión de Chrome (se usó Chrome sin pantalla). F1–F4 se ejecutaron antes del último ajuste, que sólo tocó el perfil del portal; ninguna lo usa.

## 6. Evidencia antes/después

**Qué recibe el navegador de un Apache 2.4.62 real** ([salida](evidencias/cierre/apache-fallos.txt)):

| Fallo de la API       | Código   | ¿Recibió el POST? |
| --------------------- | -------- | ----------------- |
| No escucha            | 503 HTML | No                |
| Corta tras recibirlo  | **502**  | **Sí**            |
| Supera `ProxyTimeout` | **502**  | **Sí**            |
| Candado ocupado       | 503 JSON | Sí, y lo rechaza  |

Un 502 no prueba nada sobre la operación. En nginx puede significar además que no se entregó (no medido); el mensaje incierto es correcto en ambos casos.

**Pruebas escritas antes de corregir:** fallaron 6 de la API y 10 de Angular ([API](evidencias/cierre/registros/antes-api.log), [Angular](evidencias/cierre/registros/antes-ng.log)), más la del portal. Dos de las 6 de la API tenían además un error propio (faltaba el motivo de cancelación; un partido siempre exige rival), corregido después.

| Navegador                     | Antes                                | Después                                                          |
| ----------------------------- | ------------------------------------ | ---------------------------------------------------------------- |
| F1 · 502 tras guardar         | «…inténtalo de nuevo»                | «puede que sí se haya guardado»                                  |
| F2 · corte sin respuesta      | 7 POST, 1 aviso (regla de la fase 2) | 7 POST, 1 aviso                                                  |
| F3 · escribir antes de cargar | Se podía y se perdía                 | No se puede; editable al cargar                                  |
| F4 · «Salir» sin API          | Sin aviso; la sesión sigue abierta   | Avisa; la sesión sigue abierta hasta entrar y salir con conexión |

## 7. Concurrencia e integridad

**Origen del segundo POST** ([salida](evidencias/cierre/chrome-post.txt)). Servidor mínimo, sin Angular, proxy ni CDP, con el registro de red de Chrome:

| Caso                                                            | POST recibidos con un `fetch` |
| --------------------------------------------------------------- | ----------------------------: |
| Conexión **reutilizada** que se cierra sin un byte de respuesta |       **7** (3 de 3 corridas) |
| Conexión nueva cortada                                          |                             1 |
| Respuesta 502, 503 o 504                                        |                             1 |

Lo emite **la pila de red de Chrome** (`HTTP_TRANSACTION_RESTART_AFTER_ERROR`, `ERR_CONNECTION_CLOSED`), uno por cada conexión reutilizada. No se generaliza a otros navegadores ni versiones. La caída de la API detrás de Apache da 502 y **no** lo provoca; sí un corte entre el navegador y quien lo atiende.

| Origen de la repetición                   | Qué la frena                           |
| ----------------------------------------- | -------------------------------------- |
| Doble clic                                | `Submission.busy()`                    |
| Reintento manual tras perder la respuesta | Mensaje incierto + reglas del servidor |
| Reintento automático del navegador        | Sólo las reglas del servidor           |
| Dos personas a la vez                     | `GET_LOCK` + reglas del servidor       |

**Identidad lógica de las altas sin `UNIQUE`:** pago, cargo con referencia, descuento, tutor del mismo niño, aviso del mismo día, sesión (categoría, sede, entrenador, fecha y horas), partido (competencia-categoría, rival, fecha y hora), horario activo, y competencia (nombre, temporada, tipo y fechas). **Sin identidad fiable:** pedido de uniforme y cargo sin referencia.

**Integridad tras la batería:** 12 invariantes × 2 bases = 24, todos en 0. Los «duplicados» D01–D04 y D06 de la base de `robustez.test.ts` son los casos **legítimos** que esa prueba crea a propósito; en la de las sondas dan 0.

## 8. Incidencias

- **INT-007 es una carrera de la prueba.** Lee el expediente al cambiar la URL, sin esperar la carga. Con esa respuesta 700 ms más lenta falla siempre, **también con el código de `HEAD`**. Pasó en las 5 corridas de esta fase. No se modificó. Corrección a `09`: sólo se había visto fallar **una vez, con los cambios de la fase 2**; nunca con el código original hasta esta demostración.
- **Red.** El Mac perdió la ruta a la VM (sale por `utun13`, posiblemente una VPN). Se usó un puente por `orb`. Mientras siga así, la aplicación oficial puede no abrir desde el navegador del Mac.
- **Experimentos descartados.** La primera corrida de Chrome no reutilizó conexiones y las primeras de Apache no arrancaron; no se usan.

## 9. Riesgos residuales

- **Pedido de uniforme y cargo sin referencia:** un reenvío o reintento los duplica.
- **Pago (ROB-003):** también bloquea capturar **una transferencia en dos pagos** del mismo jugador, o una referencia genérica repetida cada mes (p. ej. los últimos 4 dígitos de la tarjeta). Salida: un solo pago con todos los cargos, o la referencia completa. Es una decisión de negocio.
- **Cargo (ROB-004):** un cargo ya pagado con el mismo concepto y la misma referencia bloquea otro, aun de otra temporada; hay que distinguir la referencia. Un descuento idéntico legítimo necesita otro motivo.
- **Aviso:** el mismo texto mañana y tarde del mismo día se rechaza; un reintento que cruce la medianoche (hora de la escuela) no se detecta.
- **ROB-005** sólo cubre jugadores; en las demás ediciones gana el último.
- **ROB-009, 011, 012 y 014:** ver § 3.

## 10. Compatibilidad con MariaDB 10.11

Probado en 10.11.18 (el binario de producción) con REPEATABLE-READ e `innodb_snapshot_isolation=OFF`, en una instancia con carpeta, puerto y usuario propios, sólo en el loopback de la VM. Se eliminó al terminar. No hay cambios de esquema.

## 11. Estado final de Git

Misma rama y mismo commit base `5331b15`, todo sin commit. Los archivos previos ajenos a la fase coinciden con la copia inicial; de `docs/auditoria-robustez/` sólo cambia `09-correcciones.md`, con una nota añadida al final.

## 12. Lo que deliberadamente no se hizo

- Commits, push, PR, merge o despliegue.
- Escribir en bases oficiales o demo, o reiniciar sus servicios. Los dos respaldos nuevos de OrbStack (06:43) los hicieron sus temporizadores, no esta fase.
- Modificar `e2e/integracion.e2e.ts` (INT-007, INT-038).
- Idempotencia genérica, migraciones, cambios en la CI o en la entrega de correo.

**Cobertura:** no es total. Parte de las 62 operaciones de escritura sigue revisada sólo por lectura.

## 13. Entrega (2026-12-02, después del cierre)

Las secciones anteriores describen el estado **antes** de aplicar el parche de INT-038. Con autorización expresa se aplicó [`INT-038-propuesta.patch`](evidencias/cierre/INT-038-propuesta.patch): una línea del texto esperado, sin código de producción. El proxy de esa prueba responde 502; el caso «API caída» de Apache (503 sin JSON) lo cubre `charales-api.service.spec.ts`.

Sobre el código de la entrega, MariaDB 10.11.18 aislada:

| Suite                                                   | Resultado                                                                        |
| ------------------------------------------------------- | -------------------------------------------------------------------------------- |
| INT-038 sola                                            | Pasa                                                                             |
| INT-039 sola                                            | **No ejecutable por diseño** («depende de INT-010»); con INT-010 e INT-038, pasa |
| Integración, serie A (3)                                | **38/40**, 40/40, 40/40                                                          |
| Integración, serie B (3)                                | 40/40, 40/40, 40/40                                                              |
| E2E completa                                            | 70/70                                                                            |
| Angular · API · concurrencia · navegador F1–F4          | 325/325 · 478/478 · 23/23 · 4/4                                                  |
| Esquema y respaldo, builds, tipos, formato, `npm audit` | OK                                                                               |

**El 38/40 fue INT-012** (e INT-013, que depende de ella): elige la temporada sin esperar a que carguen las temporadas. Con `SeasonService.list` 700 ms más lento falla siempre, **también con el código de `HEAD`**, y esa página no cambia en esta entrega. Es una carrera de la prueba, como INT-007. Ninguna de las dos se modificó, así que **pueden volver a fallar de forma intermitente**, también en la CI.

Se mantienen: ROB-014 parcial, ROB-011 y ROB-012 como riesgos, y las limitaciones de § 5 y § 9. **No hay protección universal contra duplicados.**

`docs/pruebas-integracion/INFORME-FINAL.md` no se publica: contiene el nombre completo de una persona y el repositorio es público.
