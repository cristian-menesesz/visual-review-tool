import type { FastifyInstance } from 'fastify';
import { all, insert, now, one, run, tx } from '../db.js';
import { RECOVERY_MS, activeGrace, activeReviewers, approverOf, commentEvent, currentRound, dateRequestPayload, giveGrace, liveItems, maybeComplete, openRound, roundItems, undecided } from '../service.js';
import { signoffPdf } from '../signoff.js';
import { homePayload, reviewPayload } from '../view.js';
import { fail } from '../errors.js';
import { creatorFrom, ownReview } from '../http/guards.js';
import { HOUR, num, str } from '../http/input.js';
import { forCreator, markCreatorRead } from '../repos/notifications.js';
import { gracesOfRound } from '../repos/rounds.js';
import { archiveReview, createReview, deleteReview, listDeletedReviews, restoreReview, unarchiveReview, updateReview } from '../services/reviews.js';
import { grantMoreTime, sendReview, startNextRound } from '../services/rounds.js';
import { Ask } from '../services/threads.js';

export function registerReviews(app: FastifyInstance) {
  app.get('/api/reviews', async (req) => homePayload(creatorFrom(req).id));

  app.post('/api/reviews', async (req) => {
    const c = creatorFrom(req);
    return { id: createReview(c.id, str((req.body as any).title).trim()) };
  });

  app.get('/api/reviews/:id', async (req) => {
    const { review, creator } = ownReview(req, (req.params as any).id);
    const payload = reviewPayload(review.id, { kind: 'creator', creatorId: creator.id });
    const notifications = forCreator(review.id);
    const round = currentRound(review.id);
    const grace = round ? activeGrace(round.id) : null;
    const graces = round ? gracesOfRound(round.id).map((g) => ({ givenAt: g.given_at, until: g.until, endedAt: g.ended_at, endReason: g.end_reason })) : [];
    return {
      ...payload, notifications, creator: { name: creator.name }, dateRequests: dateRequestPayload(review.id), graces,
      graceUntil: grace?.until ?? null,
      canGiveMoreTime: review.state === 'active' && round?.state === 'closed' && round.close_reason === 'lock',
    };
  });

  app.patch('/api/reviews/:id', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    const { title, dueAt, vExpectedAt } = req.body as any;
    updateReview(review, { title: title === undefined ? undefined : str(title).trim(), dueAt, vExpectedAt });
    return { ok: true };
  });

  app.post('/api/reviews/:id/archive', async (req) => {
    archiveReview(ownReview(req, (req.params as any).id).review);
    return { ok: true };
  });

  app.post('/api/reviews/:id/unarchive', async (req) => {
    unarchiveReview(ownReview(req, (req.params as any).id).review);
    return { ok: true };
  });

  app.post('/api/reviews/:id/delete', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    return { ok: true, purgeAt: deleteReview(review, str((req.body as any).confirm)) };
  });

  app.get('/api/reviews-deleted', async (req) => listDeletedReviews(creatorFrom(req).id));

  app.post('/api/reviews/:id/restore', async (req) => {
    const c = creatorFrom(req);
    restoreReview(num((req.params as any).id), c.id);
    return { ok: true };
  });

  /* ---------- More time (grace) ---------- */

  app.post('/api/reviews/:id/grace', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    return { ok: true, ...grantMoreTime(review, Number((req.body as any).ms)) };
  });

  /* ---------- Sign-off record ---------- */

  app.get('/api/reviews/:id/signoff.pdf', async (req, reply) => {
    const { review } = ownReview(req, (req.params as any).id);
    const pdf = await signoffPdf(review.id);
    const name = `${review.title.replace(/[^\w\- ]+/g, '').trim() || 'review'} - sign-off.pdf`;
    reply.header('content-type', 'application/pdf').header('content-disposition', `attachment; filename="${name}"`);
    return reply.send(pdf);
  });

  app.post('/api/reviews/:id/send', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    sendReview(review, (req.body as any).dueAt);
    return { ok: true };
  });

  app.post('/api/reviews/:id/rounds', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    return { ok: true, ...startNextRound(review, (req.body as any).dueAt) };
  });

  /* ---------- Notifications ---------- */

  app.post('/api/reviews/:id/notifications/read', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    markCreatorRead(review.id);
    return { ok: true };
  });
}
