# ADR-001: El enlace personal es la identidad del revisor

- **Estado:** aceptada. **Fecha:** 2026-11 (decisión D9 del producto), verificada en 2026-12.

## Problema

Los clientes de una creadora revisan trabajos de forma ocasional. Pedirles una cuenta añade fricción y reduce las respuestas. Aun así, cada comentario debe poder atribuirse a una persona concreta.

## Alternativas

1. **Cuenta con contraseña para cada revisor.** Identidad fuerte, pero fricción alta.
2. **Inicio de sesión con Google.** Menos fricción, pero obliga a tener cuenta de Google y no resuelve la atribución en todos los casos.
3. **Enlace genérico donde cada persona escribe su nombre.** Sin fricción, pero cualquiera puede hacerse pasar por otra persona.
4. **Enlace personal por revisor, con un código aleatorio de 192 bits.** Sin fricción y con atribución.

## Decisión

Se eligió la alternativa 4. Cada revisor recibe un enlace único `/r/<código>`. El servidor registra cada apertura (hora y dispositivo) y el revisor puede declarar «no soy yo». La creadora puede reemplazar el enlace y el anterior responde 410.

## Consecuencias

- No hay contraseñas de revisores que proteger ni recuperar.
- Quien obtiene el enlace actúa como esa persona. El registro de aperturas permite notarlo.
- Un enlace desconocido responde siempre 404 sin datos de ninguna revisión (prueba S-01).

## Riesgo aceptado

Un enlace reenviado da acceso completo a esa persona. Se acepta porque el costo de ver el trabajo de un cliente es bajo frente a la fricción de una cuenta, y porque la creadora puede reemplazar el enlace al instante. No hay límite de intentos contra la adivinanza; con 192 bits de entropía se considera inviable y se declara como riesgo residual RS-01.
