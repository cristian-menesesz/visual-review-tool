# Riesgos y controles de seguridad

Versión: `v1.0-rc2`. No hay contraseñas, tokens reales ni datos personales en el repositorio: los datos de prueba usan dominios `example.test`.

## Tabla 3. Riesgos y verificación de controles

| ID | Riesgo / activo | Amenaza o causa | Prob. | Impacto | Prioridad | Control aplicado | Prueba | Riesgo residual |
|---|---|---|---|---|---|---|---|---|
| RS-01 | Trabajos y comentarios de un cliente (enlace personal) | Alguien adivina o prueba enlaces de revisor | Baja | Alta | Media | Código aleatorio de 192 bits; un enlace desconocido responde 404 sin datos; el enlace reemplazado responde 410 | S-01, I-09 | No hay límite de intentos por dirección. Un enlace reenviado da acceso; se registra cada apertura y el aprobador o la creadora pueden cambiarlo |
| RS-02 | Revisiones de otras creadoras y de otras revisiones | Acceso a recursos ajenos con una sesión o enlace válido (cambiar el identificador) | Media | Alta | **Alta** | Cada ruta verifica que el recurso pertenezca a la creadora o a la revisión del enlace; respuestas 401/404 | S-02, S-05, S-06, I-02, I-17 | Depende de que cada ruta nueva llame a la guarda de `http/guards.ts`; si una ruta la omite, no hay una segunda barrera |
| RS-03 | Decisiones de aprobación | Un revisor sin rol de aprobador decide o cierra la ronda | Media | Alta | **Alta** | Verificación de rol en las rutas de decisión, cierre, omitir y aprobar todo; responde 403 | S-03, I-10 | El rol lo asigna la creadora; un cambio de rol se notifica pero no pide confirmación al aprobador saliente |
| RS-04 | Integridad de los datos y de la página | Entradas manipuladas: marcas con valores fuera de rango, tipos incorrectos, textos largos o con código | Media | Media | Media | Normalización de marcas a 0–1 y de herramientas conocidas; límites de longitud; el texto se guarda tal cual y se muestra sin interpretarse | S-04, S-07, S-08, DEF-01 | Más de 50 marcas se recortan sin aviso (LIM-01) |

## Controles pertinentes que se demuestran

- **Separación de permisos:** creadora (sesión), revisor (enlace) y aprobador (rol dentro del enlace).
- **Validación de entradas:** correo, longitud del título y del texto, tipo de archivo, marcas.
- **Autorización sobre recursos:** pertenencia de la revisión, el ítem y el comentario.
- **Protección de credenciales:** cookie `sid` HttpOnly y SameSite=Lax (Secure en producción); enlaces de ingreso de un solo uso con vigencia de 1 hora; ningún secreto en el repositorio.

No se añadió autenticación a los revisores: la decisión consciente es el enlace personal (ADR-001).

## Verificaciones ejecutadas

| ID | Condición | Esperado | Observado | Prueba |
|---|---|---|---|---|
| S-01 (negativa) | Se abre el enlace de un revisor que no existe | 404 `link_unknown` sin datos de ninguna revisión | Igual | `fallos-seguridad.test.ts` |
| S-02 (negativa) | Se consulta una revisión sin sesión y con la sesión de otra creadora | 401 y 404 | Igual | `fallos-seguridad.test.ts` |
| S-03 (negativa) | Un revisor sin rol de aprobador decide y cierra | 403 en ambos | Igual | `fallos-seguridad.test.ts` |
| S-04 (negativa) | Correo inválido, comentario vacío, enviar una revisión sin revisores | 400 | Igual | `fallos-seguridad.test.ts` |
| S-05 (negativa) | Un revisor intenta comentar y decidir sobre ítems de otra revisión | 4xx y nada guardado en la otra revisión | Igual | `seguridad-limites.test.ts` |
| S-06 (negativa) | Un revisor intenta guardar o descartar el comentario de otra persona | 4xx y el comentario sigue intacto | Igual | `seguridad-limites.test.ts` |
| S-07 | Marcas con coordenadas −5, 99, NaN, herramienta desconocida y texto con `<img onerror>` | 200; marcas limpias entre 0 y 1; el texto se guarda sin cambios | Igual | `seguridad-limites.test.ts` |
| S-08 | Cuerpos con tipos incorrectos y título de 201 caracteres | 4xx, nunca 500 | Igual | `seguridad-limites.test.ts` |

Ejecución: `npm test`, ver [registro](../pruebas_y_cobertura/evidencias/ejecucion-pruebas-y-cobertura.txt).

## Riesgos residuales que quedan abiertos

1. Sin límite de intentos contra la adivinanza de enlaces.
2. Sin una capa central de autorización: cada ruta repite sus verificaciones.
3. La seguridad del transporte (HTTPS) y de las cookies `Secure` depende del despliegue. No se desplegó en producción.
