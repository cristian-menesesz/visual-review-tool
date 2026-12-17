# Guion del video (5 a 8 minutos)

Preparar antes: `npm install`, `npm run dev`, `node scripts/seed-demo.mjs` para obtener los enlaces. Grabar la pantalla sin cortes.

| Minuto | Qué mostrar | Qué decir |
|---|---|---|
| 0:00 | Terminal: `git describe --tags` (debe mostrar `v1.0-rc1`) y `npm run dev` | Versión entregada y datos ficticios |
| 0:45 | `http://localhost:5173/login`, ingreso con el enlace en pantalla | La creadora no usa contraseña |
| 1:30 | Crear una revisión, subir dos imágenes, añadir dos revisores y enviar | Cada revisor recibe un enlace personal |
| 2:30 | Abrir el enlace del primer revisor. Dibujar una marca, escribir el comentario, guardar y enviar | Flujo principal (RF-02) |
| 4:00 | Abrir el enlace del aprobador. Decidir y cerrar la ronda | RF-04 |
| 4:45 | Vista de la creadora con el comentario y su área marcada | RF-03 |
| 5:15 | Excepción: abrir `/r/enlace-inventado`; luego intentar comentar en la ronda cerrada (prueba F-01) | La excepción responde sin revelar datos |
| 6:00 | `npm run test:cov`: mostrar 32 pruebas aprobadas y el porcentaje; abrir `server/coverage/index.html` | Informe de cobertura y su ubicación |
| 7:00 | Mostrar `entrega/integracion_y_entrega/evidencias/fallo-controlado.txt` y `recuperacion.txt` | Cómo se reproduce desde el README y dónde queda la evidencia de automatización y recuperación |
