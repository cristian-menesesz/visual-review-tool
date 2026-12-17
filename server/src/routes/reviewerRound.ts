import type { FastifyInstance } from 'fastify';
import { now, token, tx } from '../db.js';
import * as comments from '../repos/comments.js';
import * as decisions from '../repos/decisions.js';
import * as itemsRepo from '../repos/items.js';
import * as notifications from '../repos/notifications.js';
import * as reviewersRepo from '../repos/reviewers.js';
import * as reviews from '../repos/reviews.js';
import * as rounds from '../repos/rounds.js';
import * as versions from '../repos/versions.js';
import { T, joinList, tr, trn } from '../i18n.js';
import { Decision, PUBLIC_URL, activeReviewers, closeRound, commentEvent, currentRound, itemApprovedBefore, itemNames, latestDecision, maybeEndGrace, nextNumber, notify, roundItems, sendReviewerComments, undecided } from '../service.js';
import { fail } from '../errors.js';
import { requireOpenRound, reviewerFrom } from '../http/guards.js';
import { num, str } from '../http/input.js';
import { answerDateRequest, createDateRequest } from '../services/dateRequests.js';

export function registerReviewerRound(app: FastifyInstance) {
  app.post('/api/r/:token/send', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    const round = requireOpenRound(review, reviewer);
    const sentBefore = rounds.hasSent(reviewer.id, round.id);
    const titles = comments.titlesWithSavedComments(reviewer.id);
    const n = sendReviewerComments(reviewer.id);
    const everyone = activeReviewers(review.id).every((r) => rounds.hasSent(r.id, round.id));
    const name = reviewer.name;
    notify({
      reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'sent',
      text: (lang) => {
        // Blueprint, "Notifications": who, which items, how many comments ("Marta sent 3 comments on Logo, Poster").
        const items = itemNames(lang, titles);
        const text = sentBefore
          ? trn(lang, n, '{name} sent {n} more comment on {items}', '{name} sent {n} more comments on {items}', { name, items })
          : n === 0
            ? tr(lang, '{name} sent "No changes from me"', { name })
            : trn(lang, n, '{name} sent {n} comment on {items}', '{name} sent {n} comments on {items}', { name, items });
        return everyone && !sentBefore ? `${text}. ${tr(lang, 'All reviewers sent, waiting on Approver decisions.')}` : text;
      },
      link: `${PUBLIC_URL}/reviews/${review.id}`, message: true,
    });
    reviews.touch(review.id);
    maybeEndGrace(review.id);
    return { sent: n, at: now() };
  });

  app.post('/api/r/:token/items/:itemId/decision', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (reviewer.role !== 'approver') fail(403, 'Only the Approver decides');
    const round = requireOpenRound(review, reviewer, 'decide');
    const item = itemsRepo.findLiveIn(num((req.params as any).itemId), review.id);
    if (!item) fail(404, 'Item not found');
    if (itemApprovedBefore(item!.id, round.number)) fail(409, 'This item is already approved');
    const { decision } = req.body as { decision: Decision };
    if (!['approve', 'small_fixes', 'changes'].includes(decision)) fail(400, 'Invalid decision');
    if (decision !== 'approve') {
      const open = comments.countPendingForDecision(item!.id, reviewer.id);
      if (!open) fail(409, 'needs_comment', undefined, { needsComment: true });
    }
    decisions.record(item!.id, round.number, reviewer.id, decision);
    let sent = 0;
    if (decision !== 'approve' && !round.grace_until) sent = sendReviewerComments(reviewer.id, { itemId: item!.id });
    const decisionLabel = { approve: T('Approve'), small_fixes: T('Approve with small fixes'), changes: T('Request changes') }[decision];
    notify({
      reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'decision',
      text: (lang) => tr(lang, '{name}: "{title}" — {decision}', { name: reviewer.name, title: item!.title, decision: tr(lang, decisionLabel) })
        + (sent ? ` (${trn(lang, sent, 'with {n} comment', 'with {n} comments')})` : ''),
    });
    maybeEndGrace(review.id);
    return { ok: true, sent };
  });

  app.post('/api/r/:token/approve-all', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (reviewer.role !== 'approver') fail(403, 'Only the Approver decides');
    const round = requireOpenRound(review, reviewer, 'decide');
    const approved: string[] = [];
    for (const item of roundItems(review.id, round.number)) {
      if (!undecided(item.id, round.number)) continue;
      const open = comments.countUnresolved(item.id);
      if (open) continue;
      decisions.record(item.id, round.number, reviewer.id, 'approve');
      approved.push(item.title);
    }
    if (approved.length)
      notify({
        reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'decision',
        text: (lang) => trn(lang, approved.length, '{name} approved {n} item: {titles}', '{name} approved {n} items: {titles}', { name: reviewer.name, titles: joinList(lang, approved) }),
      });
    maybeEndGrace(review.id);
    return { approved };
  });

  app.post('/api/r/:token/close', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (reviewer.role !== 'approver') fail(403, 'Only the Approver closes the round');
    const round = requireOpenRound(review);
    if (round.grace_until) fail(409, 'The round closes by itself once everyone has sent and every item has a decision');
    const left = roundItems(review.id, round.number).filter((i) => undecided(i.id, round.number));
    if (left.length) fail(409, 'Decide every item first ({n} left)', { n: left.length });
    const { vExpectedAt } = (req.body ?? {}) as any;
    if (vExpectedAt) {
      if (Number(vExpectedAt) <= now()) fail(400, '"v2 expected" must be in the future');
      reviews.setVExpected(review.id, Number(vExpectedAt));
    }
    sendReviewerComments(reviewer.id, {});
    closeRound(review.id, 'approver');
    return { ok: true };
  });

  app.post('/api/r/:token/v-expected', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (reviewer.role !== 'approver') fail(403, 'Only the Approver sets this date');
    requireOpenRound(review);
    const { at } = req.body as any;
    if (at !== null && at !== undefined && !(Number.isFinite(Number(at)) && Number(at) > currentRound(review.id)!.due_at))
      fail(400, 'Pick a date after feedback closes');
    reviews.setVExpectedOrClear(review.id, at == null ? null : Number(at));
    return { ok: true };
  });

  /**
   * The reviewer page reports each item it shows (once per reviewer, item and version), so the creator's
   * replace/remove confirmation can say who already opened it (blueprint, "Heavy actions").
   */
  app.post('/api/r/:token/items/:itemId/viewed', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    const item = itemsRepo.findLiveIn(num((req.params as any).itemId), review.id);
    if (!item) fail(404, 'Item not found');
    const asked = Number((req.body as any)?.versionId);
    const v = Number.isInteger(asked) && asked > 0
      ? versions.findSentOfItem(asked, item!.id)
      : versions.latestSentById(item!.id);
    if (!v) fail(404, 'Item not found');
    reviewersRepo.recordItemView(reviewer.id, item!.id, v!.id);
    return { ok: true };
  });

  /** Reopen an approved item (Approver only, with a reason). */
  app.post('/api/r/:token/items/:itemId/reopen', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (reviewer.role !== 'approver') fail(403, 'Only the Approver can reopen an item');
    if (!['active', 'completed'].includes(review.state)) fail(409, 'This review is closed');
    const item = itemsRepo.findLiveIn(num((req.params as any).itemId), review.id);
    if (!item) fail(404, 'Item not found');
    const reason = str((req.body as any).reason).trim().slice(0, 5000);
    if (!reason) fail(400, 'Give a reason for reopening');
    const round = currentRound(review.id)!;
    const last = latestDecision(item!.id);
    if (!last || !['approve', 'small_fixes'].includes(last.decision)) fail(409, 'This item is not approved');
    const t = now();
    tx(() => {
      decisions.recordReopen(item!.id, round.number, reviewer.id, reason, t);
      // Comments return to their earlier states.
      for (const c of comments.closedByApproval(item!.id)) {
        comments.restorePreviousStatus(c.id);
        commentEvent(c.id, reviewer.name, `reopened by ${reviewer.name}`, round.number);
      }
      if (round.state !== 'open') {
        // Between rounds the item joins the next round, with the reason posted as a general comment.
        const v = versions.latestSent(item!.id)!;
        const cid = comments.insertReopenNote(item!.id, reviewer.id, v.id, round.number, nextNumber(item!.id), `Reopened: ${reason}`, t);
        commentEvent(cid, reviewer.name, `reopened the item`, round.number);
      }
      if (review.state === 'completed') reviews.reactivate(review.id, t);
    });
    notify({ reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'reopened', text: (lang) => tr(lang, '{name} reopened "{title}": "{reason}"', { name: reviewer.name, title: item!.title, reason }), link: `${PUBLIC_URL}/reviews/${review.id}`, message: true });
    return { ok: true };
  });

  /** "Not you?": tells the creator in-app; undo withdraws the notice. */
  app.post('/api/r/:token/not-me', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if ((req.body as any).undo) {
      const n = reviewersRepo.lastNotMe(reviewer.id);
      if (n) {
        reviewersRepo.undoNotMe(n.id);
        if (n.notification_id) notifications.remove(n.notification_id);
      }
      return { ok: true };
    }
    const nid = notify({ reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'not_me', text: (lang) => tr(lang, "Someone opening {name}'s link says they aren't {name}. You may want to send {name} a new link.", { name: reviewer.name }) });
    reviewersRepo.recordNotMe(reviewer.id, nid);
    return { ok: true };
  });

  app.post('/api/r/:token/date-requests', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (reviewer.role !== 'approver') fail(403, 'Only the Approver can ask to move a date');
    return { id: createDateRequest(review, { kind: 'reviewer', reviewer }, req.body) };
  });

  app.post('/api/r/:token/date-requests/:rid', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (reviewer.role !== 'approver') fail(403, 'Only the Approver can answer');
    answerDateRequest(review, { kind: 'reviewer', reviewer }, num((req.params as any).rid), req.body);
    return { ok: true };
  });

  app.post('/api/r/:token/notifications/read', async (req) => {
    const { reviewer } = reviewerFrom(req);
    notifications.markReviewerRead(reviewer.id);
    return { ok: true };
  });
}
