import { beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadApp, sentReview, signIn } from './helpers.js';

let app: FastifyInstance;
let cookie: string;
beforeAll(async () => { app = await loadApp(); cookie = await signIn(app, 'creador@example.test'); });

const tokenOf = (r: any) => r.token ?? r.link.split('/').pop();

describe('Defectos encontrados (pruebas de regresión)', () => {
  // DEF-01: un comentario de más de 10 000 caracteres se recortaba en silencio y respondía 200.
  it('DEF-01 un comentario demasiado largo se rechaza con 400 en lugar de recortarse en silencio', async () => {
    const { itemIds, review } = await sentReview(app, cookie, 'Texto largo');
    const pedro = tokenOf(review.reviewers[1]);
    const res = await app.inject({ method: 'PUT', url: `/api/r/${pedro}/comments/draft`, payload: { itemId: itemIds[0], text: 'a'.repeat(10_001), marks: [] } });
    expect(res.statusCode).toBe(400);
    const ok = await app.inject({ method: 'PUT', url: `/api/r/${pedro}/comments/draft`, payload: { itemId: itemIds[0], text: 'a'.repeat(10_000), marks: [] } });
    expect(ok.statusCode).toBe(200);
  });

  // DEF-02: el mismo contacto podía añadirse dos veces como revisor; dos enlaces personales para una misma identidad.
  it('DEF-02 no se puede añadir el mismo contacto dos veces a una revisión (sin distinguir mayúsculas)', async () => {
    const { id } = await sentReview(app, cookie, 'Contacto repetido');
    const dup = await app.inject({ method: 'POST', url: `/api/reviews/${id}/reviewers`, headers: { cookie }, payload: { name: 'Otro Luis', contact: 'LUIS@example.test' } });
    expect(dup.statusCode).toBe(409);
  });
});
