# 05 · Validación de persistencia en MariaDB

Cada creación y actualización se verificó **directamente en MariaDB** con `SELECT` de sólo lectura, ejecutados por la propia suite sobre la base temporal después de la acción en la interfaz (la función `sql()` rechaza cualquier consulta que no empiece con `SELECT`). A continuación, la consulta exacta y las filas que devolvió MariaDB en la ejecución de referencia.

Base: `ef_int_70182_93f5f340` · 2026-12-02T02:11:53.758Z UTC.

## INT-001

**Autenticación — Inicio de sesión por el formulario** · APROBADA

```sql
SELECT s.id, u.email, s.cerrada_en, s.expira_en > NOW() AS vigente FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id WHERE u.email = ? ORDER BY s.id DESC LIMIT 1   -- parámetros: ["admin@example.com"]
```

| id  | email             | cerrada_en | vigente |
| --- | ----------------- | ---------- | ------- |
| 1   | admin@example.com | NULL       | 1       |

## INT-002

**Jugadores — Lista de jugadores** · APROBADA

```sql
SELECT id, nombre, apellido_paterno, estatus FROM jugadores ORDER BY id
```

| id  | nombre   | apellido_paterno | estatus       |
| --- | -------- | ---------------- | ------------- |
| 1   | Diego    | Hernández        | ACTIVO        |
| 2   | Lucía    | Hernández        | ACTIVO        |
| 3   | Mateo    | Ruiz             | ACTIVO        |
| 4   | Valeria  | Soto             | BAJA_TEMPORAL |
| 5   | Emiliano | Díaz             | ACTIVO        |
| 6   | Sofía    | Ruiz             | ACTIVO        |

## INT-003

**Categorías — Lista de categorías** · APROBADA

```sql
SELECT id, nombre, edad_minima, edad_maxima, cupo_maximo, activo FROM categorias ORDER BY id
```

| id  | nombre | edad_minima | edad_maxima | cupo_maximo | activo |
| --- | ------ | ----------- | ----------- | ----------- | ------ |
| 1   | Sub-10 | 8           | 10          | 20          | 1      |
| 2   | Sub-12 | 10          | 12          | 2           | 1      |
| 3   | Sub-8  | 6           | 8           | NULL        | 1      |

## INT-004

**Pagos — Pagos y recibos** · APROBADA

```sql
SELECT id, folio, importe, estado FROM pagos ORDER BY id
```

| id  | folio  | importe | estado   |
| --- | ------ | ------- | -------- |
| 1   | R-0001 | 600.00  | APLICADO |
| 2   | R-0002 | 500.00  | APLICADO |
| 3   | R-0003 | 300.00  | APLICADO |

## INT-005

**Portal del tutor — Hijos del tutor** · APROBADA

```sql
SELECT j.id, j.nombre, j.apellido_paterno FROM tutor_jugador tj JOIN tutores t ON t.id = tj.tutor_id JOIN usuarios u ON u.id = t.usuario_id JOIN jugadores j ON j.id = tj.jugador_id WHERE u.email = ? ORDER BY j.id   -- parámetros: ["tutor@example.com"]
```

| id  | nombre | apellido_paterno |
| --- | ------ | ---------------- |
| 1   | Diego  | Hernández        |
| 2   | Lucía  | Hernández        |

```sql
SELECT j.id, j.nombre, j.apellido_paterno FROM jugadores j WHERE j.id NOT IN ( SELECT tj.jugador_id FROM tutor_jugador tj JOIN tutores t ON t.id = tj.tutor_id JOIN usuarios u ON u.id = t.usuario_id WHERE u.email = ?)   -- parámetros: ["tutor@example.com"]
```

| id  | nombre   | apellido_paterno |
| --- | -------- | ---------------- |
| 5   | Emiliano | Díaz             |
| 3   | Mateo    | Ruiz             |
| 6   | Sofía    | Ruiz             |
| 4   | Valeria  | Soto             |

## INT-006

**Reportes — Indicador «Jugadores activos» del tablero** · APROBADA

```sql
SELECT COUNT(*) AS n FROM jugadores WHERE estatus = 'ACTIVO'
```

| n   |
| --- |
| 5   |

## INT-007

**Jugadores — Alta de jugador** · APROBADA

```sql
SELECT COUNT(*) AS n FROM jugadores
```

| n   |
| --- |
| 6   |

```sql
SELECT id, identificador, nombre, apellido_paterno, apellido_materno, fecha_nacimiento, sexo, email, direccion, estatus FROM jugadores WHERE id = ?   -- parámetros: [7]
```

| id  | identificador | nombre | apellido_paterno | apellido_materno | fecha_nacimiento | sexo | email                        | direccion                         | estatus |
| --- | ------------- | ------ | ---------------- | ---------------- | ---------------- | ---- | ---------------------------- | --------------------------------- | ------- |
| 7   | J-0007        | Qaint  | Registro         | Integracion      | 2016-05-05       | M    | qa_int_2026_007@example.test | QA_INT_2026_007 Calle de prueba 1 | ACTIVO  |

```sql
SELECT COUNT(*) AS n FROM jugadores
```

| n   |
| --- |
| 7   |

## INT-008

**Tutores y familias — Alta de tutor con vínculo** · APROBADA

```sql
SELECT id, nombre, apellido_paterno, telefono, email, direccion FROM tutores WHERE email = ?   -- parámetros: ["qa_int_2026_008@example.test"]
```

| id  | nombre | apellido_paterno | telefono   | email                        | direccion                         |
| --- | ------ | ---------------- | ---------- | ---------------------------- | --------------------------------- |
| 5   | Qaint  | Tutora           | 5550000011 | qa_int_2026_008@example.test | QA_INT_2026_008 Calle de prueba 2 |

```sql
SELECT tutor_id, jugador_id, parentesco, es_contacto_principal FROM tutor_jugador WHERE tutor_id = ?   -- parámetros: [5]
```

| tutor_id | jugador_id | parentesco | es_contacto_principal |
| -------- | ---------- | ---------- | --------------------- |
| 5        | 7          | Madre      | 1                     |

## INT-009

**Temporadas — Alta de temporada** · APROBADA

```sql
SELECT id, nombre, fecha_inicio, fecha_fin, activa, es_actual FROM temporadas WHERE nombre = ?   -- parámetros: ["QA_INT_2026_009 Temporada"]
```

| id  | nombre                    | fecha_inicio | fecha_fin  | activa | es_actual |
| --- | ------------------------- | ------------ | ---------- | ------ | --------- |
| 3   | QA_INT_2026_009 Temporada | 2027-08-01   | 2028-07-31 | 1      | 0         |

```sql
SELECT COUNT(*) AS n FROM temporadas WHERE es_actual = 1
```

| n   |
| --- |
| 1   |

## INT-010

**Categorías — Alta de categoría** · APROBADA

```sql
SELECT id, nombre FROM temporadas WHERE es_actual = 1
```

| id  | nombre              |
| --- | ------------------- |
| 2   | Temporada 2026-2027 |

```sql
SELECT id, temporada_id, nombre, edad_minima, edad_maxima, cupo_maximo, activo FROM categorias WHERE nombre = ?   -- parámetros: ["QA_INT_2026_010 Sub-11"]
```

| id  | temporada_id | nombre                 | edad_minima | edad_maxima | cupo_maximo | activo |
| --- | ------------ | ---------------------- | ----------- | ----------- | ----------- | ------ |
| 4   | 2            | QA_INT_2026_010 Sub-11 | 9           | 11          | 20          | 1      |

## INT-011

**Sedes — Alta de sede** · APROBADA

```sql
SELECT id, nombre, ubicacion, referencia, activo FROM sedes WHERE nombre = ?   -- parámetros: ["QA_INT_2026_011 Cancha"]
```

| id  | nombre                 | ubicacion          | referencia | activo |
| --- | ---------------------- | ------------------ | ---------- | ------ |
| 3   | QA_INT_2026_011 Cancha | Calle de prueba 14 | QA         | 1      |

## INT-012

**Inscripciones — Inscripción anual con cargo** · APROBADA

```sql
SELECT id, jugador_id, temporada_id, fecha_inscripcion, monto, estatus FROM inscripciones WHERE jugador_id = ? AND temporada_id = ?   -- parámetros: [7, 3]
```

| id  | jugador_id | temporada_id | fecha_inscripcion | monto  | estatus |
| --- | ---------- | ------------ | ----------------- | ------ | ------- |
| 7   | 7          | 3            | 2026-12-01        | 850.00 | ACTIVA  |

```sql
SELECT c.id, c.jugador_id, c.temporada_id, c.monto_original, c.estado, c.fecha_vencimiento, k.nombre AS concepto FROM cargos c JOIN conceptos_cobro k ON k.id = c.concepto_id WHERE c.jugador_id = ? AND c.temporada_id = ?   -- parámetros: [7, 3]
```

| id  | jugador_id | temporada_id | monto_original | estado    | fecha_vencimiento | concepto          |
| --- | ---------- | ------------ | -------------- | --------- | ----------------- | ----------------- |
| 6   | 7          | 3            | 850.00         | PENDIENTE | 2026-12-15        | Inscripción anual |

## INT-013

**Pagos — Pago total del cargo de inscripción** · APROBADA

```sql
SELECT id, folio, jugador_id, importe, forma_pago, estado FROM pagos WHERE folio = ?   -- parámetros: ["R-0004"]
```

| id  | folio  | jugador_id | importe | forma_pago | estado   |
| --- | ------ | ---------- | ------- | ---------- | -------- |
| 4   | R-0004 | 7          | 850.00  | EFECTIVO   | APLICADO |

```sql
SELECT pago_id, cargo_id, importe_aplicado FROM pago_aplicacion WHERE pago_id = ?   -- parámetros: [4]
```

| pago_id | cargo_id | importe_aplicado |
| ------- | -------- | ---------------- |
| 4       | 6        | 850.00           |

```sql
SELECT id, monto_original, estado FROM cargos WHERE id = ?   -- parámetros: [6]
```

| id  | monto_original | estado |
| --- | -------------- | ------ |
| 6   | 850.00         | PAGADO |

## INT-014

**Inscripciones (categoría) — Asignar jugador a categoría** · APROBADA

```sql
SELECT jugador_id, categoria_id, fecha_inicio, fecha_fin FROM jugador_categoria WHERE jugador_id = ?   -- parámetros: [7]
```

| jugador_id | categoria_id | fecha_inicio | fecha_fin |
| ---------- | ------------ | ------------ | --------- |
| 7          | 4            | 2026-12-01   | NULL      |

## INT-015

**Sesiones de entrenamiento — Programar sesión** · APROBADA

```sql
SELECT id, categoria_id, sede_id, fecha, hora_inicio, hora_fin, estado, objetivo FROM sesiones_entrenamiento WHERE categoria_id = ?   -- parámetros: [4]
```

| id  | categoria_id | sede_id | fecha      | hora_inicio | hora_fin | estado     | objetivo                          |
| --- | ------------ | ------- | ---------- | ----------- | -------- | ---------- | --------------------------------- |
| 5   | 4            | 3       | 2026-12-01 | 08:00:00    | 09:30:00 | PROGRAMADO | QA_INT_2026_015 Control orientado |

## INT-016

**Asistencias — Captura de asistencia** · APROBADA

```sql
SELECT id, sesion_entrenamiento_id, jugador_id, estado, registrado_por FROM asistencias WHERE sesion_entrenamiento_id = ?   -- parámetros: [5]
```

| id  | sesion_entrenamiento_id | jugador_id | estado   | registrado_por |
| --- | ----------------------- | ---------- | -------- | -------------- |
| 6   | 5                       | 7          | PRESENTE | 1              |

## INT-017

**Partidos — Alta de rival y programación** · APROBADA

```sql
SELECT id, nombre FROM rivales WHERE nombre = ?   -- parámetros: ["QA_INT_2026_017 Rival"]
```

| id  | nombre                |
| --- | --------------------- |
| 4   | QA_INT_2026_017 Rival |

```sql
SELECT id, competencia_categoria_id, rival_id, sede_id, fecha, hora, local_visitante, estado FROM partidos WHERE rival_id = ?   -- parámetros: [4]
```

| id  | competencia_categoria_id | rival_id | sede_id | fecha      | hora     | local_visitante | estado     |
| --- | ------------------------ | -------- | ------- | ---------- | -------- | --------------- | ---------- |
| 5   | 2                        | 4        | 3       | 2026-12-01 | 10:00:00 | LOCAL           | PROGRAMADO |

## INT-018

**Avisos — Aviso publicado a una categoría** · APROBADA

```sql
SELECT id, titulo, publicado, creado_por FROM avisos WHERE titulo = ?   -- parámetros: ["QA_INT_2026_018 Aviso de prueba"]
```

| id  | titulo                          | publicado | creado_por |
| --- | ------------------------------- | --------- | ---------- |
| 5   | QA_INT_2026_018 Aviso de prueba | 1         | 1          |

```sql
SELECT aviso_id, categoria_id, tutor_id, entrenador_id, tipo_audiencia FROM aviso_destinatario WHERE aviso_id = ?   -- parámetros: [5]
```

| aviso_id | categoria_id | tutor_id | entrenador_id | tipo_audiencia |
| -------- | ------------ | -------- | ------------- | -------------- |
| 5        | 4            | NULL     | NULL          | CATEGORIA      |

## INT-019

**Uniformes — Pedido de uniforme con cargo** · APROBADA

```sql
SELECT id, jugador_id, estado, cargo_id FROM pedidos_uniforme WHERE jugador_id = ?   -- parámetros: [7]
```

| id  | jugador_id | estado     | cargo_id |
| --- | ---------- | ---------- | -------- |
| 2   | 7          | SOLICITADO | 7        |

```sql
SELECT pedido_id, variante_id, cantidad, precio_unitario FROM detalle_uniforme WHERE pedido_id = ?   -- parámetros: [2]
```

| pedido_id | variante_id | cantidad | precio_unitario |
| --------- | ----------- | -------- | --------------- |
| 2         | 1           | 2        | 350.00          |

```sql
SELECT id, monto_original, estado FROM cargos WHERE id = ?   -- parámetros: [7]
```

| id  | monto_original | estado    |
| --- | -------------- | --------- |
| 7   | 700.00         | PENDIENTE |

## INT-020

**Jugadores — Editar teléfono y dirección** · APROBADA

```sql
SELECT id, nombre, apellido_paterno, telefono, direccion, email, estatus, actualizado_en FROM jugadores WHERE id = ?   -- parámetros: [7]
```

| id  | nombre | apellido_paterno | telefono   | direccion                        | email                        | estatus | actualizado_en      |
| --- | ------ | ---------------- | ---------- | -------------------------------- | ---------------------------- | ------- | ------------------- |
| 7   | Qaint  | Registro         | 5550000030 | QA_INT_2026_020 Calle editada 30 | qa_int_2026_007@example.test | ACTIVO  | 2026-12-01 20:11:42 |

> Huella de las demás filas de jugadores (6): fa69d23ee70bd9ff
> Huella de las demás filas de jugadores (6): fa69d23ee70bd9ff

## INT-021

**Sedes — Editar y desactivar sede** · APROBADA

```sql
SELECT id, nombre, ubicacion, referencia, activo FROM sedes WHERE id = ?   -- parámetros: [3]
```

| id  | nombre                 | ubicacion        | referencia      | activo |
| --- | ---------------------- | ---------------- | --------------- | ------ |
| 3   | QA_INT_2026_011 Cancha | Calle editada 31 | QA_INT_2026_021 | 1      |

```sql
SELECT id, nombre, ubicacion, referencia, activo FROM sedes WHERE id = ?   -- parámetros: [3]
```

| id  | nombre                 | ubicacion        | referencia      | activo |
| --- | ---------------------- | ---------------- | --------------- | ------ |
| 3   | QA_INT_2026_011 Cancha | Calle editada 31 | QA_INT_2026_021 | 0      |

> Huella de las demás filas de sedes (2): d5f13e595834b840
> Huella de las demás filas de sedes (2): d5f13e595834b840

## INT-022

**Categorías — Editar cupo** · APROBADA

```sql
SELECT id, nombre, edad_minima, edad_maxima, cupo_maximo FROM categorias WHERE id = ?   -- parámetros: [4]
```

| id  | nombre                 | edad_minima | edad_maxima | cupo_maximo |
| --- | ---------------------- | ----------- | ----------- | ----------- |
| 4   | QA_INT_2026_010 Sub-11 | 9           | 11          | 25          |

> Huella de las demás filas de categorias (3): 4d93f5c93ba55abc
> Huella de las demás filas de categorias (3): 4d93f5c93ba55abc

## INT-023

**Tutores y familias — Editar teléfono del tutor** · APROBADA

```sql
SELECT id, nombre, telefono, email FROM tutores WHERE id = ?   -- parámetros: [5]
```

| id  | nombre | telefono   | email                        |
| --- | ------ | ---------- | ---------------------------- |
| 5   | Qaint  | 5550000033 | qa_int_2026_008@example.test |

```sql
SELECT tutor_id, jugador_id, parentesco, es_contacto_principal FROM tutor_jugador WHERE tutor_id = ?   -- parámetros: [5]
```

| tutor_id | jugador_id | parentesco | es_contacto_principal |
| -------- | ---------- | ---------- | --------------------- |
| 5        | 7          | Madre      | 1                     |

## INT-024

**Jugadores — Cambio de estatus con confirmación** · APROBADA

```sql
SELECT id, estatus FROM jugadores WHERE id = ?   -- parámetros: [7]
```

| id  | estatus       |
| --- | ------------- |
| 7   | BAJA_TEMPORAL |

```sql
SELECT jugador_id, estatus_anterior, estatus_nuevo, motivo, cambiado_por FROM historial_estatus WHERE jugador_id = ?   -- parámetros: [7]
```

| jugador_id | estatus_anterior | estatus_nuevo | motivo                            | cambiado_por |
| ---------- | ---------------- | ------------- | --------------------------------- | ------------ |
| 7          | NULL             | ACTIVO        | Alta                              | 2            |
| 7          | ACTIVO           | BAJA_TEMPORAL | QA_INT_2026_024 Prueba de estatus | 2            |

## INT-025

**Partidos — Registrar resultado** · APROBADA

```sql
SELECT id, goles_favor, goles_contra, estado FROM partidos WHERE id = ?   -- parámetros: [5]
```

| id  | goles_favor | goles_contra | estado |
| --- | ----------- | ------------ | ------ |
| 5   | 3           | 1            | JUGADO |

## INT-026

**Tutores y familias — Quitar un jugador del tutor** · APROBADA

```sql
SELECT tutor_id, jugador_id, parentesco, es_contacto_principal FROM tutor_jugador WHERE tutor_id = ? ORDER BY jugador_id   -- parámetros: [5]
```

| tutor_id | jugador_id | parentesco | es_contacto_principal |
| -------- | ---------- | ---------- | --------------------- |
| 5        | 7          | Madre      | 1                     |
| 5        | 8          | Tía        | 0                     |

```sql
SELECT tutor_id, jugador_id, parentesco, es_contacto_principal FROM tutor_jugador WHERE tutor_id = ?   -- parámetros: [5]
```

| tutor_id | jugador_id | parentesco | es_contacto_principal |
| -------- | ---------- | ---------- | --------------------- |
| 5        | 7          | Madre      | 1                     |

```sql
SELECT id, nombre, apellido_paterno, estatus FROM jugadores WHERE id = ?   -- parámetros: [8]
```

| id  | nombre | apellido_paterno | estatus |
| --- | ------ | ---------------- | ------- |
| 8   | Qaint  | Segundo          | ACTIVO  |

## INT-027

**Jugadores — Formulario incompleto** · APROBADA

```sql
SELECT COUNT(*) AS n FROM jugadores
```

| n   |
| --- |
| 8   |

```sql
SELECT COUNT(*) AS n FROM jugadores
```

| n   |
| --- |
| 8   |

## INT-028

**Jugadores / Categorías — Datos inválidos** · APROBADA

```sql
SELECT COUNT(*) AS n FROM categorias
```

| n   |
| --- |
| 4   |

```sql
SELECT COUNT(*) AS n FROM categorias
```

| n   |
| --- |
| 4   |

## INT-029

**Usuarios — Correo duplicado** · APROBADA

```sql
SELECT COUNT(*) AS n FROM usuarios
```

| n   |
| --- |
| 6   |

```sql
SELECT COUNT(*) AS n FROM usuarios
```

| n   |
| --- |
| 6   |

## INT-030

**Jugadores — Registro inexistente** · APROBADA

```sql
SELECT MAX(id) + 1000 AS m FROM jugadores
```

| m    |
| ---- |
| 1008 |

## INT-031

**Autenticación — Sesión expirada (30 min sin uso)** · APROBADA

```sql
SELECT id FROM sedes WHERE nombre = ?   -- parámetros: ["QA_INT_2026_031 Sede expirada"]
```

_(sin filas)_

> Precondición: UPDATE sesiones SET ultimo_uso_en = NOW() - INTERVAL 31 MINUTE (sólo en la base temporal ef_int_*)

## INT-032

**Autorización — Usuario sin permisos (403)** · APROBADA

```sql
SELECT COUNT(*) AS n FROM jugadores
```

| n   |
| --- |
| 8   |

```sql
SELECT COUNT(*) AS n FROM jugadores
```

| n   |
| --- |
| 8   |

## INT-036

**Sedes — HTTP 409 (inyectado en el proxy de prueba)** · APROBADA

```sql
SELECT id FROM sedes WHERE nombre = ?   -- parámetros: ["QA_INT_2026_036 Sede conflicto"]
```

_(sin filas)_

## INT-038

**Sedes — API no disponible / sin conexión** · APROBADA

```sql
SELECT id FROM sedes WHERE nombre = ?   -- parámetros: ["QA_INT_2026_038 Sede reintento"]
```

_(sin filas)_

```sql
SELECT id, nombre FROM sedes WHERE nombre = ?   -- parámetros: ["QA_INT_2026_038 Sede reintento"]
```

| id  | nombre                         |
| --- | ------------------------------ |
| 4   | QA_INT_2026_038 Sede reintento |

## INT-039

**Sesiones / Sedes — Doble envío (doble clic)** · APROBADA

```sql
SELECT id, fecha, hora_inicio, objetivo FROM sesiones_entrenamiento WHERE objetivo = ?   -- parámetros: ["QA_INT_2026_039 Doble clic"]
```

| id  | fecha      | hora_inicio | objetivo                   |
| --- | ---------- | ----------- | -------------------------- |
| 6   | 2026-12-02 | 07:00:00    | QA_INT_2026_039 Doble clic |

```sql
SELECT id FROM sedes WHERE nombre = ?   -- parámetros: ["QA_INT_2026_039 Sede doble clic"]
```

| id  |
| --- |
| 5   |
