# 09 · Correcciones (fase 2)

Fecha: 2026-12-01. Se corrigieron los seis hallazgos autorizados, de ROB-001 a ROB-006, con cambios locales:

- **sin** dependencias, migraciones, columnas ni restricciones nuevas;
- **sin** cambios en el mecanismo RPC ni en las transacciones;
- **sin** cambios visuales.

Los hallazgos BAJOS e INFORMATIVOS (ROB-007 a ROB-014) siguen pendientes, como se pidió.

Nada está en un commit. Los documentos 01 a 08 y sus evidencias no se modificaron; las evidencias nuevas están en
[`evidencias/correcciones/`](evidencias/correcciones/).

## Cómo se probó

- **Base de datos.** MariaDB **10.11.18**, el mismo binario y la misma configuración de aislamiento que producción
  (REPEATABLE-READ, `innodb_snapshot_isolation=OFF`). Es una instancia **aparte**, levantada para esta fase en la VM de
  OrbStack:
  - carpeta de datos `/var/tmp/charales-fase2`, puerto 33110, sin `/etc/my.cnf`;
  - un usuario de pruebas con contraseña aleatoria;
  - la instancia oficial (`mariadb.service`) y sus bases no se tocaron.

  Las pruebas crean ahí sus bases temporales (`ef_rob_*`, `ef_rob2_*` y las de cada suite).

- **Código.** Un clon del repositorio en el scratchpad, sincronizado desde el árbol de trabajo. Así no hizo falta
  instalar nada en el repositorio.
- **Antes y después.** Para cada hallazgo, la **misma prueba** se ejecutó dos veces en el clon:
  - con los archivos corregidos en su versión de `HEAD`, que **debe fallar** y reproducir el defecto;
  - con la corrección, que debe pasar.

## Resumen

| ID      | Antes (código original)                                             | Después                                                        | Archivos de producción                  |                                 Líneas |
| ------- | ------------------------------------------------------------------- | -------------------------------------------------------------- | --------------------------------------- | -------------------------------------: |
| ROB-001 | 2 de 3 pruebas fallan: el formulario apunta al tutor anterior       | 7/7 en `tutors.page.spec.ts`                                   | `tutors.page.ts`                        |                                     +3 |
| ROB-002 | «…inténtalo de nuevo»; el reintento crea un 2.º aviso o un 2.º pago | Mensaje de resultado incierto; el reintento se rechaza; 1 fila | `charales-api.service.ts`               | +12 (más el resangrado de un ternario) |
| ROB-003 | 2 pagos con la misma referencia                                     | 1 pago; los pagos legítimos pasan                              | `billing.service.ts`                    |                                    +16 |
| ROB-004 | 2 cargos y 2 descuentos idénticos                                   | 1 de cada uno; los casos legítimos pasan                       | `billing.service.ts`                    |                                    +24 |
| ROB-005 | El cambio del otro usuario se pierde en silencio                    | El segundo guardado se rechaza con un aviso; nada se mezcla    | `player.service.ts`, `players.pages.ts` |                                    +21 |
| ROB-006 | 10 tutores y 5 avisos idénticos                                     | 1 de cada uno; homónimos y recordatorios de otro día pasan     | `tutor.service.ts`, `notice.service.ts` |                                    +41 |

Pruebas añadidas:

| Archivo                        | Pruebas nuevas         |
| ------------------------------ | ---------------------- |
| `api/robustez.test.ts` (nuevo) | 11 (ROB-003 a ROB-006) |
| `tutors.page.spec.ts`          | 3 (ROB-001)            |
| `players.pages.spec.ts`        | 2 (ROB-005)            |
| `charales-api.service.spec.ts` | 1 (ROB-002)            |

---

## ROB-001 · Tutores: «Guardar» podía escribir sobre otro tutor

- **Problema original.** Tras vincular o desvincular la cuenta del tutor A, si el usuario abría el tutor B antes de
  que llegara la recarga de A, `editing()` volvía a ser A. «Guardar» escribía entonces los datos y los hijos de B sobre
  A (UF05 y UF06).
- **Causa raíz.** [`tutors.page.ts`](../../src/app/features/tutors/tutors.page.ts) `refresh(id)` asignaba
  `editing.set(fresh)` después de un `await` sin comprobar que el formulario siguiera mostrando ese tutor. `submit()`
  toma el id de `editing()`.
- **Solución.** Después del `await`, `if (this.editing()?.id !== id) return;`: una respuesta tardía no reemplaza al
  tutor abierto. Cubre también el caso de que el formulario se haya cerrado.
- **Por qué así.** Es la causa exacta y cabe en una línea. `submit()` ya toma el id del formulario visible, de modo que
  no hacía falta tocarlo ni reconstruir la página con `resource()`.
- **Pruebas** (`tutors.page.spec.ts`):
  1. Cambiar de tutor mientras la recarga está pendiente, guardar y aceptar la confirmación: el tutor A queda **igual,
     con sus hijos**, y B se guarda con sus propios vínculos.
  2. Cerrar el formulario mientras la recarga está pendiente: queda cerrado.
  3. _Regresión:_ sin cambiar de tutor, la recarga sigue mostrando los datos nuevos, como la cuenta vinculada.
- **Resultado.** Antes: (1) y (2) **fallan**, con «expected 3 to be 2» y el tutor reaparece. Después: 7/7.
- **Pendiente.** Ninguna otra página hace cargas manuales tras un `await`; las demás usan `resource()`, que descarta
  las respuestas superadas (E06 de la auditoría).

## ROB-002 · Respuesta perdida: el usuario no sabía que podía estar guardado

- **Problema original.** Si la API guardaba pero la respuesta no llegaba, el usuario veía «No se pudo conectar con el
  servidor. Revisa tu conexión e **inténtalo de nuevo**», y al reintentar se duplicaba el registro (E03).
- **Causa raíz.** [`charales-api.service.ts`](../../src/app/core/api/charales-api.service.ts) trataba igual «no
  llegó» que «no sé si se aplicó».
- **Mecanismo existente para consultar el resultado.** No hay ninguno por operación; la forma de comprobarlo es la
  propia lista de cada página. Por eso el mensaje remite a revisar la información, y las operaciones donde repetir
  hace daño se protegen en el servidor (ROB-003 a ROB-006).
- **Solución.**
  - Para `POST /api/rpc`, los estados **0** (conexión cortada) y **504** (tiempo de espera del proxy) muestran «No se
    recibió la respuesta del servidor. Si estabas guardando, puede que sí se haya guardado: revisa la información antes
    de volver a intentarlo.».
  - El **502**, que significa que el proxy no pudo conectar con la API y la petición no llegó, conserva «No se pudo
    conectar…».
  - El inicio de sesión, la sesión y la práctica del curso no cambian.
- **Por qué así.**
  - **Sin idempotencia genérica**, como se pidió.
  - **El 502 se excluye** porque en el caso típico, con la API caída, nada se guardó, y porque la prueba protegida
    INT-038 (`e2e/integracion.e2e.ts`) verifica exactamente ese mensaje y que no hubo escritura. No hubo que modificar
    esa suite.
  - **Contra los reintentos a ciegas** se combinan el mensaje y las reglas del servidor: un reintento de pago, cargo,
    descuento, tutor o aviso ahora se rechaza con una explicación («Ya está registrado el pago R-0004…»).
- **Hallazgo nuevo en esta fase.** Cuando la conexión se corta sin ninguna respuesta, **Chrome reenvía el POST por su
  cuenta**: el proxy vio 2 peticiones con un solo clic (R02c). Con el código original eso duplicaba el aviso **sin que
  el usuario hiciera nada** y la página decía «Aviso guardado.». Con la corrección, el reenvío se rechaza y queda 1
  aviso. Esto confirma que la protección tenía que estar en el servidor y no sólo en el mensaje.
- **Pruebas:**

  | Prueba                                                                                                                     | Antes                                                                       | Después                                                                     |
  | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
  | Unitaria `charales-api.service.spec.ts`: `rpc` con 0 y con 504 dan el mensaje incierto; `rpc` con 502 conserva el anterior | Falla                                                                       | Pasa (11/11)                                                                |
  | R02a · 504 tras guardar un aviso y reintento                                                                               | «inténtalo de nuevo»; el reintento dice «Aviso guardado.» y quedan 2 avisos | Mensaje incierto; el reintento se rechaza con «ya se registró hoy»; 1 aviso |
  | R02c · conexión cortada (reenvío automático de Chrome)                                                                     | «Aviso guardado.»; 2 avisos                                                 | 1 aviso                                                                     |
  | R02b · 504 al registrar un pago por transferencia y reintento                                                              | 2 pagos                                                                     | Reintento 400 «Ya está registrado el pago R-0004…»; 1 pago                  |

  Las R02 corrieron en Chrome con el build de producción, la API real y MariaDB 10.11, con el proxy de prueba de la
  auditoría. Evidencias en [`evidencias/correcciones/`](evidencias/correcciones/).

- **Pendiente.**
  - Las operaciones de clase D sin regla en el servidor (`TrainingService.program`, `MatchService.schedule`,
    `ScheduleService.save`, `CompetitionService.save`, `UniformService.createOrder`) siguen pudiendo duplicarse si el
    usuario ignora el mensaje o si Chrome reenvía tras un corte.
  - Un 502 por una caída de la API justo **después** del COMMIT seguiría mostrando «No se pudo conectar…»; es poco
    probable.
  - En R02c el usuario ve en rojo «ya se registró hoy», que es verdad, aunque el aviso es de error.

## ROB-003 · Pagos duplicados por referencia

- **Problema original.** El mismo pago por transferencia, con la misma referencia, se registraba dos veces (S09).
- **Causa raíz.** [`billing.service.ts`](../../src/app/features/billing/billing.service.ts) `registerPayment` no
  comprobaba referencias ya usadas, y el folio se genera en cada intento.
- **Qué es un duplicado.** Un pago **APLICADO** del **mismo jugador**, con la **misma forma de pago** (sólo
  TRANSFERENCIA o TARJETA, que exigen comprobante) y la **misma referencia**, sin distinguir mayúsculas y sin los
  espacios de los extremos.
- **Qué sigue permitido:**
  - otra referencia;
  - el mismo número en otra forma de pago, porque es otro documento;
  - efectivo u «otro», donde la referencia es opcional y no es un comprobante;
  - **hermanos**: una sola transferencia familiar que paga a dos jugadores;
  - una referencia cuyo pago se **canceló**, para corregir una captura.
- **Solución.** Una búsqueda en `this.db.payments` antes de la transacción, dentro del mismo candado de dominio. El
  mensaje es «Ya está registrado el pago {folio} con esa referencia para {jugador}.».
- **Por qué así.**
  - **Sin `UNIQUE` en `pagos.referencia`:** rompería los hermanos y los pagos históricos sin referencia (migración
    004).
  - **Concurrencia:** las peticiones simultáneas ya están serializadas por `GET_LOCK`, así que la regla alcanza.
- **Pruebas** (`api/robustez.test.ts`, MariaDB 10.11):
  - registro normal;
  - la misma referencia 10 veces **a la vez**: 10 × 400 y 1 pago, con $200 aplicados en MariaDB;
  - en minúsculas y con espacios: 400;
  - casos legítimos: otra referencia, tarjeta, efectivo, un hermano y la referencia tras cancelar el pago, que pasan;
  - el reintento tras perder la respuesta en el navegador (R02b).
- **Resultado.** Antes: el caso del duplicado **falla** (10 × 200). Después: todo pasa.
- **Pendiente.** La misma transferencia capturada para **otro** jugador que no es hermano no se detecta: no se puede
  distinguir de un pago familiar legítimo.

## ROB-004 · Cargos y descuentos duplicados

- **Problema original.** Un cargo manual idéntico se creaba dos veces (S07). `addDiscount` y `createOrder` tampoco
  tenían protección.
- **Causa raíz.** El periodo de los cargos manuales es NULL, así que no les aplica `UNIQUE (jugador, concepto,
periodo)`; tampoco había regla en el servicio.
- **Qué es un duplicado:**
  - **`createCharge`:** con referencia, un cargo **vivo** del mismo jugador, el mismo concepto y la misma referencia.
    **Sin referencia no hay identidad lógica** y se permite repetirlo, por ejemplo dos compras distintas.
  - **`addDiscount`:** en el mismo cargo, un ajuste con el mismo tipo, monto y motivo. Una beca y un descuento
    distintos siguen pasando.
  - **`createOrder`, sin cambios.** Un pedido no tiene identidad lógica (pedir dos veces lo mismo puede ser legítimo) y
    su cargo lleva la referencia `PED-{id}`, que es única por pedido. Queda protegido por DEF-01 y por el mensaje de
    ROB-002.
- **Solución.** Dos comprobaciones en `billing.service.ts`, antes de cada transacción. Los mensajes son «Ya existe un
  cargo de ese concepto con esa referencia para el jugador.» y «Ese ajuste ya está aplicado a este cargo.».
- **Pruebas:**
  - el mismo cargo 5 veces **a la vez**: 5 × 400 y 1 cargo;
  - casos legítimos: sin referencia dos veces, otro concepto, otro jugador, y reemplazar un cargo cancelado, que pasan;
  - el mismo descuento dos veces: 400; con otro tipo y otro motivo pasa; en MariaDB quedan 2 descuentos con un ajuste
    total de $500.
- **Resultado.** Antes: los casos de duplicado **fallan**. Después: todo pasa. Las relaciones financieras se mantienen:
  la consulta de integridad sigue dando 0 en I01–I12 tras la batería (ver «Regresión»).

## ROB-005 · Dos personas editan al mismo jugador

- **Problema original.** El segundo guardado devolvía el teléfono a su valor anterior sin avisar (S10).
- **Causa raíz.** `PlayerService.update` reemplaza todos los campos con el borrador, que se armó con los valores de
  cuando se abrió el formulario.
- **Solución, sin migración.**
  - `update(id, draft, original?)`: si se envían los valores que el formulario **cargó** y alguno de los 8 campos
    editables del registro actual ya no coincide, se rechaza con «Otra persona modificó a este jugador mientras lo
    editabas. Recarga la página para ver sus cambios y vuelve a capturar los tuyos.».
  - El formulario (`players.pages.ts`) pasa `this.player.value()`, el registro que ya cargó.
- **Por qué así y no con una versión o con `actualizado_en`.**
  - `actualizado_en` es DATETIME **sin fracciones de segundo**: dos guardados en el mismo segundo, como en S10, no se
    distinguen.
  - Comparar los valores originales es exacto, no necesita columnas y usa datos que el formulario ya tiene.
  - El argumento es **opcional**, así que las llamadas de dos argumentos funcionan igual que antes: el contrato no
    cambia.
- **Pruebas:**
  - API (`robustez.test.ts`): dos guardados **simultáneos** desde la misma lectura. Uno 200 y otro 400; en MariaDB
    queda **una edición completa**, nunca la mezcla; recargar y volver a guardar funciona.
  - _Regresión:_ sin `original`, se comporta como antes.
  - Interfaz (`players.pages.spec.ts`): otra persona guarda mientras el formulario está abierto; aparece el aviso y su
    cambio se conserva. _Regresión:_ sin cambios ajenos, el formulario guarda normalmente.
- **Resultado.** Antes: **fallan** la prueba de la API y la del formulario. Después: todo pasa.
- **Pendiente.** Sólo jugadores, que es lo que pidió la fase. Los demás `save({ id })` (tutores, sedes, etc.) siguen
  con «gana el último». Se puede aplicar el mismo patrón si se autoriza.

## ROB-006 · Tutores y avisos duplicados

- **Problema original.** 10 tutores idénticos (S05) y 5 avisos idénticos (S06, E03).
- **Qué duplicados son realmente inválidos:**
  - **Tutor.** La misma persona registrada otra vez **para el mismo niño**: el mismo nombre completo (sin distinguir
    mayúsculas ni acentos, con `sameName`, el criterio de jugadores) **y** el mismo teléfono o correo que un tutor que
    **ya está vinculado a alguno de esos jugadores**. **No** se consideran duplicados un homónimo con otro teléfono, ni
    el mismo nombre y teléfono para **otro** niño, porque puede ser otra familia o un teléfono compartido.
  - **Aviso.** El mismo título, mensaje, vigencia (al minuto) y audiencia **registrado el mismo día**. Un recordatorio
    idéntico otro día, o el mismo texto para otra audiencia o con otra vigencia, sigue permitido.
- **Solución.** Una comprobación en cada servicio
  ([`tutor.service.ts`](../../src/app/features/tutors/tutor.service.ts),
  [`notice.service.ts`](../../src/app/features/notices/notice.service.ts)), con el mensaje «Posible duplicado: …»,
  como en jugadores y entrenadores.
- **Por qué así.** Sin `UNIQUE`: los homónimos y los avisos repetidos en otros días son legítimos. Sólo en el alta
  (sin `id`) para los avisos; en tutores también al editar, porque se excluye a sí mismo.
- **Pruebas** (`robustez.test.ts`):
  - el mismo tutor 10 veces a la vez: 10 × 400 y 1 fila;
  - homónimos (otro niño, otro teléfono): pasan;
  - el mismo aviso 5 veces a la vez: 5 × 400 y 1 fila;
  - un aviso con vigencia enviada en minutos y repetido: 400;
  - otra audiencia, otra vigencia, otro texto, o el día siguiente: pasan.
- **Resultado.** Antes: los casos de duplicado **fallan** (10 y 5 filas). Después: todo pasa.
- **Pendiente.** Sesiones de entrenamiento, partidos, horarios y competencias no se tocaron: no forman parte de esta
  fase.

---

## Regresión

Batería completa sobre el **árbol de trabajo final**, en el clon, con la API y las pruebas contra **MariaDB 10.11.18**
([`evidencias/correcciones/registros/`](evidencias/correcciones/registros/)):

| Suite                                                             | Antes de la fase 2 (auditoría, 13.1) | Después (10.11)                                  |
| ----------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------ |
| Archivos sensibles, `git diff --check`, tipos de API y de Angular | OK                                   | OK                                               |
| Builds `production`, `servidor`, `demo`                           | OK                                   | OK                                               |
| Angular (`ng test`)                                               | 307/307 (con DEF-01)                 | **313/313** (+3 ROB-001, +2 ROB-005, +1 ROB-002) |
| API (`api:test`)                                                  | 460/460                              | **471/471** (+11 `robustez.test.ts`)             |
| Esquema y respaldo (`db:mariadb:test-backup`)                     | 42/42, respaldo idéntico             | 42/42, respaldo idéntico                         |
| E2E (`npm run e2e`: `app.e2e.ts` + `integracion.e2e.ts`)          | 30/30 + 40/40                        | **70/70**                                        |
| R02 en navegador (504, corte, pago)                               | 0/3 (reproducen el defecto)          | **3/3**                                          |
| `npm audit --omit=dev`                                            | 0                                    | 0                                                |
| Prettier                                                          | OK                                   | OK                                               |

**Intermitencia observada.** En una corrida intermedia falló **INT-007** de la suite protegida: el jugador se creó y
MariaDB lo confirma, pero la prueba lee el expediente antes de que termine de cargar. Pasó en las dos repeticiones con
los cambios, con el código original y en la batería final. Es una lectura sin espera de la propia prueba, no un efecto
de esta fase, que no toca el alta ni el expediente. No se modificó porque esa suite está protegida.

**Archivos protegidos.** `submission.ts`, `shared.spec.ts`, `e2e/integracion.e2e.ts` y `docs/pruebas-integracion/`
quedaron intactos: las huellas SHA-256 coinciden con las tomadas al empezar. Los documentos 01 a 08 de esta auditoría
y sus evidencias tampoco se modificaron.

**Base de datos.** Sin cambios de esquema, migraciones ni restricciones. La instancia 10.11 de pruebas se detuvo y
se eliminó al terminar; el script para recrearla está en
[`evidencias/correcciones/mariadb-10.11-aislado.sh.txt`](evidencias/correcciones/mariadb-10.11-aislado.sh.txt). OrbStack
(versión oficial y demo) queda igual que antes de la fase.

## Riesgos residuales

- **ROB-007 a ROB-014**, sin cambios: fuera del alcance de esta fase.
- **Operaciones de clase D sin regla** (sesiones, partidos, horarios, competencias, pedidos): siguen expuestas al
  reenvío automático de Chrome tras un corte (R02c) y a un reintento que ignore el mensaje.
- **ROB-005** cubre a jugadores; las demás ediciones siguen con «gana el último».
- **Hallazgo nuevo (R02c):** Chrome reenvía un POST cuando la conexión se corta sin respuesta. Hoy sólo lo neutralizan
  las reglas de duplicado del servidor.

## Complejidad añadida

No hay abstracciones, servicios, dependencias ni migraciones nuevas. Cada regla es una comprobación local en el
servicio que ya validaba esa operación, con un mensaje de negocio, dentro de la transacción y el candado existentes. El
único cambio de firma es un argumento **opcional** en `PlayerService.update`.

---

## Nota posterior (2026-12-02)

El texto anterior se conserva como se escribió. La verificación de [`10-cierre-integral.md`](10-cierre-integral.md) corrige estas afirmaciones:

- **ROB-002:** «502 = la petición no llegó» es **falso** con Apache: el 502 llega **después** de entregarla. El mensaje se cambió.
- **ROB-001, ROB-005 y ROB-006** necesitaron ajustes.
- **Reenvío de Chrome:** pueden ser hasta 7 POST y sólo ocurre en conexiones reutilizadas que se cierran sin respuesta.
- **INT-007:** es una carrera de la prueba, ahora demostrada; antes era una suposición.
