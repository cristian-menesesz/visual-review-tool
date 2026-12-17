# Alcance y resultado de cobertura

| Dato | Valor |
|---|---|
| Fecha | 2026-12-17 |
| Herramienta | Vitest 5 con cobertura V8 |
| Comando | `npm run test:cov` (desde la raíz) |
| Versión | etiqueta `v1.0-rc2` |
| Umbral | `statements` ≥ 60 % y `lines` ≥ 60 %; la ejecución falla por debajo |

## Resultado

| Métrica | Valor |
|---|---|
| Sentencias | 63,7 % (1 318 de 2 070) |
| Líneas | 70,4 % (1 144 de 1 625) |
| Funciones | 69,4 % (275 de 396) |
| Ramas | 48,6 % (678 de 1 395) |

El mínimo del enunciado (60 %) se cumple en sentencias y líneas. Las ramas quedan por debajo: muchas son validaciones de entradas poco comunes que no se probaron una por una.

## Código incluido en la medición

`server/src/` con estos archivos, que contienen el flujo de revisión del MVP: `app.ts` e `index.ts` (ensamblado y arranque), `routes/` (rutas), `http/` (guardas y entradas), `services/` (casos de uso), `repos/` (consultas), `db/` y `db.ts` (puerto y adaptador), `service.ts` (reglas de rondas y notificaciones), `view.ts` (lo que ve cada rol), `files.ts`, `crops.ts` e `i18n.ts`.

## Código excluido y justificación

| Archivo | Motivo |
|---|---|
| `speech.ts`, `voice.ts` | Comentarios por voz con el modelo Whisper: fuera del alcance del MVP y requieren descargar modelos de cientos de MB |
| `ocr.ts`, `textjobs.ts`, `render.ts` | Reconocimiento de texto y renderizado de PDF: mismo motivo |
| `delivery.ts` | Canales externos (SMTP, WhatsApp, Slack, Discord): requieren servicios de terceros |
| `mcp.ts` | Servidor MCP: declarado fuera del alcance de esta entrega |
| `signoff.ts` | Generación del PDF de firma: solo se prueba su control de acceso |
| `locales/**` | Tablas de traducción: son datos, no lógica |

La exclusión no se eligió para alcanzar el porcentaje: son módulos que el flujo del MVP no usa. La interfaz web (`web/`) no entra en la medición: se verificó a mano y con capturas.

## Lo que la cobertura no dice

Un porcentaje alto no prueba ausencia de defectos. Las pruebas encontraron dos defectos reales (ver [defectos.md](defectos.md)) y quedan sin probar la concurrencia entre procesos y el navegador.
