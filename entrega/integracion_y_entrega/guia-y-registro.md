# Integración, entrega y recuperación

## Proceso automatizado

- **Comando local:** `npm run verify` ejecuta, en orden, la comprobación de tipos del servidor y del web, las 32 pruebas con cobertura (falla por debajo de 60 %) y la compilación del web.
- **Integración continua:** `.github/workflows/ci.yml` ejecuta `npm ci` y `npm run verify` en cada `push` y `pull_request`, sobre Ubuntu con Node 24, y publica el informe de cobertura como artefacto. El flujo se ejecutó en GitHub Actions: la ejecución [49958083669](https://github.com/cristian-menesesz/visual-review-tool/actions/runs/49958083669) (commit `74a076e`) terminó con éxito en 46 s y publicó el informe de cobertura como artefacto. El commit siguiente solo cambia documentos y vuelve a ejecutar el flujo.
- **Configuración sin secretos:** no se requiere ninguna variable de entorno.

## Ejecución registrada

| Ejecución | Versión | Resultado | Registro |
|---|---|---|---|
| `npm run verify` | `v1.0-rc1` | Tipos sin errores, 32 pruebas aprobadas, cobertura sobre el umbral, web compilado | [verify-ok.txt](evidencias/verify-ok.txt) |

## Versión candidata

Etiqueta git `v1.0-rc1`. Se ejecuta en entorno controlado con `npm install` y `npm run dev` (ver `README.md`). El repositorio es privado y está en GitHub (ver `codigo_o_enlace_repositorio.txt`).

## Fallo controlado y recuperación

| Elemento | Registro |
|---|---|
| Escenario | Un cambio introduce a propósito un error de tipos en `server/src/view.ts` (`const _boom: number = 'no es un número'`) |
| Señal del fallo | `npm run verify` termina con código 2 y el mensaje `error TS2322: Type 'string' is not assignable to type 'number'` |
| Efecto observable | La verificación se detiene en el primer paso: no se ejecutan pruebas ni la compilación |
| Acción ejecutada | Se revierte el cambio con la copia previa del archivo |
| Prueba posterior | `npm run verify` termina con código 0 y 32 pruebas aprobadas |
| Evidencia | [fallo-controlado.txt](evidencias/fallo-controlado.txt) y [recuperacion.txt](evidencias/recuperacion.txt) |
| Limitaciones | Es un fallo de compilación provocado en la máquina del autor. No se simuló una caída del servicio en producción |

## Recuperación de datos

Los datos están en `data/`. Borrar la carpeta y reiniciar deja el sistema vacío; el servidor recrea la base y las carpetas al arrancar. Una revisión borrada por la creadora se conserva 30 días y se restaura con `POST /api/reviews/:id/restore` (prueba I-08).

## Capturas del flujo real (versión `v1.0-rc1`, datos ficticios)

| Captura | Qué muestra |
|---|---|
| [01](evidencias/capturas/01-revisor-abre-su-enlace.png) | El revisor abre su enlace personal, sin cuenta |
| [02](evidencias/capturas/02-revisor-dibuja-una-marca.png) | Dibuja una marca con la herramienta lápiz |
| [03](evidencias/capturas/03-comentario-guardado.png) | Comentario guardado |
| [04](evidencias/capturas/04-resumen-de-envio.png) | Resumen antes de enviar |
| [05](evidencias/capturas/05-comentario-enviado.png) | Comentario enviado |
| [06](evidencias/capturas/06-aprobador-ve-el-comentario.png) | El aprobador ve el comentario y las decisiones |
| [07](evidencias/capturas/07-aprobador-pide-cambios.png) | El aprobador pide cambios |
| [08](evidencias/capturas/08-creadora-inicio-de-sesion.png) | La creadora ingresa por enlace |
| [09](evidencias/capturas/09-creadora-inicio.png) | Pantalla de inicio de la creadora |
| [10](evidencias/capturas/10-creadora-ve-comentarios.png) | La creadora ve el comentario con su marca y el estado «Changes requested» |
| [11](evidencias/capturas/11-excepcion-enlace-invalido.png) | Excepción: un enlace inventado no revela nada |
