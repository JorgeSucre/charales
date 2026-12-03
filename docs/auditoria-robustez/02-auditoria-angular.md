# 02 · Auditoría de Angular (áreas A, B y H)

## Inventario

| Elemento                   |          Cantidad | Observación                                                                           |
| -------------------------- | ----------------: | ------------------------------------------------------------------------------------- |
| Archivos con componentes   |                29 | Varias páginas por archivo (`*.pages.ts`)                                             |
| Instancias de `Submission` | 33 en 19 archivos | **Una por componente de página**: todas las acciones de una página comparten `busy()` |
| Llamadas `.run(`           |                65 |                                                                                       |
| `(click)=` / `(ngSubmit)`  |          172 / 38 |                                                                                       |
| `resource()`               |               113 | Lecturas; descartan resultados de peticiones superadas                                |
| `effect()` / `subscribe()` |             4 / 2 | Ver «Estado local»                                                                    |

## Área H · DEF-01 y sus variantes

La corrección de DEF-01 (`if (this.busy()) return false;` en `Submission.run`,
[`src/app/shared/submission.ts:19`](../../src/app/shared/submission.ts)) lee una señal **síncrona**: la protección no
depende de la detección de cambios. Se verificó lo siguiente.

- **Escrituras fuera de `run`.** Ninguna página llama a una operación de escritura fuera de `Submission.run`. Se
  buscaron los 47 nombres de método de escritura (`save`, `create`, `register…`, `set…`, `cancel…`, etc.) en todos los archivos
  de páginas y diálogos; las únicas coincidencias fuera de `run` son lecturas (`PlayerService.record` en un
  `resource`) y estado local (`signal.update`).
- **Navegador.** Enter más clic en el mismo instante produce **una** petición y **una** fila (E01). Un triple clic en
  Avisos, que no tiene regla de unicidad en MariaDB, también produce **una** petición y **una** fila (E02).
- **Unitaria.** Tres `run` en el mismo tick ejecutan la acción **una** vez (UF01).
- **Error y reintento.** `busy` se libera en el bloque `finally` también ante un error, y el reintento funciona; lo
  cubre la prueba existente de `shared.spec.ts`.
- **Confirmaciones.** Los diálogos (`Confirmation.ask` y `PromptDialog`) usan `showModal()` de forma síncrona. La
  página queda inerte mientras están abiertos, `finish()` anula la promesa pendiente antes de responder y volver a
  abrir el diálogo contesta `false` a la pregunta anterior. Un doble clic en «Dar de baja» o en «Cancelar partido» no
  abre dos confirmaciones ni ejecuta dos acciones.
- **Interruptores.** Las acciones de interruptor envían el valor final, no una inversión, por ejemplo
  `setPublished(id, !n.published)` y `setActive(id, false)`. Si se repiten con la lista desactualizada el resultado es
  el mismo: son idempotentes.

**Conclusión sobre DEF-01:** la corrección cubre todos los puntos de entrada que pasan por `Submission`, que son todas
las escrituras de la interfaz. Quedan tres huecos **distintos** de DEF-01:

1. **Reintento tras una respuesta ambigua** (ROB-002). `busy()` evita dos envíos simultáneos, pero no un segundo
   envío **después** de que el primero «falló» por la red habiéndose guardado. Confirmado en E03.
2. **El texto de éxito puede fallar después de guardar** (ROB-008). Si la función que arma el texto de éxito lanza una
   excepción, la operación ya guardada se informa como error (UF02,
   [`submission.ts:24`](../../src/app/shared/submission.ts)).
3. **Sin tiempo límite en el cliente** (ROB-013). Una petición que no responde deja el formulario ocupado (UF03).
   Hoy lo acota el `ProxyTimeout 30` del proxy.

## Área A · Concurrencia de acciones

| Situación                                                               | Resultado                                                                                                                                  | Evidencia               |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| Doble clic, triple clic, Enter más clic                                 | Una petición                                                                                                                               | E01, E02, UF01, INT-039 |
| Enter repetido (envío implícito) mientras hay una petición en curso     | Ignorado por `busy()`; es la misma ruta que `requestSubmit()`                                                                              | E01                     |
| Dos acciones distintas en la misma página (formulario y acción de fila) | Comparten el mismo `submission`: la segunda se ignora mientras la primera sigue                                                            | Estático                |
| Dos pestañas o dos personas                                             | No lo cubre el frontend; depende del servidor (05)                                                                                         | S02–S07                 |
| Callbacks que disparan otra escritura                                   | No se encontraron. Después de `run` sólo se hacen recargas (`reload()`) o `refresh()` en Tutores (ROB-001)                                 | Estático                |
| Solicitudes durante la inicialización                                   | Sólo lecturas (`resource`). Los cuatro `effect()` sólo asignan valores por defecto o copian datos al formulario; ninguno escribe en la API | Estático                |

## Área B · Carreras de lectura y estado local

| Escenario                                                   | Resultado                                                                                                                                                                                  | Evidencia                 |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| La consulta A empieza antes que B y B termina primero       | El servidor responde fuera de orden (S21: pedidas 1-2-3-4-5, completadas 2-1-3-4-5). `resource()` descarta la respuesta superada: el expediente de jugador muestra B aunque A llegue tarde | S21, **E06 esperado**     |
| Cambiar de módulo con una escritura pendiente               | La escritura termina, el registro queda en MariaDB y no hay errores en la consola ni asignaciones sobre un componente destruido                                                            | **E04 esperado**          |
| Cambiar de registro mientras se recarga                     | **Defecto en Tutores**: `refresh()` asigna `editing` sin comprobar que siga siendo el mismo tutor, y al guardar se sobrescribe otro tutor                                                  | **UF05 y UF06 → ROB-001** |
| Una respuesta tardía sobrescribe lo que el usuario escribió | En la edición de jugador y en el perfil del portal, un `effect()` hace `form.setValue(...)` cada vez que el recurso entrega datos                                                          | Estático → ROB-010        |
| «Salir» con una comprobación de sesión en curso             | La respuesta tardía vuelve a marcar la sesión como abierta en la interfaz                                                                                                                  | **UF04 → ROB-007**        |
| Suscripciones sin cancelar                                  | `players.pages.ts:399` (`valueChanges` del propio formulario: se libera con el componente). El `shell` usa `takeUntilDestroyed`. Sin fugas                                                 | Estático, esperado        |

### Detalle de ROB-001 (el hallazgo más grave del frontend)

[`tutors.page.ts:496-500`](../../src/app/features/tutors/tutors.page.ts): después de vincular o desvincular la cuenta
del tutor A, `refresh(A)` espera `service.get(A)` y luego hace `editing.set(A)`. Si en ese intervalo el usuario abrió
al tutor B, el formulario sigue mostrando **los campos de B**, pero `editing()` vuelve a ser **A**. «Guardar» construye
el borrador con `id: this.editing()?.id` (línea 436), así que **escribe los datos y los vínculos de B sobre el
registro de A**.

En la prueba (UF06, sobre la MockDb aislada de Vitest), Marta Díaz (id 3) quedó con el nombre y los hijos de Jorge
Ruiz, y la interfaz respondió «Tutor actualizado.». Las reglas del dominio frenan algunos casos:

- si B es contacto principal de sus hijos, aparece «ya tiene un contacto principal»;
- si A tiene pagos, aparece «hay pagos registrados por este tutor».

No frenan el caso de un tutor **secundario** sin pagos, que es común. La única señal para el usuario es la
confirmación «Mateo Ruiz, Sofía Ruiz quedará sin contacto principal», con nombres que no corresponden a lo que ve en
pantalla.

La **página de expediente** de jugador no tiene este problema porque usa `resource()` con parámetros (E06).
