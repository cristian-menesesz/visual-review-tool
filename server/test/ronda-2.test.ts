import { beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadApp, penMark, png, sentReview, signIn } from './helpers.js';

let app: FastifyInstance;
let cookie: string;
beforeAll(async () => { app = await loadApp(); cookie = await signIn(app, 'creador@example.test'); });

const tokenOf = (r: any) => r.token ?? r.link.split('/').pop();
const rv = (t: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: unknown) =>
  app.inject({ method, url: `/api/r/${t}${path}`, payload: payload as any });
const cr = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { cookie }, payload: payload as any });

async function newVersion(itemId: number) {
  const fd = new FormData();
  fd.append('files', new Blob([new Uint8Array(await png('#2a7a3b'))], { type: 'image/png' }), 'v2.png');
  const r = new Response(fd);
  return app.inject({ method: 'POST', url: `/api/items/${itemId}/versions`, payload: Buffer.from(await r.arrayBuffer()), headers: { cookie, 'content-type': r.headers.get('content-type')! } });
}

describe('Segunda ronda: del comentario a la versión corregida', () => {
  // A-01 · aceptación del flujo con excepción/alternativa: la persona aprobadora omite un cambio y la creadora corrige el resto
  it('A-02 ronda 1 con cambios → comentario hecho → versión 2 → ronda 2 donde la autora confirma la corrección', async () => {
    const { id, itemIds, review } = await sentReview(app, cookie, 'Dos rondas');
    const [approver, pedro] = review.reviewers.map(tokenOf);

    const d1 = await rv(pedro, 'PUT', '/comments/draft', { itemId: itemIds[0], text: 'Más contraste', marks: [penMark([[0.1, 0.1], [0.5, 0.4]])] });
    const d2 = await rv(pedro, 'PUT', '/comments/draft', { itemId: itemIds[0], text: 'Cambiar la tipografía', marks: [penMark([[0.2, 0.5], [0.7, 0.8]])] });
    for (const d of [d1, d2]) await rv(pedro, 'POST', `/comments/${d.json().id}/save`);
    await rv(pedro, 'POST', '/send');

    // la aprobadora omite uno de los dos cambios (y puede deshacerlo en la misma ronda)
    const skip = await rv(approver, 'POST', `/comments/${d2.json().id}/skip`, {});
    expect(skip.statusCode).toBe(200);
    expect((await rv(approver, 'POST', `/comments/${d2.json().id}/skip`, { undo: true })).statusCode).toBe(200);
    expect((await rv(pedro, 'POST', `/comments/${d1.json().id}/skip`, {})).statusCode).toBe(403);
    await rv(approver, 'POST', `/comments/${d2.json().id}/skip`, {});

    await rv(approver, 'POST', `/items/${itemIds[0]}/decision`, { decision: 'changes' });
    await rv(approver, 'POST', `/items/${itemIds[1]}/decision`, { decision: 'approve' });
    expect((await rv(approver, 'POST', '/close')).statusCode).toBe(200);

    // la creadora corrige, sube la versión 2 y abre la ronda 2
    expect((await cr('POST', `/api/comments/${d1.json().id}/done`, { done: true })).statusCode).toBe(200);
    expect((await newVersion(itemIds[0])).json().pending).toBe(true);
    expect((await cr('POST', `/api/reviews/${id}/rounds`, { dueAt: Date.now() + 3 * 24 * 3600e3 })).statusCode).toBe(200);

    // en la ronda 2 la autora confirma que el cambio quedó bien; una respuesta inválida se rechaza
    expect((await rv(pedro, 'POST', `/comments/${d1.json().id}/check`, { result: 'quizás' })).statusCode).toBe(400);
    expect((await rv(pedro, 'POST', `/comments/${d1.json().id}/check`, { result: 'fixed' })).statusCode).toBe(200);
    const view = (await rv(pedro, 'GET', '')).json();
    expect(view.round.number).toBe(2);
    expect(view.items.find((i: any) => i.id === itemIds[0]).versions).toHaveLength(2);
  });

  it('I-16 la creadora cambia el nombre de un ítem, lo borra en borrador y la sesión se cierra con logout', async () => {
    const { id } = (await cr('POST', '/api/reviews', { title: 'Borrador con ítems' })).json();
    const fd = new FormData();
    fd.append('files', new Blob([new Uint8Array(await png())], { type: 'image/png' }), 'Uno.png');
    const r = new Response(fd);
    const up = await app.inject({ method: 'POST', url: `/api/reviews/${id}/items`, payload: Buffer.from(await r.arrayBuffer()), headers: { cookie, 'content-type': r.headers.get('content-type')! } });
    const itemId = up.json().results[0].itemId;
    expect((await cr('PATCH', `/api/items/${itemId}`, { title: 'Nombre nuevo' })).statusCode).toBe(200);
    expect((await newVersion(itemId)).json().replaced).toBe(true);
    expect((await cr('DELETE', `/api/items/${itemId}`)).statusCode).toBe(200);
    const other = await signIn(app, 'salida@example.test');
    expect((await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie: other } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: other } })).statusCode).toBe(401);
  });

  it('I-17 el registro de firma (PDF) solo se entrega a la creadora dueña de la revisión', async () => {
    const { id } = await sentReview(app, cookie, 'Firma');
    const own = await cr('GET', `/api/reviews/${id}/signoff.pdf`);
    expect([200, 409]).toContain(own.statusCode);
    const intruder = await signIn(app, 'otra2@example.test');
    expect((await app.inject({ method: 'GET', url: `/api/reviews/${id}/signoff.pdf`, headers: { cookie: intruder } })).statusCode).toBe(404);
  });
});
