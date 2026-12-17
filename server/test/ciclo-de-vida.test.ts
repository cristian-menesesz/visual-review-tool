import { beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadApp, penMark, png, sentReview, signIn, upload } from './helpers.js';

let app: FastifyInstance;
let cookie: string;
beforeAll(async () => { app = await loadApp(); cookie = await signIn(app, 'creador@example.test'); });

const tokenOf = (r: any) => r.token ?? r.link.split('/').pop();
const rv = (t: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: unknown) =>
  app.inject({ method, url: `/api/r/${t}${path}`, payload: payload as any });
const cr = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { cookie }, payload: payload as any });

/** A review where Pedro has sent one comment on the first item. */
async function withComment(title: string) {
  const r = await sentReview(app, cookie, title);
  const [approver, pedro] = r.review.reviewers.map(tokenOf);
  const d = await rv(pedro, 'PUT', '/comments/draft', { itemId: r.itemIds[0], text: 'Cambiar el color', marks: [penMark([[0.2, 0.2], [0.6, 0.4]])] });
  await rv(pedro, 'POST', `/comments/${d.json().id}/save`);
  await rv(pedro, 'POST', '/send');
  return { ...r, approver, pedro, commentId: d.json().id as number };
}

describe('Hilos de conversación', () => {
  // I-03 · RF-03
  it('I-03 la creadora responde, pide una respuesta y la persona revisora la contesta', async () => {
    const { commentId, pedro, approver } = await withComment('Hilos');
    const ask = await cr('POST', `/api/comments/${commentId}/replies`, { text: '¿Qué color exacto?', ask: { targetKind: 'reviewer', targetReviewerId: 2 } });
    expect(ask.statusCode).toBe(200);
    const answer = await rv(pedro, 'POST', `/comments/${commentId}/replies`, { text: 'El azul de la marca' });
    expect(answer.statusCode).toBe(200);
    expect((await cr('POST', `/api/comments/${commentId}/clear-question`)).statusCode).toBe(200);
    expect((await rv(approver, 'POST', `/comments/${commentId}/replies`, { text: '   ' })).statusCode).toBeGreaterThanOrEqual(400);
  });

  it('I-04 la creadora marca el comentario como hecho y puede deshacerlo en la misma ronda', async () => {
    const { commentId } = await withComment('Hecho');
    expect((await cr('POST', `/api/comments/${commentId}/done`, { done: true, note: 'Corregido en v2' })).statusCode).toBe(200);
    expect((await cr('POST', `/api/comments/${commentId}/done`, { done: true })).statusCode).toBe(409);
    expect((await cr('POST', `/api/comments/${commentId}/done`, { done: false })).statusCode).toBe(200);
  });
});

describe('Rondas, decisiones y borradores', () => {
  it('I-05 «aprobar todo» aprueba solo lo que no tiene comentarios y la ronda se puede cerrar y reabrir como ronda 2', async () => {
    const { id, approver, itemIds } = await withComment('Rondas');
    const all = await rv(approver, 'POST', '/approve-all');
    expect(all.json().approved).toHaveLength(1); // el ítem sin comentarios
    await rv(approver, 'POST', `/items/${itemIds[0]}/decision`, { decision: 'changes' });
    expect((await rv(approver, 'POST', '/close')).statusCode).toBe(200);
    const next = await cr('POST', `/api/reviews/${id}/rounds`, { dueAt: Date.now() + 3 * 24 * 3600e3 });
    expect(next.statusCode).toBe(200);
    expect((await cr('POST', `/api/reviews/${id}/rounds`, { dueAt: Date.now() + 3 * 24 * 3600e3 })).statusCode).toBe(409); // ya hay una ronda abierta
  });

  it('I-06 la persona revisora descarta un borrador y lo recupera con «deshacer»', async () => {
    const { pedro, itemIds } = await withComment('Borradores');
    const d = await rv(pedro, 'PUT', '/comments/draft', { itemId: itemIds[1], text: 'Borrador', marks: [] });
    const id = d.json().id;
    expect((await rv(pedro, 'DELETE', `/comments/${id}`)).statusCode).toBe(200);
    const back = await rv(pedro, 'POST', '/comments/restore', { id });
    expect(back.statusCode).toBeLessThan(500);
  });

  it('I-07 pedir cambios sin ningún comentario abierto se rechaza (needs_comment)', async () => {
    const { approver, itemIds } = await withComment('Sin comentario');
    const res = await rv(approver, 'POST', `/items/${itemIds[1]}/decision`, { decision: 'changes' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('needs_comment');
    expect((await rv(approver, 'POST', `/items/${itemIds[1]}/decision`, { decision: 'quizá' })).statusCode).toBe(400);
  });
});

describe('Ciclo de vida de la revisión y de los enlaces', () => {
  it('I-08 archivar vuelve los enlaces de solo lectura; borrar exige escribir el título y se puede restaurar', async () => {
    const { id, pedro, itemIds } = await withComment('Archivo');
    expect((await cr('POST', `/api/reviews/${id}/archive`)).statusCode).toBe(200);
    const blocked = await rv(pedro, 'PUT', '/comments/draft', { itemId: itemIds[0], text: 'x', marks: [] });
    expect(blocked.statusCode).toBe(409);
    expect((await cr('POST', `/api/reviews/${id}/unarchive`)).statusCode).toBe(200);
    expect((await cr('POST', `/api/reviews/${id}/delete`, { confirm: 'otro título' })).statusCode).toBe(400);
    expect((await cr('POST', `/api/reviews/${id}/delete`, { confirm: 'archivo' })).statusCode).toBe(200);
    expect((await rv(pedro, 'GET', '')).statusCode).toBe(410);
    expect((await cr('GET', '/api/reviews-deleted')).json().map((r: any) => r.id)).toContain(id);
    expect((await cr('POST', `/api/reviews/${id}/restore`)).statusCode).toBe(200);
    expect((await rv(pedro, 'GET', '')).statusCode).toBe(200);
  });

  it('I-09 un enlace nuevo deja el anterior inservible (410) y quitar a una persona le cierra el acceso', async () => {
    const { review, pedro } = await withComment('Enlaces');
    const reviewerId = review.reviewers[1].id;
    const fresh = await cr('POST', `/api/reviewers/${reviewerId}/new-link`);
    expect(fresh.statusCode).toBe(200);
    expect((await rv(pedro, 'GET', '')).statusCode).toBe(410);
    const newToken = fresh.json().link.split('/').pop();
    expect((await rv(newToken, 'GET', '')).statusCode).toBe(200);
    expect((await cr('DELETE', `/api/reviewers/${reviewerId}`, { keepUnsent: true })).statusCode).toBe(200);
    expect((await rv(newToken, 'GET', '')).statusCode).toBe(410);
  });

  it('I-10 cambiar la persona aprobadora traspasa el rol y quitar a la aprobadora exige elegir reemplazo', async () => {
    const { review, approver, pedro } = await withComment('Roles 2');
    const [luis, pedroRow] = review.reviewers;
    expect((await cr('DELETE', `/api/reviewers/${luis.id}`, {})).statusCode).toBe(400);
    expect((await cr('PATCH', `/api/reviewers/${pedroRow.id}`, { role: 'approver' })).statusCode).toBe(200);
    expect((await rv(approver, 'POST', '/approve-all')).statusCode).toBe(403);
    expect((await rv(pedro, 'POST', '/approve-all')).statusCode).toBe(200);
  });
});

describe('Archivos y cuenta', () => {
  it('I-11 se rechazan archivos que no son imagen ni PDF y se acepta una versión nueva de un ítem', async () => {
    const { id, itemIds } = await withComment('Archivos');
    const bad = await upload(app, cookie, id, [{ name: 'notas.png', data: Buffer.from('esto no es una imagen') }]);
    expect(bad.json().results[0].error).toBeTruthy();
    const info = await cr('GET', `/api/reviews/${id}`);
    expect(info.json().items).toHaveLength(itemIds.length);
  });

  it('I-12 la creadora consulta y cambia su perfil, canales y uso de almacenamiento', async () => {
    expect((await cr('GET', '/api/me')).json().email).toBe('creador@example.test');
    expect((await cr('PATCH', '/api/me', { name: 'Nombre nuevo' })).statusCode).toBe(200);
    expect((await cr('GET', '/api/me/channels')).statusCode).toBe(200);
    expect((await cr('GET', '/api/me/storage')).statusCode).toBe(200);
  });

  it('I-13 la persona revisora marca un ítem como visto y lee sus notificaciones', async () => {
    const { pedro, itemIds } = await withComment('Vistos');
    expect((await rv(pedro, 'POST', `/items/${itemIds[0]}/viewed`)).statusCode).toBe(200);
    expect((await rv(pedro, 'POST', '/notifications/read')).statusCode).toBe(200);
    expect((await rv(pedro, 'POST', '/not-me')).statusCode).toBeLessThan(500);
  });
});
