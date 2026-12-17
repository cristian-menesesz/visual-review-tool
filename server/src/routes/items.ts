import type { FastifyInstance } from 'fastify';
import { reqLang } from '../http/errors.js';
import { ownItem, ownReview } from '../http/guards.js';
import { str } from '../http/input.js';
import { readUploads } from '../http/uploads.js';
import { fail } from '../errors.js';
import { addItems, discardPendingVersion, removeItem, renameItem, replaceFile, uploadFinal } from '../services/items.js';

export function registerItems(app: FastifyInstance) {
  app.post('/api/reviews/:id/items', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    if (['archived', 'deleted'].includes(review.state)) fail(409, 'This review is archived');
    const uploads = await readUploads(req, review.creator_id);
    return { results: addItems(review, uploads, reqLang(req)) };
  });

  app.patch('/api/items/:id', async (req) => {
    const { item } = ownItem(req, (req.params as any).id);
    renameItem(item, str((req.body as any).title).trim());
    return { ok: true };
  });

  app.delete('/api/items/:id', async (req) => {
    const { item, review } = ownItem(req, (req.params as any).id);
    removeItem(item, review);
    return { ok: true };
  });

  /** Reemplaza el archivo de un ítem: mientras nadie haya comentado, o como versión siguiente entre rondas. */
  app.post('/api/items/:id/versions', async (req) => {
    const { item, review } = ownItem(req, (req.params as any).id);
    const [u] = await readUploads(req, review.creator_id);
    return replaceFile(item, review, u);
  });

  app.delete('/api/items/:id/pending-version', async (req) => {
    discardPendingVersion(ownItem(req, (req.params as any).id).item);
    return { ok: true };
  });

  app.post('/api/items/:id/final', async (req) => {
    const { item, review } = ownItem(req, (req.params as any).id);
    await uploadFinal(item, review, async () => (await readUploads(req, review.creator_id))[0]);
    return { ok: true };
  });
}
