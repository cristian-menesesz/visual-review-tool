# Hallazgos y defectos

Versión de partida: `a64dfed` y `2de885c` (estado previo a las pruebas). Corrección: `e7a280c`.

| ID | Hallazgo | Reproducibilidad | Gravedad | Estado | Acción |
|---|---|---|---|---|---|
| DEF-01 | Un comentario de más de 10 000 caracteres se recortaba en silencio y el servidor respondía 200. Contradice la regla del producto «nada de lo que una persona escribió se pierde sin avisar» | Siempre: `PUT /api/r/:token/comments/draft` con 10 001 caracteres | Media | Corregido | El servidor responde 400 «Keep the comment under 10000 characters». Prueba `DEF-01` |
| DEF-02 | Se podía añadir dos veces el mismo contacto, incluso con otras mayúsculas. Había dos enlaces personales para una misma persona y la atribución quedaba ambigua | Siempre: añadir `luis@example.test` y `LUIS@example.test` | Media | Corregido | El servidor responde 409. Prueba `DEF-02` |
| LIM-01 | Más de 50 marcas en un comentario se recortan a 50 sin aviso | Siempre | Baja | Abierto | Pendiente: rechazar o avisar en la interfaz. La interfaz no permite fácilmente crear tantas marcas |
| LIM-02 | Decidir dos veces el mismo ítem aprobado en la misma ronda responde 200 las dos veces | Siempre | Baja | Abierto | Sin efecto visible; se registran dos decisiones y la última prevalece. Pendiente de revisar |

Evidencia de DEF-01 y DEF-02: la prueba falló antes de la corrección ([registro](evidencias/defectos-antes-de-corregir.txt)) y aprobó después ([registro](evidencias/ejecucion-pruebas-y-cobertura.txt)).

## Cómo se encontraron

Un sondeo con entradas límite (texto largo, contacto repetido, decisión doble, muchas marcas) sobre el API real. Ninguna de las 27 pruebas anteriores detectaba estos casos, por eso las pruebas se escribieron primero, se vieron fallar y luego se corrigió el código.
