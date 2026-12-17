# ADR-004: Servidor modular por capas, con la base de datos detrás de un puerto

- **Estado:** aceptada. **Fecha:** 2026-12-17.

## Problema

El servidor concentraba casi todo en `index.ts` (1 357 líneas): rutas de la creadora y del revisor, autenticación, comprobaciones de acceso, manejo de errores y varias reglas de negocio. Una ruta podía escribir en la base sin pasar por las reglas, y no había un lugar único donde cambiar el motor de base de datos. El mismo archivo mezclaba seis responsabilidades, por lo que cualquier cambio tocaba código que no tenía relación con él.

## Alternativas

1. **Dejarlo como estaba.** Sin costo, pero la mezcla de responsabilidades hace caro cada cambio y deja la cobertura sin significado por módulo.
2. **Reescribir con diseño guiado por el dominio** (entidades, agregados y casos de uso para todo). Es el diseño más limpio, pero no cabe en el plazo y arriesga el comportamiento que ya funciona.
3. **Refactorizar sin cambiar el comportamiento**, por capas con una dependencia en un solo sentido, y poner la base de datos detrás de una interfaz (un puerto).

## Decisión

Se eligió la alternativa 3. Las dependencias van siempre hacia adentro:

`routes/` → `http/` (guardas y entradas) → `services/` (casos de uso) → `repos/` (consultas) → `db.ts` → `db/port.ts` (interfaz `Database`) ← `db/sqlite.ts` (adaptador).

| Capa | Carpeta | Puede hacer | No puede hacer |
|---|---|---|---|
| Rutas | `server/src/routes/` | Leer la petición, llamar a un caso de uso, devolver la respuesta | Escribir SQL ni decidir reglas |
| HTTP | `server/src/http/` | Autenticar, comprobar quién puede ver qué, validar entradas, traducir errores | Reglas de rondas |
| Servicios | `server/src/services/` | Reglas y casos de uso (rondas, revisores, cuenta, revisión) | Conocer HTTP |
| Repositorios | `server/src/repos/` | Consultas y escrituras de una tabla o grupo de tablas | Reglas |
| Puerto y adaptador | `server/src/db/` | `port.ts` define lo que la aplicación necesita de una base; `sqlite.ts` lo cumple con `node:sqlite` | Ser usado por rutas |

El arranque queda en `index.ts` (solo escucha y programa tareas) y la construcción de la aplicación en `app.ts`, que las pruebas llaman sin abrir puertos.

Una prueba de regresión (R-01) compara la tabla de rutas con una copia guardada. Si la refactorización cambia, quita o añade una ruta, la prueba falla.

## Consecuencias

- Cambiar el motor de base de datos pasa por un archivo (`db/sqlite.ts`) y la interfaz `Database`. Las consultas que ya están en `repos/` no usan funciones propias de SQLite: se sustituyó `INSERT OR IGNORE` por `ON CONFLICT DO NOTHING` (estándar) y la consulta de columnas pasó al adaptador.
- Las reglas de cuenta, revisión, revisores y rondas se pueden probar y leer sin pasar por HTTP.
- `index.ts` pasó de 1 357 líneas a 29 (solo el arranque). Las rutas quedaron en nueve archivos (unas 850 líneas en total) y los casos de uso y las consultas en `services/` y `repos/`.

## Deuda declarada (no se oculta)

1. **No es un cambio de motor sin trabajo.** El puerto es síncrono, como `node:sqlite`. PostgreSQL exige operaciones asíncronas, y eso obliga a pasar `await` por los repositorios, los servicios y las rutas. Además quedan consultas con sintaxis específica (`COALESCE`, `LIMIT`, `MAX`) que habría que revisar y un esquema que hoy se crea en `db/sqlite.ts`.
2. **SQL fuera de los repositorios.** Siguen con SQL directo: `service.ts`, `view.ts`, `delivery.ts`, `mcp.ts` (fuera del alcance) y, dentro de las rutas, `items`, `reviewerComments`, `reviewerRound` y `threads`, además de los servicios `dateRequests` y `threads` y las guardas de acceso. Pasarlos a `repos/` es mecánico pero extenso.
3. **Cobertura por módulo.** Las rutas todavía no tienen pruebas propias; se cubren por las pruebas de integración sobre la aplicación completa (ADR-003).

**Responsable y criterio de cierre:** Cristian Meneses. La deuda 2 se da por cerrada cuando `grep` de `one(`, `all(`, `run(` e `insert(` solo encuentre archivos de `repos/` y `db/`. La deuda 1 se aborda cuando se decida cambiar de motor, y se mide con una ejecución de `npm run verify` sobre PostgreSQL.

## Relación con otros ADR

Complementa el [ADR-003](adr-003-pruebas-sobre-la-aplicacion-real.md): las pruebas sobre la aplicación real son la red de seguridad que permitió refactorizar sin cambiar el comportamiento.
