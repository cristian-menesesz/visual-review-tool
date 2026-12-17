import type { FastifyInstance } from 'fastify';
import { ownReview } from '../http/guards.js';
import { num } from '../http/input.js';
import { answerDateRequest, createDateRequest } from '../services/dateRequests.js';

export function registerDateRequests(app: FastifyInstance) {
  app.post('/api/reviews/:id/date-requests', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    return { id: createDateRequest(review, { kind: 'creator' }, req.body) };
  });

  app.post('/api/reviews/:id/date-requests/:rid', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    answerDateRequest(review, { kind: 'creator' }, num((req.params as any).rid), req.body);
    return { ok: true };
  });
}
