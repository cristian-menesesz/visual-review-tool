# Alcance, backlog y decisiones

## Producto

**Visual Review Tool.** Una creadora comparte trabajos visuales (imágenes y PDF) con clientes mediante un enlace personal. Los clientes marcan sobre la imagen lo que quieren cambiar y lo explican. La creadora responde y envía versiones nuevas por rondas.

**Usuarios.** Creadora (tiene cuenta), revisor (solo enlace) y aprobador (revisor con poder de decisión).

## Alcance del MVP entregado

Incluido: el ciclo completo de una ronda de revisión.

| ID | Requisito | Prioridad | Estado final |
|---|---|---|---|
| RF-01 | La creadora ingresa por enlace al correo, crea una revisión con ítems y revisores, y la envía | Alta | Completo |
| RF-02 | El revisor abre su enlace personal, marca sobre la imagen, escribe el comentario, lo guarda y lo envía | Alta | Completo |
| RF-03 | La creadora ve cada comentario con su área marcada, responde en hilos y lo marca como hecho | Alta | Completo |
| RF-04 | El aprobador decide cada ítem y cierra la ronda; la creadora sube una versión y abre la ronda 2 | Alta | Completo |
| RF-05 | Los mensajes salen en el idioma y la zona horaria del destinatario (6 idiomas) | Media | Completo |
| RF-06 | Una ronda cerrada no admite comentarios nuevos | Alta | Completo |
| RF-07 | Acceso controlado: cada enlace y cada sesión ve solo lo suyo | Alta | Completo |

Fuera del alcance de esta entrega (existen en el código, pero no se verifican ni se muestran):

- Comentarios por voz con transcripción automática (modelo Whisper).
- Reconocimiento de texto en imágenes (OCR) para resaltar palabras.
- Entrega por WhatsApp, Slack y Discord. El correo se escribe como archivo en desarrollo.
- Servidor MCP para agentes externos. Se declara fuera del alcance: no interviene en el flujo central.
- Archivo final de aprobación y prórrogas de plazo: solo se prueba que se rechacen fuera de turno. El registro de firma en PDF se prueba únicamente por su control de acceso (I-17).

## Diferencias entre lo planificado y lo entregado

- El plan original proponía comentarios flotantes junto a cada marca. Al revisarlos se vio que las tarjetas tapan la obra. Se entregó un panel lateral de comentarios. Ver ADR-002.
- El plan no incluía pruebas automatizadas del servidor. Se añadieron 33, con informe de cobertura, y salieron dos defectos que se corrigieron (DEF-01 y DEF-02).

## Bitácora de decisiones y cambios

| Fecha | Decisión o cambio | Responsable | Motivo | Efecto en el proyecto |
|---|---|---|---|---|
| 2026-12-16 | Comentarios en panel lateral y no flotantes | Cristian Meneses | Las tarjetas flotantes tapan la obra | Ver ADR-002 |
| 2026-12-16 | Dejar el servidor MCP fuera del alcance | Cristian Meneses | No interviene en el flujo central; evitar más complejidad | No se escribe ficha de IA de agente; se declara la exclusión |
| 2026-12-17 | Exportar la aplicación para pruebas (`export { app }`) y no escuchar puertos en modo prueba | Cristian Meneses | Probar el API real con `inject` sin abrir puertos | Cambio de cuatro líneas en `server/src/index.ts`; reduce el acoplamiento con el arranque |
| 2026-12-17 | Separar el servidor en capas (rutas, guardas, servicios, repositorios) y poner la base de datos detrás de un puerto | Cristian Meneses | Un archivo de 1 357 líneas mezclaba seis responsabilidades y no había un único punto para cambiar el motor de base de datos | Ver ADR-004; versión `v1.0-rc2`; la prueba R-01 protege la tabla de rutas |
| 2026-12-17 | Rechazar comentarios de más de 10 000 caracteres y contactos repetidos | Cristian Meneses | Defectos DEF-01 y DEF-02 | Dos reglas nuevas en el API, con pruebas de regresión |

## Cinco cadenas de trazabilidad

Ver [matriz de trazabilidad](../pruebas_y_cobertura/matriz-trazabilidad.md).
