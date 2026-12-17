import sharp from 'sharp';
import type { FastifyInstance } from 'fastify';

export async function loadApp(): Promise<FastifyInstance> {
  return (await import('../src/index.js')).app;
}

export type Api = { app: FastifyInstance; cookie?: string };

/** Signs a creator in through the real development link flow and returns the session cookie. */
export async function signIn(app: FastifyInstance, email: string, name = 'Test Creator') {
  const req = await app.inject({ method: 'POST', url: '/api/auth/request', payload: { email, name } });
  const { devLink } = req.json();
  const verify = await app.inject({ method: 'GET', url: devLink.replace(/^https?:\/\/[^/]+/, '') });
  const sid = verify.cookies.find((c) => c.name === 'sid')?.value;
  if (!sid) throw new Error('no session cookie');
  return `sid=${sid}`;
}

export const png = (color = '#7a3b1d') =>
  sharp({ create: { width: 400, height: 300, channels: 3, background: color } }).png().toBuffer();

/** Multipart upload through app.inject (the same encoding a browser form would send). */
export async function upload(app: FastifyInstance, cookie: string, reviewId: number, files: { name: string; data: Buffer }[]) {
  const fd = new FormData();
  for (const f of files) fd.append('files', new Blob([new Uint8Array(f.data)], { type: 'image/png' }), f.name);
  const res = new Response(fd);
  const payload = Buffer.from(await res.arrayBuffer());
  return app.inject({
    method: 'POST', url: `/api/reviews/${reviewId}/items`, payload,
    headers: { cookie, 'content-type': res.headers.get('content-type')! },
  });
}

/** A sent review with two items and two reviewers (the first one is the Approver). */
export async function sentReview(app: FastifyInstance, cookie: string, title = 'Launch poster review') {
  const { id } = (await app.inject({ method: 'POST', url: '/api/reviews', headers: { cookie }, payload: { title } })).json();
  const up = await upload(app, cookie, id, [{ name: 'Poster.png', data: await png() }, { name: 'Menu.png', data: await png('#1d4f7a') }]);
  const itemIds: number[] = up.json().results.map((r: any) => r.itemId);
  for (const [name, contact] of [['Luis Ortega', 'luis@example.test'], ['Pedro Rojas', 'pedro@example.test']])
    await app.inject({ method: 'POST', url: `/api/reviews/${id}/reviewers`, headers: { cookie }, payload: { name, contact } });
  const send = await app.inject({ method: 'POST', url: `/api/reviews/${id}/send`, headers: { cookie }, payload: { dueAt: Date.now() + 3 * 24 * 3600e3 } });
  const review = (await app.inject({ method: 'GET', url: `/api/reviews/${id}`, headers: { cookie } })).json();
  return { id, itemIds, send, review };
}

export const penMark = (pts: [number, number][]) => ({ tool: 'pen', points: pts.map(([x, y]) => [x, y, 0.5]) });
