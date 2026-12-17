# Visual Review Tool: MVP de revisión visual

Herramienta para que una persona creativa comparta trabajos visuales mediante un enlace personal y reciba comentarios marcados directamente sobre la imagen. La persona revisora no necesita cuenta. La descripción completa del producto está en [docs/producto.md](docs/producto.md).

- **Versión entregada:** etiqueta git `v1.0-rc2`.
- **Alcance del MVP:** ver [entrega/requisitos_y_planificacion/alcance-y-backlog.md](entrega/requisitos_y_planificacion/alcance-y-backlog.md).
- **Expediente técnico:** carpeta [entrega/](entrega/).

## Requisitos

- Node.js 24 o superior (usa `node:sqlite`, incluido en Node).
- npm 10 o superior. No hace falta Docker ni base de datos externa.
- Sistema probado: Windows 11. El flujo de CI corre en Ubuntu.

## Puesta en marcha

```powershell
npm install
npm run dev
```

- Web: http://localhost:5173
- API: http://localhost:3001
- Los datos se guardan en `data/` (base SQLite y archivos subidos). Borrar esa carpeta deja el sistema vacío.

### Variables de entorno

Todas son opcionales y ninguna es un secreto. Sin ellas, el sistema funciona en modo desarrollo: los correos se escriben como archivos `.eml` en `data/mail/` y el enlace de ingreso aparece en pantalla.

| Variable | Uso |
|---|---|
| `PORT` | Puerto de la API (3001 por defecto) |
| `DATA_DIR` | Carpeta de datos (`data/` por defecto) |
| `PUBLIC_URL` | Base de los enlaces dentro de los mensajes |
| `SMTP_URL`, `MAIL_FROM` | Entrega real de correo (opcional) |

### Datos de prueba ficticios

Con la API en marcha, este comando crea una creadora de prueba, una revisión con dos afiches ficticios y dos revisores, y muestra sus enlaces:

```powershell
node scripts/seed-demo.mjs
```

### Comprobación de salud

```powershell
curl http://localhost:3001/api/me
```

Responde `401` con `{"error":"Sign in to continue"}`: la API está activa y exige sesión.

## Pruebas, cobertura y verificación completa

```powershell
npm test            # 33 pruebas
npm run test:cov    # pruebas + cobertura (falla por debajo de 60 %)
npm run verify      # tipos + pruebas + cobertura + compilación del web
```

Cada prueba crea su propia base de datos en una carpeta temporal y la descarta. No depende de datos reales. El informe de cobertura queda en `server/coverage/` y la ejecución de referencia, en [entrega/pruebas_y_cobertura/evidencias/](entrega/pruebas_y_cobertura/evidencias/).

## Flujo principal para comprobar a mano

1. Abrir `http://localhost:5173/login`, escribir un nombre y un correo, y abrir el enlace que aparece en pantalla.
2. Crear una revisión, subir imágenes, añadir dos revisores y enviarla.
3. Abrir el enlace personal del primer revisor, dibujar una marca, escribir el comentario, guardarlo y enviarlo.
4. Abrir el enlace de la persona aprobadora, decidir cada ítem y cerrar la ronda.
5. Excepción: abrir `http://localhost:5173/r/enlace-inventado`. La página responde «This link doesn't work» y no revela ninguna revisión.

## Estructura

| Carpeta | Contenido |
|---|---|
| `server/` | API (Fastify, SQLite) y pruebas en `server/test/` |
| `web/` | Interfaz React (sistema visual «mesa de luz») |
| `scripts/` | Datos de prueba |
| `entrega/` | Expediente técnico |

### Estructura del servidor (`server/src/`)

La dependencia va en un solo sentido, de arriba abajo (ver [ADR-004](entrega/arquitectura_y_decisiones/adr-004-servidor-modular-por-capas.md)):

| Carpeta o archivo | Responsabilidad |
|---|---|
| `index.ts`, `app.ts` | `app.ts` arma la aplicación; `index.ts` la pone a escuchar y programa tareas |
| `routes/` | Un archivo por área (`reviews`, `reviewers`, `items`, `reviewerComments`...): leen la petición, llaman a un caso de uso y responden |
| `http/` | Guardas de acceso (sesión o enlace personal), validación de entradas, errores |
| `services/`, `service.ts` | Casos de uso y reglas de rondas |
| `repos/` | Consultas agrupadas por tabla; es el único lugar con SQL junto con `db/` |
| `db/` | `port.ts` (interfaz `Database`) y `sqlite.ts` (adaptador SQLite con esquema y migraciones) |
| `view.ts` | Datos que ve cada rol |
| `files.ts`, `crops.ts`, `delivery.ts`, `i18n.ts` | Archivos y recortes, entrega de mensajes y traducciones |

