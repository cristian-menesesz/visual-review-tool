# ADR-002: Comentarios en un panel lateral

- **Estado:** aceptada. **Fecha:** 2026-12-16.

## Problema

La pantalla de revisión debe mostrar el comentario junto a la marca que lo origina sin tapar la obra. Se evaluó colocar los comentarios como tarjetas flotantes sobre el lienzo, junto a cada marca, frente a una lista en un panel lateral.

## Alternativas

1. **Tarjetas flotantes sobre el lienzo.** El comentario queda pegado a su marca, pero las tarjetas cubren la obra y las marcas de otras personas al zoom normal. Con varios comentarios se superponen.
2. **Panel lateral con lista de comentarios.** El lienzo queda libre. Cada comentario resalta su marca al pasar el cursor y al seleccionarlo; la lista ordena los comentarios por número.
3. **Ventana emergente al seleccionar una marca.** Libera el lienzo, pero oculta el resto de los comentarios y no sirve en pantallas pequeñas.

## Decisión

Se eligió la alternativa 2. La interfaz usa el sistema visual «mesa de luz»: tipografía Geist, fondo cálido con rejilla de puntos, barra de herramientas vertical flotante, pestañas de ítems en la barra superior y botones en forma de píldora. Los iconos de las herramientas son SVG de trazo uniforme.

## Consecuencias

- El lienzo no se cubre al comentar, y el vínculo lista–lienzo (resaltado al pasar el cursor) deja claro a qué marca se refiere cada comentario.
- El estilo vive en un bloque al final de `web/src/styles.css`, con los mismos nombres de clase que el resto de la interfaz.
- En pantallas estrechas el panel pasa a una hoja inferior.

## Riesgo aceptado

Algunas pantallas secundarias (ajustes y configuración de la revisión) conservan dimensiones más sobrias y pueden no ajustarse del todo al sistema visual. No afectan al flujo principal.
