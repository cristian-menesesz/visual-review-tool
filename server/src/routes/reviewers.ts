import type { FastifyInstance } from 'fastify';
import { ownReview, ownReviewer } from '../http/guards.js';
import { addReviewer, issueNewLink, removeReviewer, updateReviewer } from '../services/reviewers.js';

export function registerReviewers(app: FastifyInstance) {
  /* ---------- Reviewers ---------- */

  app.post('/api/reviews/:id/reviewers', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    return addReviewer(review, req.body);
  });

  app.patch('/api/reviewers/:id', async (req) => {
    const { reviewer, review, creator } = ownReviewer(req, (req.params as any).id);
    return updateReviewer(reviewer, review, creator, req.body);
  });

  app.delete('/api/reviewers/:id', async (req) => {
    const { reviewer, review } = ownReviewer(req, (req.params as any).id);
    return removeReviewer(reviewer, review, req.body);
  });

  app.post('/api/reviewers/:id/new-link', async (req) => {
    const { reviewer, review, creator } = ownReviewer(req, (req.params as any).id);
    return issueNewLink(reviewer, review, creator);
  });
}
