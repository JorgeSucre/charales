# Auditoría de robustez, concurrencia e integridad

Proyecto Charales · 2026-12-01 · rama `jorgesucre/feat/entornos-y-favicon` (HEAD `5331b15` más la corrección de
DEF-01, todavía sin commit).

Esta auditoría parte de DEF-01, un doble envío que duplicaba registros, y busca de forma sistemática otros defectos de
concurrencia, reintento, estado e integridad. **Es sólo de auditoría:**

- no se modificó código ni el esquema;
- no hubo commits;
- no se escribió en ninguna base de OrbStack.

Las pruebas que escriben datos corrieron sobre bases temporales aisladas.

## Resumen

- **No hay hallazgos CRÍTICOS.** Bajo concurrencia, MariaDB queda consistente: los 12 invariantes dan 0 incluso
  después del estrés, gracias al candado global por base y a la transacción por operación.
- **DEF-01 está bien corregido.** Doble clic, triple clic y Enter más clic producen una sola petición en todas las
  escrituras.
- **4 hallazgos ALTOS.** ROB-001 es una carrera en Tutores que hace que «Guardar» sobrescriba a otro tutor. ROB-002 a
  ROB-004 vienen de la **falta de idempotencia**: una respuesta perdida se presenta como «inténtalo de nuevo», y el
  reintento duplica pagos, cargos y avisos.
- **2 MEDIOS:** actualización perdida entre dos personas que editan lo mismo, y altas sin regla de duplicado.
- **4 BAJOS y 4 INFORMATIVOS.**

El detalle y las cifras de cierre están en [`INFORME-FINAL.md`](INFORME-FINAL.md).

## Documentos

| Archivo                                                                  | Contenido                                                                            |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| [01-alcance-y-metodologia.md](01-alcance-y-metodologia.md)               | Estado de Git, entornos, bases en uso, aislamiento, método y limitaciones            |
| [02-auditoria-angular.md](02-auditoria-angular.md)                       | Áreas A, B y H: puntos de entrada, DEF-01, carreras de lectura y estado local        |
| [03-auditoria-backend.md](03-auditoria-backend.md)                       | Área C: candado, transacción, caché, reintentos, lo que queda fuera del candado      |
| [04-integridad-mariadb.md](04-integridad-mariadb.md)                     | Área D: restricciones, tablas sin clave lógica, consultas de integridad, aislamiento |
| [05-concurrencia-e-idempotencia.md](05-concurrencia-e-idempotencia.md)   | Áreas E y G: clasificación de las 62 escrituras y estrés controlado                  |
| [06-autenticacion-y-autorizacion.md](06-autenticacion-y-autorizacion.md) | Área F: sesión, permisos y revocación bajo concurrencia                              |
| [07-resultados-pruebas.md](07-resultados-pruebas.md)                     | Los 34 escenarios ejecutados y las 60 consultas, con su resultado                    |
| [08-hallazgos-y-recomendaciones.md](08-hallazgos-y-recomendaciones.md)   | ROB-001 a ROB-014 con la ficha completa y el orden de corrección                     |
| [INFORME-FINAL.md](INFORME-FINAL.md)                                     | Criterios de cierre                                                                  |
| [evidencias/](evidencias/)                                               | Registros, salidas `EVID`, capturas, SQL y código de las sondas                      |

## Cómo reproducir

Las sondas no forman parte del código del proyecto. Están en `evidencias/sondas/` con extensión `.txt` para que
ninguna herramienta del repositorio las ejecute ni las formatee. Para ejecutarlas:

1. Prepara una **copia** del repositorio con las dependencias instaladas y un MariaDB **de pruebas** (`DB_HOST`,
   `DB_PORT`, `DB_USER`, como para `npm run api:test`; nunca uno compartido).
2. Copia cada sonda quitándole `.txt`:
   - `sonda-backend.test.ts` → `api/zz-robustez.test.ts`;
   - `sonda-frontend.spec.ts` → `src/app/zz-robustez.spec.ts`;
   - `sonda-navegador.e2e.ts` → `e2e/zz-robustez.e2e.ts`.
3. Ejecuta:
   - `npm run api:build && node --test --test-concurrency=1 api/zz-robustez.test.ts`
   - `npx ng test --watch=false --include src/app/zz-robustez.spec.ts`
   - `npm run build && node --test e2e/zz-robustez.e2e.ts` (con `INT_EVIDENCIAS=<carpeta>` guarda las capturas)
   - `mariadb <base_temporal> < evidencias/sql/integridad.sql` (sólo lectura)

Cada escenario imprime `EVID|id|{…}` con los códigos HTTP y los conteos de MariaDB que se citan en estos documentos.
