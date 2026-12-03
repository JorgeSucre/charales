# 08 · Hallazgos y recomendaciones

Nada de esto está corregido: se entrega para que lo revises y autorices. Ningún hallazgo es CRÍTICO; no se encontró
acceso no autorizado ni corrupción a nivel de MariaDB.

| ID      | Sev.        | Tipo                       | Módulo                                      | Resumen                                                                                           |
| ------- | ----------- | -------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| ROB-001 | **ALTO**    | Confirmado                 | Tutores (frontend)                          | Una recarga tardía cambia el tutor en edición; «Guardar» escribe los datos de un tutor sobre otro |
| ROB-002 | **ALTO**    | Confirmado                 | Cliente HTTP / todas las altas              | Una respuesta perdida tras el COMMIT se presenta como «inténtalo de nuevo»; el reintento duplica  |
| ROB-003 | **ALTO**    | Confirmado                 | Cobranza: pagos                             | `registerPayment` no es idempotente y acepta la misma referencia de transferencia dos veces       |
| ROB-004 | **ALTO**    | Confirmado + estático      | Cobranza: cargos, descuentos, uniformes     | `createCharge` duplica; `addDiscount` y `createOrder` tampoco son idempotentes                    |
| ROB-005 | MEDIO       | Confirmado                 | Ediciones (jugadores y demás `save` con id) | Actualización perdida: gana el último en guardar, sin aviso                                       |
| ROB-006 | MEDIO       | Confirmado                 | Tutores, avisos, calendario                 | Altas sin clave lógica: se aceptan registros idénticos                                            |
| ROB-007 | BAJO        | Confirmado                 | Sesión (frontend)                           | Tras «Salir», una comprobación tardía restaura la sesión en la interfaz                           |
| ROB-008 | BAJO        | Confirmado (unitaria)      | `Submission`                                | Si el texto de éxito falla, una operación guardada se informa como error                          |
| ROB-009 | BAJO        | Riesgo                     | Sesión                                      | «Salir» sin red deja la sesión válida en el servidor                                              |
| ROB-010 | BAJO        | Riesgo                     | Edición de jugador, perfil del portal       | Una carga tardía sobrescribe lo que el usuario ya escribió                                        |
| ROB-011 | INFORMATIVO | Confirmado (configuración) | Entorno de pruebas                          | MariaDB 13.1 con instantánea ON en pruebas, 10.11 con OFF en producción                           |
| ROB-012 | INFORMATIVO | Riesgo                     | API / proxy                                 | Las esperas encadenadas pueden superar `ProxyTimeout 30` después del COMMIT                       |
| ROB-013 | INFORMATIVO | Confirmado (unitaria)      | Cliente HTTP                                | Sin tiempo límite propio: el formulario queda ocupado hasta que corte el proxy                    |
| ROB-014 | INFORMATIVO | Riesgo                     | Contraseña y enlace                         | El reintento tras una respuesta perdida falla aunque el cambio se aplicó                          |

---

## ROB-001 · Tutores: una recarga tardía hace que «Guardar» sobrescriba a otro tutor

1. **Identificador:** ROB-001
2. **Severidad:** ALTO. Corrompe datos personales y vínculos familiares, aunque la ventana de tiempo es estrecha.
3. **Módulo:** Personas → Tutores (frontend).
4. **Ubicación:**
   - [`src/app/features/tutors/tutors.page.ts:496-500`](../../src/app/features/tutors/tutors.page.ts) (`refresh`);
   - línea 436 (`id: this.editing()?.id` en `submit`);
   - llamado desde `link()` y `unlink()`, líneas 470-493.
5. **Descripción:** después de vincular o desvincular la cuenta del portal del tutor A, `refresh(A)` espera
   `service.get(A)` y asigna `editing.set(A)` sin comprobar que el usuario siga en A. Si abrió el tutor B en ese
   intervalo, el formulario muestra B pero `editing()` vuelve a ser A.
6. **Causa:** una asignación de estado tras un `await` sin comprobar que la petición siga vigente. Es el mismo tipo de
   defecto que DEF-01, pero en una lectura. Es la única carga manual de la aplicación; las demás usan `resource()`.
7. **Condiciones:**
   - vincular o desvincular una cuenta y abrir otro tutor antes de que responda el `get`, que tarda lo que un viaje de
     red;
   - A sin pagos registrados;
   - B sin vínculos «principal» en conflicto, por ejemplo un tutor secundario.
8. **Pasos:**
   1. Abrir el tutor A.
   2. «Vincular cuenta».
   3. De inmediato, «Editar» en el tutor B.
   4. Aceptar el aviso «… quedará sin contacto principal».
   5. «Guardar».
9. **Esperado:** se guarda B, o el formulario descarta la respuesta de A.
10. **Observado:** el registro de A (Marta Díaz, id 3) queda con el nombre, el teléfono y los hijos de B (Jorge
    Ruiz); A pierde sus datos y sus vínculos, y aparece «Tutor actualizado.».
11. **Evidencia:** UF05 y UF06 en
    [`evidencias/frontend/evidencias-frontend.txt`](evidencias/frontend/evidencias-frontend.txt); sonda en
    [`evidencias/sondas/sonda-frontend.spec.ts.txt`](evidencias/sondas/sonda-frontend.spec.ts.txt).
12. **Impacto en los datos:**
    - se sobrescribe un tutor;
    - queda un duplicado lógico del otro;
    - cambian los vínculos tutor–jugador y el contacto principal;
    - la auditoría registra la edición, pero no quién era realmente el destinatario.
13. **Recomendación:** en `refresh(id)`, asignar sólo si `this.editing()?.id === id` después del `await`, o
    sustituirlo por un `resource()` con el id como parámetro. En `submit`, tomar el id de un valor fijado al abrir el
    formulario, no de una señal que otra respuesta puede cambiar.
14. **Regresión propuesta:** la misma UF05/UF06 en `tutors.page.spec.ts`, con `get` diferido, `edit(B)` y luego
    respuesta de A: `editing().id` debe seguir siendo B y guardar sólo debe tocar a B.

## ROB-002 · Una respuesta perdida tras el COMMIT invita a reintentar y duplica

1. **Identificador:** ROB-002
2. **Severidad:** ALTO. Duplica las operaciones de clase D de [05](05-concurrencia-e-idempotencia.md), entre ellas
   pagos y avisos a familias.
3. **Módulo:** cliente HTTP y todas las altas.
4. **Ubicación:**
   - [`src/app/core/api/charales-api.service.ts:119-128`](../../src/app/core/api/charales-api.service.ts)
     (`UNREACHABLE = [0, 502, 504]` → «…inténtalo de nuevo»);
   - [`src/app/shared/submission.ts`](../../src/app/shared/submission.ts): el formulario queda abierto y habilitado.
5. **Descripción:** si la API confirma pero la respuesta no llega (corte de red, reinicio del proxy o
   `ProxyTimeout`), el usuario ve un error de conexión que le pide reintentar, con los mismos datos todavía en el
   formulario.
6. **Causa:** el cliente no distingue «no llegó» de «no sé si se aplicó», y no hay clave de idempotencia.
7. **Condiciones:** cualquier falla de red después de que la petición llegó a la API.
8. **Pasos:** reproducidos con el proxy de la prueba (E03). La API recibe `NoticeService.save` y responde 200; el
   navegador recibe 502; se pulsa otra vez «Guardar».
9. **Esperado:** una sola fila, y un mensaje que no invite a repetir a ciegas.
10. **Observado:** el mensaje «No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.» y 2
    avisos idénticos publicados.
11. **Evidencia:**
    - [E03 en evidencias-navegador.txt](evidencias/navegador/evidencias-navegador.txt);
    - capturas [del error](evidencias/navegador/errores/E03-error-mostrado.png) y
      [de los duplicados](evidencias/navegador/errores/E03-avisos-duplicados.png);
    - S13 (la API completa la operación aunque el cliente la abandone).
12. **Impacto en los datos:** duplicados de pagos, cargos, descuentos, pedidos, avisos, sesiones, partidos, horarios,
    competencias y tutores. En las operaciones con clave lógica aparece en cambio un error falso («Ya existe…»).
13. **Recomendación:**
    - **(a) inmediata y barata:** en las escrituras, ante 0, 502 o 504, mostrar «No se pudo confirmar si se guardó.
      Revisa la lista antes de volver a intentarlo» y recargar la lista;
    - **(b) definitiva:** clave de idempotencia por envío ([05](05-concurrencia-e-idempotencia.md)).
14. **Regresión propuesta:** E03 dentro de `e2e/integracion.e2e.ts`; esperar 1 fila tras el reintento con (b), o el
    mensaje nuevo con (a).

## ROB-003 · Pagos: `registerPayment` no es idempotente y acepta referencias repetidas

1. **Identificador:** ROB-003
2. **Severidad:** ALTO. Afecta el dinero, los recibos y el saldo de las familias.
3. **Módulo:** Cobranza → Registrar pago.
4. **Ubicación:**
   - [`src/app/features/billing/billing.service.ts:411`](../../src/app/features/billing/billing.service.ts);
   - el folio se genera en cada intento (línea 446, `nextFolio`);
   - `pagos.referencia` sin `UNIQUE`, por diseño (migración 004).
5. **Descripción:** dos peticiones iguales registran dos pagos, cada uno con su folio y su recibo. Una referencia de
   transferencia ya registrada en un pago vigente no se señala.
6. **Causa:** no hay clave de idempotencia ni comprobación de referencias duplicadas.
7. **Condiciones:**
   - un reintento tras una respuesta perdida (ROB-002);
   - dos personas capturando la misma transferencia;
   - dos pestañas abiertas.
8. **Pasos:** S09. Un cargo de $1,000 y dos veces el mismo `{ method: 'TRANSFERENCIA', reference: X, amount: $300 }`.
9. **Esperado:** el segundo se rechaza o devuelve el primero, o al menos se advierte de la referencia repetida.
10. **Observado:** 200 y 200; 2 pagos con la misma referencia; el cargo queda PARCIAL con $600 aplicados.
11. **Evidencia:** S09 en [`evidencias-backend.txt`](evidencias/backend/evidencias-backend.txt) y D04 = 1 en
    [`sql/resultado-base-temporal-ef_rob.txt`](evidencias/sql/resultado-base-temporal-ef_rob.txt).
12. **Impacto en los datos:** el saldo se reduce dos veces, aparece un recibo duplicado y el ingreso se infla. Si el
    primer pago liquidaba el cargo, el segundo se rechaza por sobrepago (S08): el daño se limita a pagos parciales.
13. **Recomendación:**
    - clave de idempotencia (prioridad 1);
    - además, una regla de negocio: rechazar o pedir confirmación cuando ya existe un pago APLICADO con la misma
      `(forma_pago, referencia)`. Esta regla no requiere cambiar el esquema.
14. **Regresión propuesta:** S09 en `api/hu-*.test.ts`: el segundo intento devuelve el mismo folio o un 409 y queda 1
    pago.

## ROB-004 · Cargos manuales, descuentos y pedidos de uniforme no son idempotentes

1. **Identificador:** ROB-004
2. **Severidad:** ALTO. Puede cobrar dos veces a una familia.
3. **Módulo:** Cobranza (cargos y descuentos) y Uniformes.
4. **Ubicación:** en [`billing.service.ts`](../../src/app/features/billing/billing.service.ts), `createCharge` (línea 321) y `addDiscount` (655); `createOrder` en
   [`uniform.service.ts:202`](../../src/app/features/uniforms/uniform.service.ts).
5. **Descripción:** cada intento crea un cargo, un descuento, o un pedido con su cargo. `UNIQUE (jugador, concepto,
periodo)` no aplica porque el periodo es NULL.
6. **Causa:** no hay idempotencia ni clave lógica.
7. **Condiciones:** las mismas que ROB-003.
8. **Pasos:** S07, dos `createCharge` idénticos.
9. **Esperado:** un solo cargo.
10. **Observado:**
    - S07: 200 y 200, con 2 cargos con la misma referencia;
    - `addDiscount` sólo limita el monto «al saldo pendiente», así que un segundo descuento cabe si queda saldo
      (estático);
    - `createOrder` no comprueba nada (estático).
11. **Evidencia:** S07 y D03 = 1.
12. **Impacto en los datos:** deudas infladas, descuentos aplicados dos veces y pedidos duplicados con su cargo.
13. **Recomendación:** clave de idempotencia (prioridad 1). En `createCharge`, advertir cuando ya existe un cargo vivo
    con el mismo `(jugador, concepto, monto, referencia)`.
14. **Regresión propuesta:** S07 y equivalentes para `addDiscount` y `createOrder`.

## ROB-005 · Actualización perdida: gana el último en guardar

1. **Identificador:** ROB-005
2. **Severidad:** MEDIO. Se pierde información sin aviso; es recuperable revisando la auditoría.
3. **Módulo:** toda edición con un borrador completo: `PlayerService.update` y los `save({ id })` de tutores, sedes,
   categorías, conceptos, etc.
4. **Ubicación:** [`player.service.ts:246-255`](../../src/app/core/services/player.service.ts).
5. **Descripción:** el formulario envía **todos** los campos tal como estaban al abrirlo. Si otra persona cambió algo
   entre tanto, se sobrescribe.
6. **Causa:** no hay control de concurrencia optimista. `updatedAt` existe pero no se compara.
7. **Condiciones:** dos personas editan el mismo registro a la vez, por ejemplo la secretaria y la administración.
8. **Pasos:** S10. Las dos leen el jugador; una cambia el teléfono y la otra la dirección.
9. **Esperado:** las dos modificaciones, o un aviso de «el registro cambió, recarga».
10. **Observado:** el teléfono vuelve a su valor original y sólo queda la dirección nueva.
11. **Evidencia:** S10.
12. **Impacto en los datos:** se pierden cambios de contacto, médicos o administrativos.
13. **Recomendación:** que el borrador lleve el `updatedAt` leído y que el servicio rechace con un mensaje claro si no
    coincide. No requiere cambiar el esquema.
14. **Regresión propuesta:** S10, esperando 409/400 en el segundo guardado.

## ROB-006 · Altas sin clave lógica aceptan registros idénticos

1. **Identificador:** ROB-006
2. **Severidad:** MEDIO.
3. **Módulo:** Tutores, Avisos, Entrenamientos (programar), Partidos, Horarios y Competencias.
4. **Ubicación:**
   - [`tutor.service.ts:72`](../../src/app/features/tutors/tutor.service.ts);
   - [`notice.service.ts:51`](../../src/app/features/notices/notice.service.ts);
   - `training.service.ts:130`, `match.service.ts:86`, `schedule.service.ts:47`, `competition.service.ts:107`.
5. **Descripción:** a diferencia de jugadores (nombre más fecha de nacimiento) o entrenadores, estos servicios no
   detectan duplicados evidentes.
6. **Causa:** no hay regla de duplicado ni restricción (que no siempre corresponde poner).
7. **Condiciones:** dos pestañas, dos personas, o un reintento (ROB-002). DEF-01 ya cubre el doble clic.
8. **Pasos:** S05 (10 altas del mismo tutor) y S06 (5 del mismo aviso).
9. **Esperado:** advertencia del posible duplicado, como en jugadores.
10. **Observado:** 10 tutores y 5 avisos idénticos.
11. **Evidencia:** S05, S06, D01 = 9 y D02 = 4.
12. **Impacto en los datos:** las familias reciben avisos repetidos, aparecen tutores duplicados que dividen los pagos
    y los vínculos, y se duplican sesiones o partidos en el calendario.
13. **Recomendación:** reglas de «posible duplicado» como en jugadores: tutor con el mismo nombre y teléfono, aviso con
    el mismo título y mensaje en el mismo día, sesión con la misma categoría, fecha y hora, partido con la misma
    competencia-categoría, rival, fecha y hora. Más la idempotencia de ROB-002.
14. **Regresión propuesta:** S05 y S06, esperando 1 alta y 400 «Posible duplicado».

## ROB-007 · Tras «Salir», una comprobación de sesión tardía restaura la sesión en la interfaz

1. **Identificador:** ROB-007
2. **Severidad:** BAJO. El servidor ya cerró la sesión y responde 401.
3. **Módulo:** autenticación (frontend).
4. **Ubicación:** [`api-auth.service.ts:39-60`](../../src/app/core/auth/api-auth.service.ts) (`logout` y
   `checkSession`).
5. **Descripción:** `checkSession()` asigna `store.set(user)` sin comprobar si después se pulsó «Salir».
6. **Causa:** una respuesta antigua sobrescribe un estado más reciente.
7. **Condiciones:** pulsar «Salir» justo después de una navegación protegida, cuyo guard llama a `checkSession`.
8. **Pasos:** UF04.
9. **Esperado:** sigue fuera de la sesión.
10. **Observado:** `isLoggedIn()` vuelve a `true` y se guarda en `sessionStorage`.
11. **Evidencia:** UF04.
12. **Impacto en los datos:** ninguno. El impacto es de privacidad y visual: menús y nombre del usuario en un equipo
    compartido.
13. **Recomendación:** un contador de «generación» de la sesión que `logout()` incremente; `checkSession` descarta las
    respuestas de una generación anterior.
14. **Regresión propuesta:** UF04 en `auth.spec.ts`.

## ROB-008 · `Submission`: una operación guardada se informa como error si el texto de éxito falla

1. **Identificador:** ROB-008
2. **Severidad:** BAJO. Hoy ningún texto de éxito falla con respuestas válidas.
3. **Módulo:** [`submission.ts:23-24`](../../src/app/shared/submission.ts).
4. **Ubicación:** el formateador `success(result)` se ejecuta dentro del mismo `try` que la acción.
5. **Descripción:** si lanza una excepción, el `catch` informa el error de JavaScript («Cannot read properties of
   undefined…») y `run` devuelve `false` aunque la operación ya se hizo.
6. **Causa:** el bloque `try` cubre tanto la acción como la presentación del resultado.
7. **Condiciones:** una respuesta con una forma inesperada, por ejemplo `null`.
8. **Pasos:** UF02.
9. **Esperado:** éxito, con un texto genérico.
10. **Observado:** error, más una invitación implícita a reintentar, que lleva a ROB-002.
11. **Evidencia:** UF02.
12. **Impacto en los datos:** posible duplicado por reintento.
13. **Recomendación:** formatear el texto fuera del `try` de la acción, con un texto de respaldo.
14. **Regresión propuesta:** UF02 en `shared.spec.ts`.

## ROB-009 · «Salir» sin red deja la sesión válida en el servidor

Tipo: **riesgo (estático)**, BAJO.

- **Ubicación:** [`api-auth.service.ts:39-42`](../../src/app/core/auth/api-auth.service.ts), con
  `this.api.logout().catch(() => undefined)`.
- **Qué pasa:** se borra la copia local; si `/auth/logout` no llega, la cookie HttpOnly sigue sirviendo hasta 30
  minutos de inactividad o 8 h de vida, y una pestaña nueva la restaura.
- **Recomendación:** si el logout falla, avisar («No se pudo cerrar la sesión en el servidor») y reintentar.
- **Regresión:** E2E con `/auth/logout` → 502 y luego `/auth/session`.

## ROB-010 · Una carga tardía sobrescribe lo que el usuario ya escribió

Tipo: **riesgo (estático)**, BAJO.

- **Ubicación:** `players.pages.ts:400` y `portal.pages.ts:597`. Un `effect()` hace `form.setValue(recurso)` cada vez
  que el recurso entrega datos.
- **Qué pasa:** si la carga llega después de que el usuario empezó a escribir, o el recurso se recarga, se pierde lo
  escrito antes de guardar.
- **Recomendación:** copiar al formulario sólo si `!form.dirty`.
- **Regresión:** E2E con `PlayerService.get` lento, escribiendo antes de que responda.

## ROB-011 · Las pruebas no corren con el aislamiento de producción

Tipo: **confirmado (configuración)**, INFORMATIVO.

- **Diferencia:** en pruebas, MariaDB 13.1.2 con `innodb_snapshot_isolation=ON`; en producción (OrbStack), 10.11.18
  con `OFF`.
- **Consecuencia:** el camino de reintento 1020 sólo se ejercita en desarrollo. En producción, una escritura
  concurrente fuera del candado (autenticación, evento diario) no produce 1020: se aplica sobre la versión más
  reciente. `applyChanges` mitiga esto escribiendo sólo las columnas que cambiaron.
- **Recomendación:**
  - correr la suite de la API también contra 10.11, la versión de producción, al menos en CI;
  - o fijar `innodb_snapshot_isolation=ON` en producción después de probarlo; la variable existe en la 10.11.18 instalada (`SHOW VARIABLES` la muestra en `OFF`).

## ROB-012 · Las esperas encadenadas pueden superar el `ProxyTimeout` después del COMMIT

Tipo: **riesgo (estático)**, INFORMATIVO.

- **Esperas posibles:**
  - cola por sesión, hasta 5 s;
  - `GET_LOCK`, hasta 10 s **por intento**, con hasta 5 intentos ante 1020, 1213 o 1205;
  - entrega de correo, hasta 10 s, **después** del COMMIT ([`rpc.ts:115-151`](../../api/rpc.ts)).
- **El límite:** el proxy corta a los 30 s (`ProxyTimeout 30`).
- **Consecuencia:** un 504 con la operación ya confirmada, que lleva a ROB-002.
- **Recomendación:**
  - responder **antes** de entregar el correo y dejarlo en la cola, que ya existe;
  - acotar el tiempo total de los reintentos por debajo del `ProxyTimeout`.

## ROB-013 · Sin tiempo límite propio en el cliente

Tipo: **confirmado (unitaria UF03)**, INFORMATIVO.

- **Qué pasa:** una petición que no responde mantiene `busy` y el formulario bloqueado. Hoy lo corta el proxy a los
  30 s, con un 504 que lleva a ROB-002.
- **Recomendación:** un `timeout` en `CharalesApi` mayor que el `ProxyTimeout` y con el mismo mensaje de «resultado
  incierto».

## ROB-014 · Cambio de contraseña y enlace de un solo uso: el reintento falla aunque se aplicó

Tipo: **riesgo (estático)**, INFORMATIVO.

- **Qué pasa:** es correcto que no sean repetibles, pero tras una respuesta perdida el usuario ve «contraseña actual
  incorrecta» o «enlace no válido» y no sabe que el cambio sí se hizo.
- **Recomendación:** que el mensaje del 400 en `/auth/password-reset/confirm` diga «el enlace ya se usó: si fuiste
  tú, inicia sesión con tu contraseña nueva».

---

## Orden recomendado para la fase de corrección

1. **ROB-001.** Cambio pequeño y local, con prueba de regresión directa.
2. **ROB-002 (a).** Mensaje de resultado incierto, más **ROB-008**: frontend, de bajo riesgo.
3. **ROB-003 y ROB-004.** Clave de idempotencia en las operaciones financieras, más el aviso de referencia repetida.
4. **ROB-005.** Control optimista con `updatedAt`.
5. **ROB-006.** Reglas de posible duplicado.
6. **ROB-007, ROB-009 y ROB-010.** Sesión y formularios.
7. **ROB-011 y ROB-012.** Entorno de CI y orden de la entrega de correo.
