# Contratos del API (flujo del MVP)

Formato de error común: `{"error": "<mensaje>"}` con el código HTTP correspondiente. Los mensajes se traducen al idioma del visitante (`x-lang`). Algunos son códigos fijos que la interfaz reconoce: `link_unknown`, `link_replaced`, `removed`, `deleted`, `not_sent`, `needs_comment`.

Autenticación: la creadora usa la cookie `sid` (HttpOnly, SameSite=Lax); el revisor usa el código de su enlace en la ruta.

| Ruta | Entrada y validación | Salida | Errores |
|---|---|---|---|
| `POST /api/auth/request` | `email` con formato válido; `name` opcional | `{ok, devLink}` (el enlace solo en desarrollo) | 400 correo inválido |
| `GET /api/auth/verify?token=` | Código de un solo uso, vigente 1 hora | Cookie `sid` y redirección | Redirige a `/login?expired=1` |
| `POST /api/reviews` | `title` de 1 a 200 caracteres | `{id}` | 401, 400 |
| `POST /api/reviews/:id/items` | Multipart; PNG, JPEG, WebP o PDF; límites de tamaño | `{results:[{name,itemId}|{name,error}]}` | 401, 404 revisión ajena, 409 archivada |
| `POST /api/reviews/:id/reviewers` | `name`; `contact` (correo o teléfono); sin repetir contacto (DEF-02) | `{id}` | 400, 409 contacto repetido |
| `POST /api/reviews/:id/send` | `dueAt` al menos 1 hora adelante; con ítems, revisores y aprobador | `{ok}` | 400, 409 ya enviada |
| `GET /api/r/:token` | Código del enlace | Ítems, comentarios visibles, ronda, personas | 404 `link_unknown`, 410 enlace reemplazado, revisor retirado o revisión borrada, 409 `not_sent` |
| `PUT /api/r/:token/comments/draft` | `itemId` de esa revisión, `text` hasta 10 000 caracteres (DEF-01), `marks` (hasta 50; coordenadas limitadas a 0–1), `general` | `{id}` | 400, 404, 409 ronda cerrada |
| `POST /api/r/:token/comments/:id/save` | Comentario propio con texto, marcas o «general» | `{id, number}` | 400 vacío, 409 ronda cerrada o ya enviado |
| `POST /api/r/:token/send` | Ronda abierta | `{sent, at}` | 409 ronda cerrada |
| `POST /api/r/:token/items/:itemId/decision` | Solo aprobador; `approve`, `small_fixes` o `changes`; los dos últimos exigen un comentario abierto | `{ok, sent}` | 400, 403, 404, 409 `needs_comment` |
| `POST /api/r/:token/close` | Solo aprobador; todos los ítems decididos | `{ok}` | 403, 409 faltan decisiones |
| `POST /api/reviews/:id/rounds` | Ronda cerrada y al menos un ítem sin aprobar; `dueAt` válido | `{ok, late}` | 409 |
| `POST /api/comments/:id/replies` | `text`; `ask` opcional con destinatario válido | `{id}` | 400, 404 |
| `POST /api/comments/:id/done` | `done` verdadero o falso; nota opcional | `{ok}` | 404, 409 |

## Persistencia

SQLite con claves foráneas activas. Las marcas se guardan como datos (listas de puntos con coordenadas relativas 0–1), nunca como imágenes aplanadas. El recorte de cada comentario se genera al guardarlo y se almacena en `data/files`.
