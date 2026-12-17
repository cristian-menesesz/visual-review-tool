# ADR-002: Diseño B con panel lateral de comentarios

- **Estado:** aceptada. **Fecha:** 2026-12-16.

## Problema

Había dos productos separados: un backend completo con una interfaz funcional, y un prototipo de interfaz (diseño B, «mesa de luz») sin conexión al API. Había que entregar uno solo. El diseño B proponía además comentarios flotantes sobre el lienzo, junto a cada marca.

## Alternativas

1. **Reescribir la interfaz sobre el prototipo B.** Mejor fidelidad visual, pero se pierden las funciones ya conectadas al API (rondas, decisiones, hilos, comparación de versiones) y el costo es alto.
2. **Mantener la interfaz del backend sin cambios.** Sin riesgo, pero se descarta el trabajo de diseño.
3. **Portar la identidad visual del diseño B a la interfaz existente, conservando el panel lateral.**

## Decisión

Se eligió la alternativa 3. Se aplicaron los tokens de B (Geist, colores, radios, sombras), el tablero con rejilla de puntos, la barra de herramientas vertical flotante y las pestañas de ítems en la barra superior. No se portaron los comentarios flotantes: la revisión del prototipo mostró que cubren la obra y sus propias marcas al zoom normal.

## Consecuencias

- Una sola aplicación ejecutable, con todas las funciones conectadas.
- La interfaz usa las mismas clases CSS; la capa B se añade al final de `web/src/styles.css`. Revertirla es borrar ese bloque.
- Los comentarios siguen en el panel lateral, con el vínculo lista–lienzo que ya existía.

## Riesgo aceptado

Algunas pantallas secundarias (creadora, ajustes) conservan sus dimensiones anteriores y pueden no ajustarse del todo a B. No afectan al flujo principal.
