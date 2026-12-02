# 06 · Pruebas de manejo de errores

Todas ejecutadas en Chrome headless contra la API real y la base temporal (salvo INT-041, en OrbStack y de sólo
lectura). En cada caso se comprobó: la interfaz no se rompe, no hay excepciones en la consola, el mensaje es entendible,
no aparecen detalles internos (patrón `INTERNALS` de la suite: rutas de archivos, SQL, `errno`, `TypeError`, HTML), el
formulario conserva lo escrito y **nada se escribió** en MariaDB (`COUNT(*)` o búsqueda por marca antes y después).

## 1. Escenarios pedidos

| #   | Escenario                         | Caso             | Cómo se provocó                                                    | Respuesta de la API | Lo que ve el usuario                                                                        | Estado                          |
| --- | --------------------------------- | ---------------- | ------------------------------------------------------------------ | ------------------- | ------------------------------------------------------------------------------------------- | ------------------------------- |
| 1   | Formulario incompleto             | INT-027          | Guardar el alta de jugador vacía                                   | — (no se envía)     | «Este campo es obligatorio.» junto a nombre, apellido y fecha; foco en el primero           | APROBADA                        |
| 2   | Datos inválidos                   | INT-028          | Teléfono «12ab»; edad mínima 12 > máxima 9                         | — / 400             | «Ingresa un número de teléfono válido…»; «La edad máxima no puede ser menor que la mínima.» | APROBADA                        |
| 3   | Correo duplicado                  | INT-029          | Nueva cuenta con `secretaria@example.com`                          | 400                 | «Ya existe un usuario con ese correo.»; datos conservados                                   | APROBADA                        |
| 4   | Registro inexistente              | INT-030          | `/admin/players/{max+1000}`                                        | 400                 | «No se pudo cargar la información: Jugador inexistente: actualiza la página…» + Reintentar  | APROBADA                        |
| 5   | Sesión expirada                   | INT-031          | `ultimo_uso_en` 31 min atrás (sólo en la base temporal) y Guardar  | 401                 | Redirección a `/login?expired=1`: «Tu sesión expiró. Vuelve a iniciar sesión.»              | APROBADA                        |
| 6   | Usuario sin permisos              | INT-032          | Tutor abre `/admin/players` y llama a `PlayerService.create`       | 403                 | Página «sin permiso»; API: «No tienes permiso para realizar esta acción.»                   | APROBADA                        |
| 7   | HTTP 400                          | INT-033          | JSON mal formado; sede sin nombre                                  | 400                 | «No se pudo procesar la solicitud…» / «Falta el nombre…»                                    | APROBADA                        |
| 8   | HTTP 401                          | INT-034, INT-040 | Sin sesión; contraseña incorrecta                                  | 401                 | Login; «Correo o contraseña incorrectos.» (igual exista o no la cuenta)                     | APROBADA                        |
| 9   | HTTP 403                          | INT-032, INT-041 | Rol sin permiso; `Origin` ajeno en OrbStack                        | 403                 | Ver 6; CSRF: «Solicitud rechazada: no viene de la aplicación.»                              | APROBADA                        |
| 10  | HTTP 404                          | INT-035, INT-041 | Operación `borrarTodo`; ruta `/api/no-existe`                      | 404                 | «Esa operación no está disponible.» / «Recurso no encontrado.»                              | APROBADA                        |
| 11  | HTTP 409                          | INT-036          | **Inyectado** por el proxy de prueba en `VenueService.save`        | 409 (simulado)      | «Ya existe un registro con esos datos.»; datos conservados                                  | APROBADA                        |
| 12  | HTTP 500                          | INT-037          | **Inyectado**: HTML con ruta, SQL y `errno` en `VenueService.list` | 500 (simulado)      | «Ocurrió un error inesperado…» + Reintentar; ningún rastro interno; el reintento carga      | APROBADA                        |
| 13  | Backend no disponible             | INT-038          | Proxy apuntando a un puerto cerrado                                | 502                 | «No se pudo conectar con el servidor. Revisa tu conexión…»                                  | APROBADA                        |
| 14  | Problemas de conexión / reintento | INT-038, INT-039 | Reintento tras la caída; doble clic                                | 200 una vez         | Una sola sede y una sola sesión                                                             | APROBADA (tras corregir DEF-01) |

## 2. Por qué 409 y 500 se inyectaron

- **409**: la API sólo lo produce cuando MariaDB rechaza una escritura por integridad (1062, 1451, 1452…). Se sondeó la
  API con duplicados de sede, temporada, rival y usuario: el servicio los rechaza **antes** con 400 y mensaje propio
  (`Ya existe una sede con ese nombre.`, etc.). Con el candado global de escritura no hay un flujo válido que llegue al 409. Para probar cómo lo maneja Angular, el proxy de la prueba devolvió **el mismo cuerpo** que `api/rpc.ts`
  (`INTEGRITY_MESSAGES[1062]`).
- **500**: la API responde 500 con un mensaje genérico ante errores no previstos; provocarlo de verdad exigiría romper la
  base o el código. Se inyectó una respuesta peor que la real (HTML con rastros internos, como la de un proxy mal
  configurado) para comprobar que Angular no muestra nada de ella.
- Ambas fallas son controladas y reversibles: viven sólo en el proxy local de la prueba, no tocan la API, MariaDB ni
  OrbStack, y se desactivan al terminar cada caso.

## 3. Comprobaciones transversales

| Comprobación                     | Resultado                                                                                                                              |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| La interfaz no se rompe          | Sin excepciones no controladas en ningún caso (`page.errors()` vacío; en 500/502 sólo el aviso de recurso fallido que Chrome registra) |
| Mensajes entendibles, en español | Sí, todos (ver tabla)                                                                                                                  |
| Consistencia de formularios      | Los datos escritos se conservan tras 400, 409 y 502 (INT-029, INT-036, INT-038)                                                        |
| No duplicar al reintentar        | Tras la corrección DEF-01: una sola petición y un solo registro (INT-038, INT-039)                                                     |
| Autenticación respetada          | 401 sin sesión, 401 con sesión vencida, 403 por rol y por origen ajeno                                                                 |
| Sin detalles internos            | Ningún mensaje contiene rutas, SQL, `errno` ni trazas                                                                                  |
