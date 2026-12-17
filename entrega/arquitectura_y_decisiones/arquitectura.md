# Arquitectura

## Componentes

```mermaid
flowchart LR
  C[Creadora<br/>navegador] -->|sesión por cookie| W
  R[Revisor / aprobador<br/>navegador] -->|enlace personal /r/token| W
  W[Web React + Vite<br/>mesa de luz] -->|HTTP JSON /api| RT
  subgraph Servidor Node 24
    RT[Rutas<br/>routes/] --> G[Guardas y entradas<br/>http/]
    RT --> SV[Casos de uso<br/>services/]
    SV --> RP[Repositorios<br/>repos/]
    SV --> SR[Reglas de rondas<br/>service.ts]
    RT --> V[Vistas<br/>view.ts]
    SR --> RP
    V --> RP
    RP --> P{{Puerto Database<br/>db/port.ts}}
    P --> AD[(Adaptador SQLite<br/>db/sqlite.ts)]
    RT --> F[Archivos y recortes<br/>files.ts, crops.ts]
    F --> FS[(data/files)]
  end
  SR -.->|mensajes| M[Cola de entrega<br/>.eml en desarrollo]
```

## Responsabilidades y comunicación

La dependencia va en un solo sentido: rutas, guardas, casos de uso, repositorios, puerto. Una capa no importa a las que están por encima de ella. Ver [ADR-004](adr-004-servidor-modular-por-capas.md).

| Componente | Responsabilidad | Se comunica con |
|---|---|---|
| Web (`web/`) | Dibujar marcas, mostrar comentarios, decisiones y rondas. No guarda reglas de negocio | API, por HTTP y JSON |
| Arranque (`index.ts`, `app.ts`) | `app.ts` arma la aplicación; `index.ts` la pone a escuchar y programa tareas | Rutas |
| Rutas (`routes/`) | Leer la petición, llamar al caso de uso y devolver la respuesta. Un archivo por área: `auth`, `account`, `reviews`, `reviewers`, `items`, `threads`, `dateRequests`, `reviewerRound`, `reviewerComments` | Guardas y servicios |
| Guardas y entradas (`http/`) | Autenticar (sesión o enlace), comprobar quién puede ver qué, validar entradas, traducir errores a códigos HTTP | Repositorios de cuentas y revisores |
| Casos de uso (`services/`) | Reglas de cuenta, revisión, revisores, rondas, hilos y fechas | Repositorios y `service.ts` |
| Reglas de rondas (`service.ts`) | Rondas, numeración, cierre, notificaciones | Repositorios |
| Vistas (`view.ts`) | Arma lo que cada rol puede ver | Repositorios |
| Repositorios (`repos/`) | Consultas y escrituras agrupadas por tabla; no tienen reglas. Fuera de `repos/` y `db/` no hay SQL | Puerto de datos |
| Puerto (`db/port.ts`) y adaptador (`db/sqlite.ts`) | La interfaz que necesita la aplicación y su cumplimiento con SQLite (claves foráneas, modo WAL, migraciones) | Solo el servidor |
| Archivos (`files.ts`, `crops.ts`) | Valida y guarda imágenes y PDF; corta el recorte de cada comentario | Disco, `sharp` |

## Límites y servicios externos

- **Dentro del sistema:** API, base de datos y archivos locales.
- **Fuera del sistema:** correo SMTP (opcional; sin él se escriben archivos `.eml`) y, fuera de este alcance, WhatsApp, Slack y Discord.
- **Sin servicios de pago.** Los modelos de voz y OCR son de código abierto y están fuera del alcance de la entrega.

## Decisiones para reducir el acoplamiento

1. **Probar sin abrir puertos.** `app.ts` construye la aplicación y `index.ts` solo la pone a escuchar; con la variable `VITEST` no escucha ni lanza trabajos en segundo plano. Las pruebas llaman a `app.inject()` contra el código real y una base SQLite temporal ([ADR-003](adr-003-pruebas-sobre-la-aplicacion-real.md)).
2. **Capas con dependencia en un solo sentido y base de datos detrás de un puerto** ([ADR-004](adr-004-servidor-modular-por-capas.md)). El ADR declara con honestidad lo que exigiría un cambio de motor: operaciones asíncronas y un esquema propio del nuevo motor.

## Referencias al código

- Rutas del revisor: `server/src/routes/reviewerRound.ts` y `reviewerComments.ts` (prefijo `/api/r/:token`).
- Rutas de la creadora: `server/src/routes/reviews.ts`, `items.ts`, `reviewers.ts`, `threads.ts`, `dateRequests.ts`, `account.ts` y `auth.ts`.
- Casos de uso: `server/src/services/`. Consultas: `server/src/repos/`. Puerto y adaptador: `server/src/db/`.
- Tabla de rutas protegida por la prueba R-01: `server/test/__snapshots__/rutas.txt`.
- Interfaz del revisor: `web/src/pages/Reviewer.tsx`. Tablero y marcas: `web/src/canvas/Stage.tsx`.
- Sistema visual «mesa de luz»: `web/src/styles.css`, bloque final; iconos en `web/src/components/Icons.tsx`.
