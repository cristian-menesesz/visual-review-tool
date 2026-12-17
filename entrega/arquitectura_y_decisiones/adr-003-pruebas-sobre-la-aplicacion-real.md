# ADR-003: Pruebas sobre la aplicación real con SQLite temporal

- **Estado:** aceptada. **Fecha:** 2026-12-17.

## Problema

El backend no tenía pruebas. Las reglas importantes (rondas, decisiones, acceso) dependen de varias tablas y de varias rutas a la vez.

## Alternativas

1. **Simular la base de datos** y probar solo funciones sueltas. Rápido, pero deja sin probar el SQL, las claves foráneas y las rutas.
2. **Levantar el servidor en un puerto y probar con HTTP.** Real, pero lento y frágil por el puerto y los procesos hijos.
3. **Exportar la aplicación Fastify y llamarla con `inject`, con SQLite real en una carpeta temporal por archivo de pruebas.**

## Decisión

Se eligió la alternativa 3. Un archivo de configuración fija `DATA_DIR` a una carpeta temporal antes de cargar el código, y la aplicación se construye en `app.ts` sin abrir puertos; `index.ts` solo escucha cuando no corre bajo Vitest.

## Consecuencias

- Las pruebas atraviesan rutas, reglas y base real, en pocos segundos para todas.
- Cada archivo parte de una base vacía. Las pruebas de un mismo archivo comparten esa base y usan revisiones distintas para no interferir.
- La cobertura mide el código real (V8), sin instrumentación aparte.

## Riesgo aceptado

Las pruebas no cubren concurrencia real entre varios procesos ni el navegador. El flujo de interfaz se verificó a mano y con capturas (carpeta `integracion_y_entrega/evidencias/capturas`).
