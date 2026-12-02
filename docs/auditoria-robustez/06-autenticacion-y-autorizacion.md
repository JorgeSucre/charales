# 06 · Autenticación y autorización bajo concurrencia (área F)

Todo se probó contra la API real sobre la base temporal. No hubo fuerza bruta ni ataques a entornos compartidos.

## Lo que hace el servidor

- **Permisos.** `sessionUser()` recalcula los permisos **en cada petición** desde `rol_permiso` (`accessOf` en
  [`api/auth.ts`](../../api/auth.ts)). El servidor es la autoridad; la interfaz sólo oculta lo que el servidor
  rechazaría.
- **Doble comprobación.** `AuthorizationService.require()` se ejecuta **dentro** de la operación, en el servidor, y
  `requireOffice()` sólo cuenta los permisos del rol de **seguridad**: los de perfil, como ENTRENADOR o TUTOR, no
  abren catálogos de oficina (D12).
- **Escrituras de autenticación.** Las que modifican la cuenta (contraseña, enlace, desactivación) bloquean filas con
  `FOR UPDATE` y cierran sesiones y enlaces en la misma transacción (`settleAccountChanges`).

## Escenarios

| Escenario                                                                      | Resultado                                                                                                                                                                                                                                                                                                  | Valoración                                              |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| S19 · 5 peticiones simultáneas con la sesión inactiva más de 30 min            | 5 × 401; **0 filas** escritas                                                                                                                                                                                                                                                                              | Esperado                                                |
| S18 · «Salir» con 4 escrituras en vuelo                                        | 3 × 200 (entraron antes), 1 × 401; logout 204; la escritura siguiente da 401                                                                                                                                                                                                                               | Esperado: lo que llegó antes del cierre se guarda       |
| E05 · «Salir» en el navegador con un aviso guardándose (2.5 s)                 | El aviso se guarda, la página va a `/login` y `/auth/session` da 401, sin errores en la consola                                                                                                                                                                                                            | Esperado                                                |
| S16 · Revocar `sedes.crear` a SECRETARIA con 3 altas de la secretaria en vuelo | Las 3 que tomaron el candado antes: 200; la siguiente: **403**                                                                                                                                                                                                                                             | Esperado: el cambio aplica en la siguiente operación    |
| S17 · Desactivar al entrenador con 3 peticiones suyas en vuelo                 | Las que entraron antes: 200; la siguiente: **401**                                                                                                                                                                                                                                                         | Esperado                                                |
| S15 · 10 confirmaciones simultáneas del mismo enlace de un solo uso            | **1 × 204**, 9 × 400; 1 enlace usado                                                                                                                                                                                                                                                                       | Esperado                                                |
| S22 · 10 intentos simultáneos con contraseña errónea                           | 5 × 401 y 5 × 429; contador exacto en 5; 5 eventos de auditoría                                                                                                                                                                                                                                            | Esperado: el límite no se puede saltar con concurrencia |
| S20 · 12 lecturas simultáneas de una sesión                                    | 12 × 200 (la cola por sesión las ordena)                                                                                                                                                                                                                                                                   | Esperado                                                |
| UF04 · «Salir» mientras `checkSession()` sigue en curso (navegación previa)    | La interfaz **vuelve a mostrar la sesión abierta** cuando llega la respuesta tardía                                                                                                                                                                                                                        | **ROB-007**                                             |
| Reintento tras 401 o 403                                                       | El cliente no reintenta solo. Ante un 401 limpia la sesión y lleva al login con `returnUrl`; ante un 403 muestra el mensaje                                                                                                                                                                                | Esperado                                                |
| Interfaz frente a servidor                                                     | `ApiAuthService.can()` usa la misma regla (`grants`) que los servicios; la interfaz no promete nada que el servidor rechace. Si los permisos cambian con la sesión abierta, el menú no se actualiza hasta la siguiente navegación protegida (los guards llaman a `checkSession`), pero la operación da 403 | Esperado                                                |

## Riesgos

- **ROB-007 (confirmado, BAJO).** Una comprobación de sesión que llega tarde restaura en la interfaz y en
  `sessionStorage` la copia del usuario después de «Salir». El servidor ya cerró la sesión, así que la siguiente
  operación da 401 y vuelve al login. No hay acceso a datos, pero en una computadora compartida se ve un menú de
  usuario que no debería.
- **ROB-009 (riesgo, BAJO).** `logout()` borra la copia local de inmediato y llama a `/auth/logout` como «mejor
  esfuerzo» (`.catch(() => undefined)`). Sin red, la cookie HttpOnly y la sesión siguen válidas en el servidor hasta
  30 minutos de inactividad, y una pestaña nueva la restaura con `checkSession()`. No se reprodujo con un corte de red
  real.
- **ROB-014 (riesgo, INFORMATIVO).** El cambio de contraseña y el enlace de un solo uso no son idempotentes a
  propósito: un reintento tras una respuesta perdida falla («contraseña actual incorrecta» o «enlace no válido»)
  aunque el cambio ya se aplicó. Es seguro pero confuso.
