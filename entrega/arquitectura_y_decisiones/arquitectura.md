# Arquitectura

## Componentes

```mermaid
flowchart LR
  C[Creadora<br/>navegador] -->|sesión por cookie| W
  R[Revisor / aprobador<br/>navegador] -->|enlace personal /r/token| W
  W[Web React + Vite<br/>mesa de luz] -->|HTTP JSON /api| A
  subgraph Servidor Node 24
    A[API Fastify<br/>index.ts] --> S[Servicio<br/>service.ts]
    S --> D[(SQLite<br/>node:sqlite)]
    A --> V[Vistas<br/>view.ts]
    V --> D
    A --> F[Archivos y recortes<br/>files.ts, crops.ts<br/>sharp]
    F --> FS[(data/files)]
  end
  S -.->|mensajes| M[Cola de entrega<br/>.eml en desarrollo]
```

## Responsabilidades y comunicación

| Componente | Responsabilidad | Se comunica con |
|---|---|---|
| Web (`web/`) | Dibujar marcas, mostrar comentarios, decisiones y rondas. No guarda reglas de negocio | API, por HTTP y JSON |
| API (`server/src/index.ts`) | Autenticar (sesión o enlace), validar entradas, traducir errores a códigos HTTP | Servicio, vistas y archivos |
| Servicio (`service.ts`) | Reglas de rondas, numeración de comentarios, cierre, notificaciones | SQLite |
| Vistas (`view.ts`) | Arma lo que cada rol puede ver | SQLite |
| Archivos (`files.ts`, `crops.ts`) | Valida y guarda imágenes y PDF; corta el recorte de cada comentario | Disco, `sharp` |
| SQLite (`db.ts`) | Persistencia con claves foráneas y modo WAL | Solo el servidor |

## Límites y servicios externos

- **Dentro del sistema:** API, base de datos y archivos locales.
- **Fuera del sistema:** correo SMTP (opcional; sin él se escriben archivos `.eml`) y, fuera de este alcance, WhatsApp, Slack y Discord.
- **Sin servicios de pago.** Los modelos de voz y OCR son de código abierto y están fuera del alcance de la entrega.

## Decisión para reducir el acoplamiento y facilitar las pruebas

`server/src/index.ts` arrancaba el puerto y los trabajos periódicos al importarse, lo que impedía probarlo sin abrir un socket. Ahora exporta `app` y, con la variable `VITEST`, no escucha puertos ni lanza trabajos en segundo plano. Las pruebas llaman a `app.inject()` contra el código real y una base SQLite temporal. Ver [ADR-003](adr-003-pruebas-sobre-la-aplicacion-real.md).

## Referencias al código

- Rutas del revisor: `server/src/index.ts`, bloque `/api/r/:token`.
- Rutas de la creadora: `server/src/index.ts`, bloques `/api/reviews`, `/api/items`, `/api/reviewers`.
- Interfaz del revisor: `web/src/pages/Reviewer.tsx`. Tablero y marcas: `web/src/canvas/Stage.tsx`.
- Sistema visual «mesa de luz»: `web/src/styles.css`, bloque final; iconos en `web/src/components/Icons.tsx`.
