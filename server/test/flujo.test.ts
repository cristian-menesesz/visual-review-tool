import { beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadApp, penMark, sentReview, signIn } from './helpers.js';

let app: FastifyInstance;
let cookie: string;
beforeAll(async () => { app = await loadApp(); cookie = await signIn(app, 'creador@example.test'); });

const reviewerCall = (token: string, method: 'GET' | 'POST' | 'PUT', path: string, payload?: unknown) =>
  app.inject({ method, url: `/api/r/${token}${path}`, payload: payload as any });

describe('Flujo principal: enviar revisión, comentar y decidir', () => {
  // I-01 · RF-01, RF-02, RF-03, RF-04: recorrido completo con base de datos real
  it('A-01 · I-01 la creadora envía; la persona revisora marca y comenta; la aprobadora decide y cierra la ronda', async () => {
    const { id, itemIds, send, review } = await sentReview(app, cookie);
    expect(send.statusCode).toBe(200);
    expect(review.reviewers.map((r: any) => r.role)).toEqual(['approver', 'reviewer']);

    const [approver, pedro] = review.reviewers.map((r: any) => r.token ?? r.link.split('/').pop());

    // la persona revisora abre su enlace personal y ve los dos ítems
    const opened = await reviewerCall(pedro, 'GET', '');
    expect(opened.statusCode).toBe(200);
    expect(opened.json().items).toHaveLength(2);

    // dibuja una marca, escribe el comentario, lo guarda y lo envía
    const draft = await reviewerCall(pedro, 'PUT', '/comments/draft', {
      itemId: itemIds[0], text: 'Subir el botón', marks: [penMark([[0.1, 0.2], [0.4, 0.5]])],
    });
    expect(draft.statusCode).toBe(200);
    const saved = await reviewerCall(pedro, 'POST', `/comments/${draft.json().id}/save`);
    expect(saved.json().number).toBe(1);
    const sent = await reviewerCall(pedro, 'POST', '/send');
    expect(sent.json().sent).toBe(1);

    // la creadora ve el comentario enviado, con el área marcada guardada como datos
    const creatorView = (await app.inject({ method: 'GET', url: `/api/reviews/${id}`, headers: { cookie } })).json();
    const comments = creatorView.items.flatMap((i: any) => i.comments);
    expect(comments).toHaveLength(1);
    expect(comments[0].text).toBe('Subir el botón');

    // la aprobadora aprueba el ítem sin comentarios, pide cambios en el otro y cierra
    expect((await reviewerCall(approver, 'POST', `/items/${itemIds[1]}/decision`, { decision: 'approve' })).statusCode).toBe(200);
    expect((await reviewerCall(approver, 'POST', '/close')).statusCode).toBe(409); // falta decidir el primero
    const draft2 = await reviewerCall(approver, 'PUT', '/comments/draft', { itemId: itemIds[0], text: 'Confirmo el cambio', general: true });
    await reviewerCall(approver, 'POST', `/comments/${draft2.json().id}/save`);
    expect((await reviewerCall(approver, 'POST', `/items/${itemIds[0]}/decision`, { decision: 'changes' })).statusCode).toBe(200);
    expect((await reviewerCall(approver, 'POST', '/close')).statusCode).toBe(200);

    const after = (await app.inject({ method: 'GET', url: `/api/reviews/${id}`, headers: { cookie } })).json();
    expect(after.rounds?.at?.(-1)?.state ?? after.round?.state).toBe('closed');
  });

  // I-02 · RF-01: lo guardado persiste y la creadora solo ve sus propias revisiones
  it('I-02 la lista de revisiones de la creadora incluye la revisión enviada y no la de otra persona', async () => {
    const other = await signIn(app, 'otra@example.test', 'Otra Creadora');
    const mine = (await app.inject({ method: 'GET', url: '/api/reviews', headers: { cookie } })).json();
    const theirs = (await app.inject({ method: 'GET', url: '/api/reviews', headers: { cookie: other } })).json();
    expect(JSON.stringify(mine)).toContain('Launch poster review');
    expect(JSON.stringify(theirs)).not.toContain('Launch poster review');
  });
});
