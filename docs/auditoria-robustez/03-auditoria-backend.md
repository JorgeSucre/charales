# 03 · Auditoría del backend (área C)

## Cómo se ejecuta una operación

[`api/rpc.ts`](../../api/rpc.ts): `POST /api/rpc` → allowlist (126 operaciones en 22 servicios) → sesión → **cola por
sesión** → `unitOfWork`.

| Paso                        | Código                                                         | Efecto sobre la concurrencia                                                                    |
| --------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Cola por sesión             | `SESSION_LIMITS = { limit: 3, waitMs: 5000 }` (línea 174)      | Una sesión no acapara el pool. Si la cola pasa de 5 s responde 429, antes de cualquier consulta |
| **Candado global por base** | `GET_LOCK('charales_domain:'+DATABASE(), 10)` (líneas 259-262) | **Todas** las operaciones de dominio, lecturas y escrituras, se **serializan**                  |
| Transacción                 | `beginTransaction` … `commit` / `rollback` (265-303)           | Atomicidad de todo lo que cambie la operación (varias tablas)                                   |
| Caché de tablas estables    | Se valida con `version_datos` **dentro** de la transacción     | Cada escritura incrementa la versión; el evento diario también                                  |
| Escritura por diferencias   | `applyChanges` (440-520): sólo las columnas que cambiaron      | Una columna escrita fuera del candado no se pisa si la operación no la tocó                     |
| Reintento                   | errno 1020, 1213 o 1205, hasta 5 intentos (línea 151)          | Se repite **la operación entera** desde cero tras el ROLLBACK, así que es seguro                |
| Integridad de MariaDB       | 1062, 1451, 1452, 4025, 3819 → 409                             | La base es la última barrera                                                                    |

**Consecuencia:** las carreras de tipo «comprobar y luego insertar» **entre operaciones de dominio no son posibles**.
La segunda operación toma el candado cuando la primera ya confirmó y la ve. Las pruebas lo confirman:

- 10 altas simultáneas de la misma sede, del mismo jugador o de la misma inscripción dejan **1 fila** (S02–S04);
- 10 pagos simultáneos de $400 sobre un cargo de $1,000: se aceptan 2 y se rechazan 8 con «El pago excede el
  adeudo», sin sobrepago (S08);
- dos altas simultáneas para el último cupo de una categoría: entra 1 y la otra recibe «La categoría está llena
  (3/3)» (S11);
- cancelar una inscripción y pagar su cargo al mismo tiempo: gana la cancelación y el pago se rechaza, sin estados
  incompatibles (S12).

## Lo que queda fuera del candado

| Escritor                                              | Tablas                                        | Protección                                                                                     | Riesgo                                                                                                     |
| ----------------------------------------------------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Endpoints de autenticación (`auth.ts`, `password.ts`) | `usuarios`, `sesiones`, `tokens_recuperacion` | `FOR UPDATE` en cada transacción. Se leen en cada petición (tablas `FRESH`, nunca de la caché) | Bajo: 10 confirmaciones simultáneas del mismo enlace dan **un** 204 (S15)                                  |
| Limitador de intentos (`login-limit.ts`)              | `limite_acceso`                               | `FOR UPDATE` y `SKIP LOCKED`                                                                   | Ninguno observado: 10 intentos simultáneos dejan el contador en 5 exacto y responden 429 a los demás (S22) |
| Evento diario `ev_cargos_vencidos`                    | `cargos.estado`, `version_datos`              | Incrementa la versión: la caché se recarga                                                     | Bajo. Ver ROB-011 sobre el aislamiento en producción                                                       |
| Envío de correo (`deliverMail`)                       | `correo_saliente`                             | **Después** del COMMIT, con 10 s de tiempo límite                                              | Alarga la respuesta. Ver ROB-012                                                                           |

## Hallazgos del backend

| ID      | Resumen                                                                                                                                        | Tipo                       |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| ROB-003 | `registerPayment` no es idempotente y acepta dos pagos con la **misma referencia** de transferencia (S09)                                      | Confirmado                 |
| ROB-004 | `createCharge` duplica cargos manuales idénticos (S07); `addDiscount` y `createOrder` no tienen protección (estático)                          | Confirmado + estático      |
| ROB-005 | Actualización perdida: `update` reemplaza el registro con el borrador completo, sin control de versión (S10)                                   | Confirmado                 |
| ROB-006 | Altas sin clave lógica: 10 tutores idénticos (S05), 5 avisos idénticos (S06)                                                                   | Confirmado                 |
| ROB-011 | Pruebas con aislamiento por instantánea (13.1, ON) y producción sin él (10.11, OFF)                                                            | Confirmado (configuración) |
| ROB-012 | La cadena de esperas puede superar `ProxyTimeout 30` **después** del COMMIT                                                                    | Riesgo (estático)          |
| ROB-014 | Reintento de cambio de contraseña o de confirmación de enlace tras una respuesta perdida: el segundo intento falla aunque el primero se aplicó | Riesgo (estático)          |

## Comportamiento esperado comprobado

- **Candado ocupado más de 10 s:** 503 «El sistema está ocupado. Intenta de nuevo.» y **nada escrito** (S14; la
  espera medida fue de 10 011 ms).
- **El cliente abandona la petición:** la operación **se completa igual** (S13). Es lo correcto en el servidor, pero
  deja el resultado ambiguo para el usuario (ROB-002).
- **Excepciones:** ninguna deja la transacción abierta. El `catch` hace `rollback` y el `finally` hace
  `RELEASE_LOCK` y `release`.
- **Bloqueos mutuos (deadlocks):** no se observaron. Con un solo candado global, las operaciones de dominio no pueden
  bloquearse entre sí; los endpoints de autenticación bloquean pocas filas, en orden fijo (usuario y luego
  sesión/token), y reintentan ante 1213.
