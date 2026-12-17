import type { FastifyInstance } from 'fastify';
import * as comments from '../repos/comments.js';
import * as threads from '../repos/threads.js';
import { commentEvent, currentRound, maybeComplete, openQuestion } from '../service.js';
import { fail } from '../errors.js';
import { commentWithReview, ownReview } from '../http/guards.js';
import { str } from '../http/input.js';
import { addReply } from '../services/threads.js';

export function registerThreads(app: FastifyInstance) {
  app.post('/api/comments/:id/replies', async (req) => {
    const c = commentWithReview((req.params as any).id);
    ownReview(req, c.review_id);
    if (c.state !== 'sent') fail(404, 'Comment not found');
    const { text, ask } = req.body as any;
    const id = addReply(c, { kind: 'creator' }, text, ask);
    return { id };
  });

  app.post('/api/comments/:id/clear-question', async (req) => {
    const c = commentWithReview((req.params as any).id);
    ownReview(req, c.review_id);
    const q = openQuestion(c.id);
    if (q?.asker_kind === 'creator') threads.clearQuestion(q.id);
    return { ok: true };
  });

  app.post('/api/comments/:id/done', async (req) => {
    const c = commentWithReview((req.params as any).id);
    const { review, creator } = ownReview(req, c.review_id);
    if (c.state !== 'sent') fail(404, 'Comment not found');
    if (['archived', 'deleted'].includes(review.state)) fail(409, 'This review is archived');
    const { done, note } = req.body as any;
    const round = currentRound(review.id)!;
    if (done) {
      if (!['open', 'not_yet', 'preferred_earlier', 'fix_list'].includes(c.status)) fail(409, 'This comment is already closed');
      comments.markDone(c.id, str(note).trim() || null);
      commentEvent(c.id, creator.name, `marked done${c.status === 'fix_list' ? ' (fix list)' : ''}`, round.number);
      if (str(note).trim()) threads.insertCreatorNote(c.id, str(note).trim());
    } else {
      if (c.status !== 'done') fail(409, 'This comment is not marked done');
      const last = threads.lastDoneEvent(c.id);
      // Undo is possible until the next version is sent: the mark and the undo must be in the same round.
      if (last && last.round_number != null && last.round_number !== round.number) fail(409, 'A new version was sent since; the done mark is final');
      const back = last?.event.includes('fix list') ? 'fix_list' : 'open';
      comments.setStatusClearingNote(c.id, back);
      commentEvent(c.id, creator.name, 'undid done', round.number);
    }
    maybeComplete(review.id);
    return { ok: true };
  });
}
