# Matriz de trazabilidad y ejecución de pruebas

Versión: `v1.0-rc2`. Ejecución: 2026-12-17, `npm test`, 33 pruebas aprobadas, 0 fallidas. Registro: [ejecucion-pruebas-y-cobertura.txt](evidencias/ejecucion-pruebas-y-cobertura.txt).

## Tabla 1. Trazabilidad

| Req. | Historia | Criterio de aceptación | Pruebas | Estado | Evidencia |
|---|---|---|---|---|---|
| RF-01 | HU-01 Como creadora, quiero enviar una revisión con enlaces personales | CA-01: la revisión pasa a activa con ronda 1 abierta; cada revisor tiene enlace propio; la creadora solo ve sus revisiones; no se repite un contacto | A-01/I-01, I-02, DEF-02, S-04 | Aprobado | Registro de pruebas; capturas 08–10 |
| RF-02 | HU-02 Como revisor, quiero marcar y comentar sin cuenta | CA-02: la marca y el texto se guardan tal cual; el comentario sin contenido se rechaza; las marcas se normalizan a 0–1; un texto demasiado largo se rechaza | A-01/I-01, U-02, S-07, S-08, DEF-01 | Aprobado | Capturas 01–05 |
| RF-03 | HU-03 Como creadora, quiero ver el área marcada y responder | CA-03: el comentario enviado llega a la creadora con su área; se puede responder, preguntar y marcar como hecho | A-01/I-01, U-01, I-03, I-04 | Aprobado | Captura 10 |
| RF-04 | HU-04 Como aprobador, quiero decidir cada ítem y cerrar la ronda | CA-04: solo el aprobador decide; pedir cambios exige un comentario abierto; se cierra con todo decidido; la ronda 2 parte de la versión nueva | A-02, I-05, I-07, I-10, S-03 | Aprobado | Capturas 06–07 |
| RF-06 | HU-05 Como creadora, quiero que una ronda cerrada no acepte más comentarios | CA-05: una ronda cerrada o una revisión archivada responde 409 y no guarda nada | F-01, I-08 | Aprobado | Registro de pruebas |
| RF-07 | HU-06 Como creadora, quiero que nadie vea lo que no le corresponde | CA-06: enlace desconocido 404; sin sesión 401; sesión ajena 404; un revisor no actúa sobre otra revisión | S-01, S-02, S-05, S-06 | Aprobado | Captura 11 |

## Tabla 2. Pruebas principales

| ID / tipo | Requisito | Resultado esperado | Resultado observado (2026-12-17) | Registro |
|---|---|---|---|---|
| U-01 unitaria | RF-03 | `unionBox` devuelve el rectángulo que rodea todas las marcas; vacío devuelve nulo | Igual | Sí |
| U-02 unitaria | RF-02 | `hasContent` distingue un comentario vacío de uno con texto, marcas o «general» | Igual | Sí |
| U-03 unitaria | RF-05 | `tr`/`trn` rellenan variables, eligen el plural y usan inglés si falta la traducción | Igual | Sí |
| A-01/I-01 integración y aceptación (ruta normal) | RF-01 a RF-04 | La creadora envía, el revisor marca y comenta, el aprobador decide y cierra; la ronda queda cerrada | Igual | Sí |
| I-05 integración | RF-04 | «Aprobar todo» aprueba solo el ítem sin comentarios; se cierra y se abre la ronda 2; una segunda ronda simultánea responde 409 | Igual | Sí |
| A-02 aceptación (ruta con alternativa) | RF-04 | El aprobador omite un cambio y lo deshace; la creadora marca hecho, sube la versión 2 y abre la ronda 2; la autora confirma | Igual | Sí |
| F-01 fallo | RF-06 | Comentar en una ronda cerrada responde 409 y no guarda nada | Igual | Sí |
| S-01 a S-08 seguridad | RF-07 | Ver [seguridad](../seguridad_y_riesgos/riesgos-y-controles.md) | Igual | Sí |
| R-01 regresión estructural | RNF de mantenibilidad (ADR-004) | La lista de 71 rutas del API coincide con la registrada | Igual; coincide con las rutas del código anterior a la refactorización | Sí |
| DEF-01, DEF-02 regresión | RF-02, RF-01 | Rechazo con 400 y 409 | Fallaban antes de la corrección; aprueban después | [Antes](evidencias/defectos-antes-de-corregir.txt) y después |

Las 33 pruebas son: 3 unitarias (U-01 a U-03), 17 de integración (I-01 a I-17; I-01 sirve además como aceptación A-01), 1 de aceptación con alternativa (A-02), 1 de fallo (F-01), 8 de seguridad (S-01 a S-08) 2 de regresión de defectos y 1 de regresión estructural, R-01, que protege la tabla de rutas durante la refactorización (3+17+1+1+8+2+1 = 33). Algunas pruebas de integración comprueban solo que la respuesta no sea un error de servidor (por ejemplo I-06 y I-13); son comprobaciones débiles y se declaran como tales.

## Qué hace que cada criterio se considere satisfecho

- **A-01 (ruta normal):** el comentario que el revisor guarda y envía aparece en la vista de la creadora con el texto exacto, y la ronda termina cerrada.
- **A-02 (alternativa):** además del cierre, la versión 2 queda asociada al ítem y la ronda 2 queda abierta con el comentario anterior confirmado por su autora.
