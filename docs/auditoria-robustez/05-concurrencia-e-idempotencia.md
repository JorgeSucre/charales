# 05 · Concurrencia, idempotencia y reintentos (áreas E y G)

## Cuatro protecciones distintas

| Protección                   | Qué evita                                                      | Estado en Charales                                                                                                      |
| ---------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Contra doble clic (frontend) | Dos envíos **simultáneos** desde la misma página               | **Cubierta** por `Submission.busy()` (DEF-01; E01, E02, UF01)                                                           |
| Contra duplicados (backend)  | Que exista dos veces lo que debe existir una vez               | **Cubierta** donde hay una clave lógica: `UNIQUE` más la regla del servicio, serializadas por `GET_LOCK` (S02–S04, S11) |
| Idempotencia real            | Que **la misma petición** repetida tenga el efecto de una sola | **No existe.** Ninguna operación lleva una clave de petición                                                            |
| Reintento seguro             | Que el cliente sepa si debe reintentar                         | **No.** Ante un 0, 502 o 504 el cliente dice «inténtalo de nuevo» aunque la operación pudo guardarse (E03, ROB-002)     |

## El escenario de la respuesta perdida (E y H), paso a paso

1. El usuario guarda un aviso.
2. La API lo guarda y confirma (HTTP 200 en la API).
3. La respuesta se pierde: corte de red, proxy reiniciado, `ProxyTimeout`. El navegador recibe un 502.
4. Angular muestra «No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.», con el formulario
   abierto, los datos intactos y el botón habilitado
   ([captura](evidencias/navegador/errores/E03-error-mostrado.png)).
5. El usuario reintenta y quedan **2 avisos idénticos publicados para todas las familias**
   ([captura](evidencias/navegador/errores/E03-avisos-duplicados.png)).

Por la API directa (S13): con un cliente que abandona la petición, la sede se guarda igual. Si la operación tiene una
clave lógica, el reintento recibe un error falso, «Ya existe una sede con ese nombre», aunque la sede se guardó como el
usuario quería. Si no la tiene, se **duplica** (S05–S07, S09).

## Clasificación de las 62 operaciones de escritura

126 operaciones RPC: **64 de lectura** (sin efecto) y **62 de escritura**. Cada escritura se clasificó según lo que
pasa si la petición se repite tras una respuesta perdida.

| Clase                                                 | Qué pasa al repetir                                                                                              | Operaciones                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Cantidad |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------: |
| **A. El duplicado se rechaza** (clave lógica)         | Error de negocio («Ya existe…», «ya está inscrito», «Posible duplicado…»): no hay daño, pero el mensaje confunde | `VenueService.save`, `CategoryService.save`, `SeasonService.save`, `UserService.save`, `CoachService.save` (comprueba duplicados), `BillingService.saveConcept`, `UniformService.saveProduct` y `saveVariant`, `MatchService.saveOpponent` (todas en el alta); `PlayerService.create`, `EnrollmentService.enroll`, `PlayerCategoryService.assign`, `CompetitionService.register` y `addToRoster`, `CoachService.assignCategory` y `assignCompetition`; `BillingService.generateMonthlyFees` y `TrainingService.generateFromSchedules` (omiten lo existente) |       18 |
| **B. Valor absoluto**                                 | Mismo resultado: idempotentes                                                                                    | `setActive` (5 servicios), `setConceptActive`, `setProductActive`, `setVariantActive`, `NoticeService.setPublished`, `RoleService.setPermission`, `TutorService.setPrimary`, `CompetitionService.setParticipationStatus`, `EnrollmentService.setStatus`, `TrainingService.setStatus` y `saveNotes`, `MatchService.recordResult`, `AttendanceService.record` (por clave única), `PlayerService.update`, `PortalService.updateProfile`                                                                                                                        |       19 |
| **C. Transición de estado**                           | El segundo intento se rechaza («ya cancelado», etc.): no hay daño, pero el mensaje confunde                      | `BillingService.cancelCharge` y `cancelPayment`, `UniformService.cancelOrder` y `deliver`, `MatchService.cancel` y `reschedule`\*, `CoachService.endCategoryAssignment` y `endCompetitionAssignment`, `CompetitionService.removeFromRoster`, `PlayerService.changeStatus`, `PlayerCategoryService.change`, `link/unlinkAccount` de tutores y entrenadores                                                                                                                                                                                                   |       15 |
| **D. No idempotentes**: cada intento crea un registro | **Duplican**                                                                                                     | `BillingService.registerPayment`**†**, `createCharge`**†** y `addDiscount`; `UniformService.createOrder` (pedido y cargo); `NoticeService.save`**†**, `TutorService.save`**†**, `TrainingService.program`, `MatchService.schedule`, `ScheduleService.save` y `CompetitionService.save` (todas en el alta)                                                                                                                                                                                                                                                   |       10 |

**†** Comprobado dinámicamente (S05, S06, S07, S09 y E03). Las demás se clasificaron leyendo el código.
**\*** `reschedule` con la misma fecha no se verificó dinámicamente.

### Dónde haría falta una clave de idempotencia

No se implementó nada, como se pidió. La propuesta tiene tres partes:

- **Clave por envío.** Que `Submission` genere un UUID para cada envío del formulario y que `CharalesApi.rpc` lo envíe.
- **Registro en la API.** Que la API guarde `(sesión, clave) → resultado` en la misma transacción.
- **Reintento seguro.** Ante un reintento con la misma clave, la API devuelve el resultado guardado.

Por prioridad:

1. **Clase D, financiera.** `registerPayment`, `createCharge`, `addDiscount` y `createOrder`: dinero y recibos.
2. **Clase D, comunicación y calendario.** `NoticeService.save` (avisos a familias), `TrainingService.program`,
   `MatchService.schedule` y `TutorService.save`.
3. **Clases A y C.** Basta con un mensaje coherente: «ya estaba guardado» en lugar de un error.

Mientras no exista la clave, hay una mitigación más barata (ROB-002): ante un 0, 502 o 504 en una **escritura**, no
decir «inténtalo de nuevo», sino «No sabemos si se guardó: revisa la lista antes de repetir», y recargar la lista.

## Pruebas de estrés controladas (área G)

| Ejemplo de la solicitud                             | Escenario                                                            | Resultado                                                  |
| --------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------- |
| A. Cinco envíos consecutivos                        | S01 (API), E02 (triple clic en el navegador)                         | 1 fila; los demás son rechazados por duplicado o ignorados |
| B. Diez solicitudes concurrentes con la misma clave | S02, S03, S04 (con clave); S05, S06 (sin clave)                      | 1 fila con clave; **10 y 5 filas sin clave**               |
| C. Dos usuarios modifican el mismo registro         | S10                                                                  | **Se pierde el cambio de uno** (ROB-005)                   |
| D. Cinco consultas rápidas                          | S21, E06                                                             | Llegan fuera de orden y la interfaz muestra la correcta    |
| E. Pérdida de conexión durante una escritura        | S13, E03                                                             | Se guarda; el usuario ve un error; un reintento duplica    |
| F. Respuesta tardía                                 | E04 (3 s y cambio de módulo), E06 (2 s)                              | Correcto                                                   |
| G. Dos operaciones relacionadas a la vez            | S12 (cancelar inscripción y pagar), S08 (pagos sobre un mismo cargo) | Consistente                                                |
| H. Reintento tras una respuesta ambigua             | S09, S07, E03                                                        | **Duplica**                                                |
| I. Último cupo, dos administradores                 | S11                                                                  | Entra 1; el otro recibe «categoría llena»                  |
| J. Registro y cancelación concurrentes              | S12                                                                  | Gana una; nunca quedan ambas                               |
