# 02 · Auditoría del backend (Node.js + MariaDB)

API en `api/` (Node `node:http`, sin framework), contrato en [`docs/API.md`](../API.md). Servidor en
`api/server.ts`; autenticación en `api/auth.ts` y `api/passwords.ts`; puente de dominio en `api/rpc.ts`; los servicios de
dominio son **las mismas clases de Angular** (`src/app/features/**/…service.ts`), empaquetadas con esbuild en
`api/.build/domain.mjs` y ejecutadas en el servidor (decisión D13).

## 1. Rutas HTTP reales (`api/server.ts`, tabla `routes`)

| Método y ruta                               | Manejador                       | Consumidor en Angular                                          | Respuestas                                                               |
| ------------------------------------------- | ------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `GET /health`                               | `health`                        | — (monitoreo; en OrbStack sólo local)                          | 200 / 503                                                                |
| `POST /auth/login`                          | `auth.login`                    | `CharalesApi.login` ← `login.page.ts`                          | 200 usuario + cookie · 401 credenciales · 403 sin rol · 429 límite · 503 |
| `GET /auth/session`                         | `auth.session`                  | `CharalesApi.session` ← `ApiAuthService` (al arrancar)         | 200 · 401                                                                |
| `POST /auth/logout`                         | `auth.logout`                   | `CharalesApi.logout` ← menú de usuario                         | 204                                                                      |
| `POST /auth/password`                       | `password.changePassword`       | `ChangePasswordPage`                                           | 204 · 400 · 401 · 429 · 503                                              |
| `POST /auth/password-reset/request`         | `password.requestPasswordReset` | `ForgotPasswordPage`                                           | 204 (misma respuesta exista o no la cuenta) · 400 · 429 · 503 sin correo |
| `POST /auth/password-reset/confirm`         | `password.confirmPasswordReset` | `ResetPasswordPage`                                            | 204 · 400 · 503                                                          |
| `POST /api/rpc`                             | `rpc`                           | **todas** las páginas de dominio (126 operaciones, ver 01 § 4) | 200 `{result}` · 400 · 401 · 403 · 404 · 409 · 429 · 503                 |
| `GET /api/jugadores`, `GET /api/categorias` | `labRoutes`                     | `ApiDemoPage` (sólo build de desarrollo)                       | 200; **no existen en producción** (`labApi: !production`)                |
| cualquier otra                              | —                               | —                                                              | 404 `{"error":"Recurso no encontrado."}` (INT-035)                       |

## 2. Capas del `POST /api/rpc` (`api/rpc.ts`)

1. **Validación del sobre**: `service`/`method` texto y `args` arreglo, o 400; cuerpo JSON ≤ 200 000 bytes (413);
   JSON mal formado → 400 (INT-033).
2. **Lista blanca**: `isRpcMethod` contra `rpc-methods.ts`; fuera de ella → 404 «Esa operación no está disponible.»
   (INT-035, también comprobado en OrbStack, INT-041).
3. **Sesión**: cookie `charales_sid` → `sesiones` (hash del token); vencida (8 h) o 30 min sin uso → 401 (INT-031, INT-034).
4. **Límite por sesión**: 3 operaciones a la vez por sesión, cola de 5 s, después 429.
5. **Unidad de trabajo**: conexión del pool, `GET_LOCK` por base, `BEGIN`, lectura de tablas, ejecución del servicio
   (validación + `AuthorizationService` de permiso **y** alcance), diferencia de filas → `INSERT/UPDATE/DELETE` sólo de lo
   que cambió, auditoría y correo en la misma transacción, `COMMIT`. Cualquier error → `ROLLBACK` (nada escrito; los
   casos de error de la suite lo verifican con `COUNT(*)` antes/después).
6. **Traducción de errores**: `ForbiddenError` → 403 (INT-032); errores de integridad de MariaDB 1062/1451/1452/4025/3819
   → 409 con mensaje genérico sin nombres de tablas; `TypeError` del servicio → 400 genérico y registro en el log; `Error`
   de regla de negocio → 400 con su mensaje (INT-028, INT-029, INT-030); cualquier otra cosa → 500
   «Ocurrió un error inesperado…» y el detalle sólo en el log.
7. **Cabeceras**: `Cache-Control: no-store`, `nosniff`, CSP `default-src 'none'`, `Referrer-Policy: no-referrer`.
   Con `APP_URL` configurado, un POST con `Origin` ajeno → 403 (CSRF; INT-041 en OrbStack).

## 3. Acceso a MariaDB

- Pool `mariadb` (`createPool`, `api/server.ts`), por socket o TCP; en OrbStack por socket, usuario `charales_app` con
  sólo `SELECT, INSERT, UPDATE, DELETE`.
- Tablas que sólo escribe el puente: en memoria, congeladas, recargadas cuando cambia `version_datos` (HU-075).
- Restricciones: PK/FK/UNIQUE/CHECK del esquema (`docs/escuela_futbol_mariadb.sql` + `db/mariadb/migrations`). Las
  reglas de duplicado las valida antes el servicio, por eso un duplicado llega como **400** con mensaje específico
  («Ya existe una sede con ese nombre.») y el 409 queda como respaldo; con el candado global no se encontró un flujo
  válido que lo produzca (sondeo documentado en 06 § 2).

## 4. Compatibilidad frontend ↔ backend

| Aspecto                              | Resultado                                                                                                                                                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Métodos HTTP                         | Angular usa exactamente `GET /auth/session` y `POST` para el resto; coinciden con la tabla de rutas.                                                                                                               |
| Nombres de campos / estructuras JSON | El cliente y el servidor comparten los mismos modelos TS (`src/app/core/models`) porque el servidor ejecuta los servicios de Angular; la suite comprobó en MariaDB que cada campo enviado llega a su columna (05). |
| Identificadores                      | Los `id` generados por MariaDB vuelven en `result` y Angular navega con ellos (`/admin/players/7` tras el alta, INT-007).                                                                                          |
| Errores                              | Formato único `{ "error": "mensaje" }`; Angular lo muestra tal cual. Cuerpos que no cumplen el formato → mensaje genérico (INT-037).                                                                               |
| Autenticación                        | Cookie `HttpOnly; SameSite=Strict`; 401 → Angular limpia la sesión y redirige con `expired=1` (INT-031).                                                                                                           |

## 5. Cobertura

| Categoría                                | Resultado                                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------------------- |
| Funcionalidades correctamente conectadas | 126/126 operaciones RPC con consumidor y 6/6 rutas `/auth/*`                                |
| Parcialmente conectadas                  | 0 encontradas                                                                               |
| Sin conexión                             | 0 encontradas                                                                               |
| Endpoints sin consumidor en el frontend  | `GET /health` (monitoreo, por diseño). Las rutas de laboratorio sólo existen en desarrollo. |
| Servicios Angular sin endpoint           | 0 (ninguna página llama a un método que no esté en la lista blanca)                         |

## 6. Observaciones (no son defectos del contrato vigente)

- **«Registro inexistente» responde 400, no 404.** `docs/API.md` define 400 = regla de negocio y 404 = operación o ruta
  inexistente; el comportamiento es consistente con ese contrato y Angular muestra el mensaje correcto (INT-030). Si se
  quisiera 404 para recursos, sería un cambio de contrato con impacto en todos los servicios: no se hizo.
- Las suites del proyecto **conservan** sus bases `ef_*` (decisión del 2026-11-05); esta actividad las creó en un MariaDB
  aislado (ver README), no en OrbStack.
