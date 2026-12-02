# Pruebas de integración frontend ↔ API ↔ MariaDB

Actividad: **Responsable de Frontend – Pruebas de integración** (Escuela Formativa Charales). Ejecutada el 2026-12-01.

Objetivo: comprobar que las pantallas de Angular consumen la API real y que lo que se hace en ellas queda en MariaDB.

## Contenido

| Documento                                                | Qué tiene                                                                                                                                                                         |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [01-auditoria-frontend.md](01-auditoria-frontend.md)     | Capa HTTP, módulos, hallazgos y matriz Módulo → Servicio → Endpoint → Método → Operación (126 operaciones)                                                                        |
| [02-auditoria-backend.md](02-auditoria-backend.md)       | Rutas reales, capas del `POST /api/rpc`, transacciones, errores, compatibilidad y cobertura                                                                                       |
| [03-matriz-pruebas.md](03-matriz-pruebas.md)             | Los 41 casos INT-001…INT-041 con precondiciones, datos, procedimiento, esperado, obtenido, evidencia y estado                                                                     |
| [04-resultados-ejecucion.md](04-resultados-ejecucion.md) | Llamadas HTTP observadas por caso e identificadores creados                                                                                                                       |
| [05-validacion-mariadb.md](05-validacion-mariadb.md)     | Cada `SELECT` de verificación y las filas que devolvió MariaDB                                                                                                                    |
| [06-manejo-errores.md](06-manejo-errores.md)             | Los 14 escenarios de error                                                                                                                                                        |
| [07-regresion.md](07-regresion.md)                       | Defecto encontrado y corregido, y resultado de todas las suites                                                                                                                   |
| [INFORME-FINAL.md](INFORME-FINAL.md)                     | Informe académico para entregar                                                                                                                                                   |
| `evidencias/`                                            | Capturas reales (`consultas/`, `registros/`, `actualizaciones/`, `errores/`), JSON con SQL y llamadas (`reportes/int-resultados.json`), salida de la suite y del humo en OrbStack |

## Resultado

**41 casos diseñados, 41 ejecutados, 41 aprobados, 0 fallidos, 0 pendientes**; eliminación física de entidades
**NO APLICA** (no existe). Un defecto encontrado y corregido (DEF-01, doble envío), con prueba de regresión.

## Dónde se ejecutó y por qué

El prompt de la actividad hablaba de una base `escuela_futbol_demo` con ~48 jugadores. **El estado real es otro**
(verificado el 2026-12-01, INT-041):

- `http://charales.orb.local/` corre la release **oficial** `5c15d69` sobre `escuela_futbol_oficial` (0 jugadores, 1
  administrador cuya contraseña nadie conoce). Es la instalación «de producción» del curso.
- La base de demostración `escuela_futbol` existe pero no está en uso y tiene 6 jugadores; `escuela_futbol_demo` no existe.

Escribir datos de prueba en OrbStack habría significado meter datos ficticios en la instalación oficial o cambiar su
configuración. Por eso:

- En OrbStack sólo se hizo un **humo de sólo lectura** (INT-041: carga de la app, 401/403/404 de la API, estado de la VM).
- Las pruebas que escriben corrieron en una pila **equivalente y aislada**: el build de producción de Angular servido en
  el mismo origen que la API real (como Apache), la API real (`createApp`) y un **MariaDB 13.1 aislado** (datadir en el
  directorio temporal de la sesión, sólo `127.0.0.1:33061`, hora CST) con una base `ef_int_*` preparada como
  `npm run db:setup` + la semilla de demostración. Es el mismo arnés de `npm run e2e` del proyecto; no se agregó ningún
  framework.

## Cómo repetirlo

```sh
# MariaDB disponible en DB_HOST/DB_PORT (o DB_SOCKET) con un usuario que pueda crear bases ef_*
export DB_HOST=127.0.0.1 DB_PORT=3306 DB_USER=root DB_PASSWORD=… TZ=America/Mexico_City
npm ci && npm run build && npm run api:build
node --test e2e/integracion.e2e.ts                                    # o: npm run e2e (todas las E2E)
INT_EVIDENCIAS=docs/pruebas-integracion/evidencias node --test e2e/integracion.e2e.ts   # regenera capturas y JSON
sh docs/pruebas-integracion/evidencias/consultas/INT-041-humo-orbstack.sh            # humo de sólo lectura en OrbStack
```

## Datos de prueba y limpieza

- Marcas: `QA_INT_2026_###` (catálogos, direcciones, objetivos, títulos) y `qa_int_2026_###@example.test` (personas: los
  nombres no admiten dígitos, R21). Lista de ids en [04](04-resultados-ejecucion.md#identificadores-creados-por-la-suite).
- Todos viven sólo en la base temporal `ef_int_*` del MariaDB aislado. Ningún registro se creó, cambió ni borró en
  OrbStack. La única eliminación (INT-026) fue de un vínculo creado por la propia prueba.
- Limpieza: como las demás suites del proyecto, la base `ef_int_*` se **conserva** como evidencia (decisión del
  2026-11-05). Borrarla no afecta a nadie: está en una instancia desechable. No se borró nada sin autorización.
