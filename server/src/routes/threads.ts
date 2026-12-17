import type { FastifyInstance } from 'fastify';
import { insert, now, one, run } from '../db.js';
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
    if (q?.asker_kind === 'creator') run('UPDATE questions SET cleared_at = ? WHERE id = ?', now(), q.id);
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
      run("UPDATE comments SET status = 'done', done_note = ? WHERE id = ?", str(note).trim() || null, c.id);
      commentEvent(c.id, creator.name, `marked done${c.status === 'fix_list' ? ' (fix list)' : ''}`, round.number);
      if (str(note).trim()) insert('INSERT INTO replies (comment_id, author_kind, text, created_at) VALUES (?,?,?,?)', c.id, 'creator', str(note).trim(), now());
    } else {
      if (c.status !== 'done') fail(409, 'This comment is not marked done');
      const last = one("SELECT event, round_number FROM comment_events WHERE comment_id = ? AND event LIKE 'marked done%' ORDER BY id DESC LIMIT 1", c.id);
      // Undo is possible until the next version is sent: the mark and the undo must be in the same round.
      if (last && last.round_number != null && last.round_number !== round.number) fail(409, 'A new version was sent since; the done mark is final');
      const back = last?.event.includes('fix list') ? 'fix_list' : 'open';
      run('UPDATE comments SET status = ?, done_note = NULL WHERE id = ?', back, c.id);
      commentEvent(c.id, creator.name, 'undid done', round.number);
    }
    maybeComplete(review.id);
    return { ok: true };
  });
}
