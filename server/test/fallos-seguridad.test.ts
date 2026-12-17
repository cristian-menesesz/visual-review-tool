import { beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadApp, penMark, sentReview, signIn } from './helpers.js';

let app: FastifyInstance;
let cookie: string;
beforeAll(async () => { app = await loadApp(); cookie = await signIn(app, 'creador@example.test'); });

const call = (token: string, method: 'GET' | 'POST' | 'PUT', path: string, payload?: unknown) =>
  app.inject({ method, url: `/api/r/${token}${path}`, payload: payload as any });
const tokenOf = (r: any) => r.token ?? r.link.split('/').pop();

describe('Condición excepcional: ronda cerrada', () => {
  // F-01 · RF-06: nada se guarda en una ronda cerrada
  it('F-01 una ronda cerrada rechaza comentarios nuevos con 409 y no guarda nada', async () => {
    const { id, itemIds, review } = await sentReview(app, cookie, 'Ronda cerrada');
    const [approver, pedro] = review.reviewers.map(tokenOf);
    await call(approver, 'POST', `/items/${itemIds[0]}/decision`, { decision: 'approve' });
    await call(approver, 'POST', `/items/${itemIds[1]}/decision`, { decision: 'approve' });
    expect((await call(approver, 'POST', '/close')).statusCode).toBe(200);

    const late = await call(pedro, 'PUT', '/comments/draft', { itemId: itemIds[0], text: 'Tarde', marks: [penMark([[0.1, 0.1], [0.2, 0.2]])] });
    expect(late.statusCode).toBe(409);
    expect(late.json().error).toMatch(/closed|complete/i);
    const creatorView = (await app.inject({ method: 'GET', url: `/api/reviews/${id}`, headers: { cookie } })).json();
    expect(creatorView.items.flatMap((i: any) => i.comments)).toHaveLength(0);
  });
});

describe('Seguridad: acceso y validación', () => {
  // S-01 · RS-01: un enlace desconocido no revela nada
  it('S-01 un enlace de revisor desconocido responde 404 sin datos de ninguna revisión', async () => {
    const res = await call('enlace-inventado', 'GET', '');
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'link_unknown' });
  });

  // S-02 · RS-02: sin sesión no hay acceso a la parte de la creadora; con otra sesión tampoco a revisiones ajenas
  it('S-02 sin sesión responde 401 y con la sesión de otra creadora responde 404', async () => {
    const { id } = await sentReview(app, cookie, 'Privada');
    expect((await app.inject({ method: 'GET', url: `/api/reviews/${id}` })).statusCode).toBe(401);
    const intruder = await signIn(app, 'intrusa@example.test', 'Intrusa');
    expect((await app.inject({ method: 'GET', url: `/api/reviews/${id}`, headers: { cookie: intruder } })).statusCode).toBe(404);
  });

  // S-03 · RS-03: solo la persona aprobadora decide
  it('S-03 una persona revisora que no es aprobadora no puede decidir ni cerrar (403)', async () => {
    const { itemIds, review } = await sentReview(app, cookie, 'Roles');
    const pedro = tokenOf(review.reviewers[1]);
    expect((await call(pedro, 'POST', `/items/${itemIds[0]}/decision`, { decision: 'approve' })).statusCode).toBe(403);
    expect((await call(pedro, 'POST', '/close')).statusCode).toBe(403);
  });

  // S-04 · RS-04: entradas inválidas rechazadas
  it('S-04 se rechazan un correo inválido, un comentario vacío y una revisión sin revisores', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/auth/request', payload: { email: 'no-es-correo' } })).statusCode).toBe(400);
    const { itemIds, review } = await sentReview(app, cookie, 'Validación');
    const pedro = tokenOf(review.reviewers[1]);
    const empty = await call(pedro, 'PUT', '/comments/draft', { itemId: itemIds[0], text: '', marks: [] });
    const save = await call(pedro, 'POST', `/comments/${empty.json().id}/save`);
    expect(save.statusCode).toBe(400);
    const { id } = (await app.inject({ method: 'POST', url: '/api/reviews', headers: { cookie }, payload: { title: 'Sin nada' } })).json();
    expect((await app.inject({ method: 'POST', url: `/api/reviews/${id}/send`, headers: { cookie }, payload: { dueAt: Date.now() + 3 * 24 * 3600e3 } })).statusCode).toBe(400);
  });
});
