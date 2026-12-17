import type { FastifyInstance } from 'fastify';
import { all, insert, now, one, run, tx } from '../db.js';
import { RECOVERY_MS, activeGrace, activeReviewers, approverOf, commentEvent, currentRound, dateRequestPayload, giveGrace, liveItems, maybeComplete, openRound, roundItems, undecided } from '../service.js';
import { signoffPdf } from '../signoff.js';
import { homePayload, reviewPayload } from '../view.js';
import { fail } from '../errors.js';
import { creatorFrom, ownReview } from '../http/guards.js';
import { HOUR, num, str } from '../http/input.js';
import { validDue } from '../services/rounds.js';
import { Ask } from '../services/threads.js';

export function registerReviews(app: FastifyInstance) {
  app.get('/api/reviews', async (req) => homePayload(creatorFrom(req).id));

  app.post('/api/reviews', async (req) => {
    const c = creatorFrom(req);
    const { title } = req.body as any;
    if (!str(title).trim()) fail(400, 'Give the review a title');
    if (str(title).trim().length > 200) fail(400, 'Keep the title under 200 characters');
    const t = now();
    const id = insert('INSERT INTO reviews (creator_id, title, state, draft_due_at, created_at, updated_at) VALUES (?,?,?,?,?,?)',
      c.id, str(title).trim(), 'draft', t + 3 * 24 * HOUR, t, t);
    return { id };
  });

  app.get('/api/reviews/:id', async (req) => {
    const { review, creator } = ownReview(req, (req.params as any).id);
    const payload = reviewPayload(review.id, { kind: 'creator', creatorId: creator.id });
    const notifications = all("SELECT * FROM notifications WHERE review_id = ? AND recipient_kind = 'creator' ORDER BY id DESC LIMIT 100", review.id);
    const round = currentRound(review.id);
    const grace = round ? activeGrace(round.id) : null;
    const graces = round ? all('SELECT * FROM graces WHERE round_id = ? ORDER BY id', round.id).map((g) => ({ givenAt: g.given_at, until: g.until, endedAt: g.ended_at, endReason: g.end_reason })) : [];
    return {
      ...payload, notifications, creator: { name: creator.name }, dateRequests: dateRequestPayload(review.id), graces,
      graceUntil: grace?.until ?? null,
      canGiveMoreTime: review.state === 'active' && round?.state === 'closed' && round.close_reason === 'lock',
    };
  });

  app.patch('/api/reviews/:id', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    const { title, dueAt, vExpectedAt } = req.body as any;
    if (title !== undefined) {
      if (!str(title).trim()) fail(400, 'Give the review a title');
      if (str(title).trim().length > 200) fail(400, 'Keep the title under 200 characters');
      run('UPDATE reviews SET title = ?, updated_at = ? WHERE id = ?', str(title).trim(), now(), review.id);
    }
    if (dueAt !== undefined) {
      if (review.state !== 'draft') fail(409, 'The feedback due date is fixed once the round opens. Ask to move it instead.');
      run('UPDATE reviews SET draft_due_at = ? WHERE id = ?', validDue(dueAt), review.id);
    }
    if (vExpectedAt !== undefined) {
      const round = currentRound(review.id);
      if (round?.state !== 'closed') fail(409, 'The creator sets "v2 expected" once the round is closed');
      if (review.v_expected_at) fail(409, '"v2 expected" is already set');
      if (!(Number.isFinite(Number(vExpectedAt)) && Number(vExpectedAt) > now())) fail(400, 'Pick a date in the future');
      run('UPDATE reviews SET v_expected_at = ? WHERE id = ?', Number(vExpectedAt), review.id);
    }
    return { ok: true };
  });

  app.post('/api/reviews/:id/archive', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    if (review.state === 'draft') fail(409, 'A draft has nothing to archive. Delete it instead');
    if (review.state === 'archived') return { ok: true };
    // No message is sent: links become read-only and show "Closed by {creator}".
    run("UPDATE reviews SET prev_state = state, state = 'archived', updated_at = ? WHERE id = ?", now(), review.id);
    return { ok: true };
  });

  app.post('/api/reviews/:id/unarchive', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    if (review.state !== 'archived') fail(409, 'This review is not archived');
    run('UPDATE reviews SET state = COALESCE(prev_state, ?), prev_state = NULL, updated_at = ? WHERE id = ?', 'active', now(), review.id);
    maybeComplete(review.id);
    return { ok: true };
  });

  app.post('/api/reviews/:id/delete', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    if (str((req.body as any).confirm).trim().toLowerCase() !== review.title.trim().toLowerCase()) fail(400, 'Type the review title exactly to confirm');
    run("UPDATE reviews SET prev_state = state, state = 'deleted', deleted_at = ?, updated_at = ? WHERE id = ?", now(), now(), review.id);
    return { ok: true, purgeAt: now() + RECOVERY_MS };
  });

  app.get('/api/reviews-deleted', async (req) => {
    const c = creatorFrom(req);
    return all("SELECT id, title, deleted_at FROM reviews WHERE creator_id = ? AND state = 'deleted' AND purged_at IS NULL ORDER BY deleted_at DESC", c.id)
      .map((r) => ({ id: r.id, title: r.title, deletedAt: r.deleted_at, purgeAt: r.deleted_at + RECOVERY_MS }));
  });

  app.post('/api/reviews/:id/restore', async (req) => {
    const c = creatorFrom(req);
    const r = one("SELECT * FROM reviews WHERE id = ? AND creator_id = ? AND state = 'deleted' AND purged_at IS NULL", num((req.params as any).id), c.id);
    if (!r) fail(404, 'This review can no longer be restored');
    run('UPDATE reviews SET state = COALESCE(prev_state, ?), prev_state = NULL, deleted_at = NULL, updated_at = ? WHERE id = ?', 'draft', now(), r!.id);
    return { ok: true };
  });

  /* ---------- More time (grace) ---------- */

  app.post('/api/reviews/:id/grace', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    const round = currentRound(review.id);
    if (review.state !== 'active' || !round) fail(409, 'More time can be given only on an active review');
    if (round!.state === 'open') round!.grace_until ? fail(409, "Extra time is already running. It can't be cut short") : fail(409, 'The round is still open');
    if (round!.close_reason !== 'lock') fail(409, 'More time is only for rounds that locked at the due date, not rounds the Approver closed');
    const ms = Number((req.body as any).ms);
    if (!Number.isFinite(ms) || ms < 3600e3 || ms > 7 * 24 * 3600e3) fail(400, 'Choose between 1 hour and 7 days');
    // More time is for people who still owe work: with everyone in and every item decided there is nothing to reopen.
    const owes = activeReviewers(review.id).some((r) => !one('SELECT 1 x FROM reviewer_sends WHERE reviewer_id = ? AND round_id = ? AND automatic = 0', r.id, round!.id));
    const undecidedLeft = roundItems(review.id, round!.number).some((i) => undecided(i.id, round!.number));
    if (!owes && !undecidedLeft) fail(409, 'Everyone has sent and every item has a decision: there is nothing to give more time for');
    const res = giveGrace(review.id, ms);
    return { ok: true, ...res };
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
    if (review.state !== 'draft') fail(409, 'This review was already sent');
    const due = validDue((req.body as any).dueAt);
    if (!liveItems(review.id).length) fail(400, 'Add at least one item');
    if (!activeReviewers(review.id).length) fail(400, 'Add at least one reviewer');
    if (!approverOf(review.id)) fail(400, 'Choose an Approver');
    openRound(review.id, due);
    return { ok: true };
  });

  app.post('/api/reviews/:id/rounds', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    const round = currentRound(review.id);
    if (!round) fail(409, 'Send the review first');
    if (round!.state === 'open') fail(409, 'The current round is still open for feedback');
    if (review.state === 'archived') fail(409, 'This review is archived');
    const due = validDue((req.body as any).dueAt);
    const next = round!.number + 1;
    if (!roundItems(review.id, next).length) fail(409, 'Every item is approved. Add an item to start a new round');
    const t = now();
    const expected = review.v_expected_at;
    tx(() => {
      openRound(review.id, due);
      for (const c of all("SELECT c.id FROM comments c JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND c.state = 'sent' AND c.status IN ('open','not_yet','preferred_earlier','done')", review.id))
        commentEvent(c.id, 'system', 'carried over', next);
    });
    return { ok: true, late: expected ? t > expected : false };
  });

  /* ---------- Notifications ---------- */

  app.post('/api/reviews/:id/notifications/read', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    run("UPDATE notifications SET read_at = ? WHERE review_id = ? AND recipient_kind = 'creator' AND read_at IS NULL", now(), review.id);
    return { ok: true };
  });
}
