# Ficha individual

**Cristian Meneses**

| Campo | Respuesta |
|---|---|
| Nombre y equipo | Cristian Meneses. Equipo: por completar (si el trabajo fue individual, indicar «individual»). Rol técnico asumido: integración de interfaz y backend, pruebas y expediente. Proyecto: Visual Review Tool |
| Aportes propios | 1) Unión del diseño B con el backend en una sola aplicación ejecutable (commit `8c5f6ff`). 2) Suite de 32 pruebas automatizadas con cobertura y umbral de 60 % (commit `af5afa9`). 3) Corrección de DEF-01 y DEF-02 con pruebas de regresión escritas antes de la corrección (mismo commit) |
| Referencias verificables | Repositorio local, etiqueta `v1.0-rc1`; `server/test/*.test.ts`; `entrega/pruebas_y_cobertura/evidencias/defectos-antes-de-corregir.txt`; `entrega/integracion_y_entrega/evidencias/` |
| Decisión técnica | **Problema:** probar un backend de 1 300 líneas de rutas sin pruebas. **Alternativas:** simular la base de datos; levantar el servidor en un puerto; llamar a la aplicación con `inject` sobre SQLite real. **Elección:** la tercera, porque prueba rutas, reglas y SQL reales sin puertos ni procesos (ADR-003) |
| Comprobación personal | Ejecuté `npm run test:cov` y comprobé en el registro que se aprueban 32 pruebas y que la cobertura de sentencias es 62,0 %. Resultado esperado: 32 aprobadas y cobertura sobre 60 %. Resultado observado: el mismo. Evidencia: `entrega/pruebas_y_cobertura/evidencias/ejecucion-pruebas-y-cobertura.txt` |
| Limitación | Los comentarios flotantes del diseño B no se portaron (ADR-002) y no se probó concurrencia entre procesos. Afecta a la experiencia de comentar sobre la obra y a la garantía de rondas con varias instancias |
| IA | Ver «Uso de IA» abajo |

## Uso de IA

- **Modelo:** Claude Sonnet 5.5 (Anthropic), mediante Claude Code.
- **Generación del contenido:** el modelo escribió las pruebas, las correcciones de DEF-01 y DEF-02, la capa de estilos del diseño B y los documentos del expediente. Cada paso se pidió con un objetivo definido y se revisó personalmente antes de usarlo.
- **Consultor externo:** el modelo se usó para contrastar el expediente con los requisitos del enunciado y detectar los que faltaban, como la prueba de fallo, la comprobación negativa de seguridad y el informe de cobertura con alcance justificado.
- **Verificación personal:** las cifras del expediente se compararon con la salida ejecutada de `npm run test:cov` y los criterios, con el enunciado.
