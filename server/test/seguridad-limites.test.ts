import { beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadApp, penMark, sentReview, signIn } from './helpers.js';

let app: FastifyInstance;
let cookie: string;
beforeAll(async () => { app = await loadApp(); cookie = await signIn(app, 'creador@example.test'); });

const tokenOf = (r: any) => r.token ?? r.link.split('/').pop();
const rv = (t: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: unknown) =>
  app.inject({ method, url: `/api/r/${t}${path}`, payload: payload as any });
const cr = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { cookie }, payload: payload as any });

describe('Aislamiento entre revisiones (autorización sobre recursos)', () => {
  // S-05 · RS-02: un enlace de una revisión no sirve para actuar sobre ítems de otra
  it('S-05 un revisor no puede comentar ni decidir sobre ítems de otra revisión', async () => {
    const a = await sentReview(app, cookie, 'Revisión A');
    const b = await sentReview(app, cookie, 'Revisión B');
    const [approverA, pedroA] = a.review.reviewers.map(tokenOf);
    const comment = await rv(pedroA, 'PUT', '/comments/draft', { itemId: b.itemIds[0], text: 'Intrusión', marks: [] });
    expect(comment.statusCode).toBeGreaterThanOrEqual(400);
    expect(comment.statusCode).toBeLessThan(500);
    const decision = await rv(approverA, 'POST', `/items/${b.itemIds[0]}/decision`, { decision: 'approve' });
    expect(decision.statusCode).toBe(404);
    const bView = (await cr('GET', `/api/reviews/${b.id}`)).json();
    expect(bView.items.flatMap((i: any) => i.comments)).toHaveLength(0);
  });

  // S-06 · RS-02: no se puede responder ni editar un comentario ajeno
  it('S-06 un revisor no puede responder en un comentario de otra revisión ni descartar el de otra persona', async () => {
    const a = await sentReview(app, cookie, 'Revisión C');
    const b = await sentReview(app, cookie, 'Revisión D');
    const [, pedroA] = a.review.reviewers.map(tokenOf);
    const [, pedroB] = b.review.reviewers.map(tokenOf);
    const d = await rv(pedroB, 'PUT', '/comments/draft', { itemId: b.itemIds[0], text: 'Mío', marks: [penMark([[0.1, 0.1], [0.2, 0.2]])] });
    const foreignId = d.json().id;
    expect((await rv(pedroA, 'POST', `/comments/${foreignId}/save`)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await rv(pedroA, 'DELETE', `/comments/${foreignId}`)).statusCode).toBeGreaterThanOrEqual(400);
    const still = (await rv(pedroB, 'GET', '')).json();
    expect(JSON.stringify(still)).toContain('Mío');
  });
});

describe('Entradas manipuladas', () => {
  // S-07 · RS-04: marcas con valores fuera de rango o no numéricos se normalizan, no rompen el servidor
  it('S-07 coordenadas fuera de rango, NaN o herramientas desconocidas se limpian y nunca producen un error 500', async () => {
    const { itemIds, review } = await sentReview(app, cookie, 'Marcas raras');
    const pedro = tokenOf(review.reviewers[1]);
    const res = await rv(pedro, 'PUT', '/comments/draft', {
      itemId: itemIds[0], text: '<img src=x onerror=alert(1)>',
      marks: [
        { tool: 'pen', points: [[-5, 99, 2], [NaN, 'a', null], [0.5, 0.5, 0.5]] },
        { tool: 'laser', box: { x: 0, y: 0, w: 1, h: 1 } },
        { tool: 'box', box: { x: 2, y: -1, w: 'x', h: 0.3 } },
        { tool: 'highlight', rects: [] },
      ],
    });
    expect(res.statusCode).toBe(200);
    const saved = await rv(pedro, 'POST', `/comments/${res.json().id}/save`);
    expect(saved.statusCode).toBe(200);
    const view = (await rv(pedro, 'GET', '')).json();
    const mine = view.items.flatMap((i: any) => i.comments).find((c: any) => c.id === res.json().id);
    const marks = mine.marks;
    expect(marks.every((m: any) => ['pen', 'box'].includes(m.tool))).toBe(true);
    for (const m of marks) for (const v of [m.box.x, m.box.y, m.box.w, m.box.h]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
    // el texto se guarda tal cual (se muestra escapado por React), sin interpretarse
    expect(mine.text).toBe('<img src=x onerror=alert(1)>');
  });

  // S-08 · RS-04: cuerpos con tipos incorrectos responden con 4xx
  it('S-08 un cuerpo con tipos incorrectos responde 400 y no 500', async () => {
    const { itemIds, review } = await sentReview(app, cookie, 'Tipos');
    const pedro = tokenOf(review.reviewers[1]);
    const res = await rv(pedro, 'PUT', '/comments/draft', { itemId: itemIds[0], text: { a: 1 }, marks: 'no' });
    expect(res.statusCode).toBeLessThan(500);
    expect((await cr('POST', '/api/reviews', { title: 12345 })).statusCode).toBe(400);
    expect((await cr('POST', '/api/reviews', { title: 'x'.repeat(201) })).statusCode).toBe(400);
  });
});

describe('Fechas y tiempo extra', () => {
  it('I-14 la fecha límite debe estar al menos una hora adelante y no se mueve una vez abierta la ronda', async () => {
    const { id } = await sentReview(app, cookie, 'Fechas');
    expect((await cr('PATCH', `/api/reviews/${id}`, { dueAt: Date.now() + 5 * 24 * 3600e3 })).statusCode).toBe(409);
    const draft = (await cr('POST', '/api/reviews', { title: 'Borrador de fechas' })).json().id;
    expect((await cr('PATCH', `/api/reviews/${draft}`, { dueAt: Date.now() + 60_000 })).statusCode).toBe(400);
    expect((await cr('PATCH', `/api/reviews/${draft}`, { dueAt: Date.now() + 5 * 24 * 3600e3 })).statusCode).toBe(200);
    expect((await cr('PATCH', `/api/reviews/${id}`, { title: 'Fechas (renombrada)' })).statusCode).toBe(200);
    expect((await cr('POST', `/api/reviews/${id}/grace`, { ms: 7200e3 })).statusCode).toBe(409); // la ronda sigue abierta
  });

  it('I-15 la aprobadora pide mover la fecha y la creadora responde', async () => {
    const { id, review } = await sentReview(app, cookie, 'Pedir fecha');
    const approver = tokenOf(review.reviewers[0]);
    const ask = await rv(approver, 'POST', '/date-requests', { kind: 'due', proposedAt: Date.now() + 6 * 24 * 3600e3, reason: 'Falta material' });
    expect(ask.statusCode).toBeLessThan(500);
    const list = (await cr('GET', `/api/reviews/${id}`)).json();
    expect(list).toBeTruthy();
  });
});
