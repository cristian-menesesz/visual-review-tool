# ADR-004: Servidor modular por capas, con la base de datos detrás de un puerto

- **Estado:** aceptada. **Fecha:** 2026-12-17.

## Problema

Las reglas del producto (rondas, decisiones, acceso por enlace personal) dependen de varias tablas y de varias rutas a la vez. El servidor debe poder probarse sin abrir puertos, cada responsabilidad debe tener un solo lugar donde cambiar, y el motor de base de datos no debe quedar repartido por el código.

## Alternativas

1. **Un archivo con rutas, reglas y consultas.** Es lo más corto de escribir, pero mezcla responsabilidades: cualquier cambio toca código sin relación con él y nada impide que una ruta escriba en la base saltándose las reglas.
2. **Diseño guiado por el dominio completo** (entidades, agregados y casos de uso para todo). Es el diseño más limpio, pero su costo no cabe en el plazo de la entrega y exige modelar clases que el producto aún no necesita.
3. **Capas con dependencia en un solo sentido y repositorios sobre un puerto de base de datos.** Separa responsabilidades sin modelar el dominio completo, y deja el motor en un único adaptador.

## Decisión

Se eligió la alternativa 3. Las dependencias van siempre hacia adentro:

`routes/` → `http/` (guardas y entradas) → `services/` (casos de uso) → `repos/` (consultas) → `db.ts` → `db/port.ts` (interfaz `Database`) ← `db/sqlite.ts` (adaptador).

| Capa | Carpeta | Puede hacer | No puede hacer |
|---|---|---|---|
| Rutas | `server/src/routes/` | Leer la petición, llamar a un caso de uso, devolver la respuesta | Escribir SQL ni decidir reglas |
| HTTP | `server/src/http/` | Autenticar, comprobar quién puede ver qué, validar entradas, traducir errores | Reglas de rondas |
| Servicios | `server/src/services/` y `service.ts` | Reglas y casos de uso (cuenta, revisión, revisores, ítems, rondas, hilos, fechas) | Conocer HTTP ni escribir SQL |
| Repositorios | `server/src/repos/` | Consultas y escrituras agrupadas por tabla: `reviews`, `rounds`, `reviewers`, `items`, `versions`, `comments`, `threads`, `decisions`, `clips`... | Contener reglas |
| Puerto y adaptador | `server/src/db/` | `port.ts` define lo que la aplicación necesita de una base; `sqlite.ts` lo cumple con `node:sqlite` (esquema, migraciones, transacciones) | Ser usado por rutas, servicios ni vistas |

La construcción de la aplicación está en `app.ts` y el arranque (escuchar un puerto y programar tareas) en `index.ts`. Las pruebas llaman a `app.ts` sin abrir puertos (ADR-003).

Fuera de `repos/` y `db/` no queda SQL en el servidor. Las sentencias específicas de SQLite (`PRAGMA`, `sqlite_master`) están en el adaptador y los repositorios usan sintaxis estándar, como `ON CONFLICT DO NOTHING`.

La prueba R-01 compara la lista de rutas expuestas (71) con una copia guardada: si una ruta aparece, desaparece o cambia de método, la prueba falla.

## Consecuencias

- Cambiar el motor de base de datos se concentra en `db/sqlite.ts` y en la interfaz `Database`; ninguna ruta, regla ni vista depende de SQLite.
- Las reglas se leen sin pasar por HTTP ni por SQL, y un cambio en una consulta se hace en un solo repositorio.
- `index.ts` tiene 29 líneas. Las rutas están en nueve archivos y los casos de uso, en `services/`.

## Límites declarados

1. **El puerto es síncrono**, como `node:sqlite`. Un motor de red, como PostgreSQL, exige operaciones asíncronas, y eso significa añadir `await` en repositorios, servicios y rutas. El contrato de los repositorios no cambia, pero el trabajo existe.
2. **El esquema y las migraciones** están escritos para SQLite en el adaptador. Otro motor necesita su propio esquema.
3. **No se probó con otro motor.** Las consultas usan SQL estándar en su gran mayoría, pero hay expresiones que habría que revisar en el cambio, como las banderas enteras 0/1 y `LIKE`.
4. **Los parámetros de los repositorios generados para las consultas de servicios y vistas** se tipan como `any`. Los repositorios más usados de las rutas tienen tipos explícitos.
5. **La cobertura por módulo** de las rutas llega por las pruebas de integración sobre la aplicación completa (ADR-003), no por pruebas propias.

**Responsable y criterio:** Cristian Meneses. El límite 1 se da por resuelto cuando `npm run verify` termina en cero con un adaptador de otro motor.

## Relación con otros ADR

Complementa el [ADR-003](adr-003-pruebas-sobre-la-aplicacion-real.md): las pruebas sobre la aplicación real comprueban que las capas cumplen lo mismo que el producto.
