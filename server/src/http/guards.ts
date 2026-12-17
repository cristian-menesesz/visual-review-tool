import type { FastifyRequest } from 'fastify';
import { now, one, token, run } from '../db.js';
import { LIMITS } from '../files.js';
import { creatorOf, currentRound, getReview, itemApprovedBefore, roundAccess } from '../service.js';
import { fail } from '../errors.js';
import { findByToken, findReviewer, reviewOfReplacedToken } from '../repos/reviewers.js';
import { findCreatorById, findLiveSession, setTimeZone } from '../repos/accounts.js';
import * as comments from '../repos/comments.js';
import { findLive, findLiveIn } from '../repos/items.js';
import * as versions from '../repos/versions.js';
import { num } from './input.js';

/* ======================= Creator auth ======================= */

export function creatorFrom(req: FastifyRequest) {
  const sid = req.cookies.sid;
  if (!sid) fail(401, 'Sign in to continue');
  const s = findLiveSession(sid!);
  if (!s) fail(401, 'Your session ended. Sign in again');
  const c = findCreatorById(s!.creator_id)!;
  rememberTz(req, 'creators', c);
  return c;
}

/* ======================= Creator: reviews ======================= */

export function ownReview(req: FastifyRequest, id: any) {
  const c = creatorFrom(req);
  const r = getReview(num(id));
  if (!r || r.creator_id !== c.id || r.state === 'deleted') fail(404, 'Review not found');
  return { creator: c, review: r! };
}

export function ownItem(req: FastifyRequest, itemId: any) {
  const item = findLive(num(itemId));
  if (!item) fail(404, 'Item not found');
  const { review, creator } = ownReview(req, item!.review_id);
  return { item: item!, review, creator };
}

export function ownReviewer(req: FastifyRequest, id: any) {
  const r = findReviewer(num(id));
  if (!r) fail(404, 'Reviewer not found');
  const { review, creator } = ownReview(req, r!.review_id);
  return { reviewer: r!, review, creator };
}

/* ---------- Threads (creator) ---------- */

export function commentWithReview(id: any) {
  const c = comments.findWithReview(num(id));
  if (!c) fail(404, 'Comment not found');
  return c!;
}

/* ======================= Reviewer (personal link) ======================= */

export function reviewerFrom(req: FastifyRequest) {
  const t = (req.params as any).token;
  const r = findByToken(t);
  // Pages for a link that no longer works still say which review it was and who sent it.
  const about = (reviewId: number) => ({ reviewTitle: getReview(reviewId)?.title, creatorName: creatorOf(reviewId).name });
  if (!r) {
    const old = reviewOfReplacedToken(t);
    if (old) fail(410, 'link_replaced', undefined, about(old.review_id));
    fail(404, 'link_unknown');
  }
  if (r!.removed_at) fail(410, 'removed', undefined, about(r!.review_id));
  rememberTz(req, 'reviewers', r);
  const review = getReview(r!.review_id)!;
  if (review.state === 'deleted') fail(410, 'deleted', undefined, about(review.id));
  return { reviewer: r!, review };
}

/** Writing (comments, marks, decisions) needs an open round; threads stay open while the review is active. */
export function requireOpenRound(review: any, reviewer?: any, need: 'comment' | 'decide' = 'comment') {
  if (review.state !== 'active') review.state === 'archived' ? fail(409, 'Closed by {name}', { name: creatorOf(review.id).name }) : fail(409, 'This review is complete');
  const round = currentRound(review.id);
  if (round?.state !== 'open') fail(409, 'Feedback is closed for this round. You can still reply in threads.');
  // During extra time, only the people it was given to can work.
  if (reviewer && round!.grace_until) {
    const access = roundAccess(reviewer, round);
    if (!access[need]) fail(409, 'Feedback is closed for this round. You can still reply in threads.');
  }
  return round!;
}

export function ownComment(reviewer: any, id: any) {
  const c = comments.findOfReviewer(num(id), reviewer.id);
  if (!c) fail(404, 'Comment not found');
  return c!;
}

/** Where a new comment may go: an item of this review, in this round, not approved, under the comment limit. */
export function draftTarget(review: any, round: any, itemId: unknown, page: unknown) {
  const item = findLiveIn(num(itemId), review.id);
  if (!item) fail(404, 'Item not found');
  if (itemApprovedBefore(item!.id, round.number)) fail(409, 'This item is approved');
  const v = versions.latestSent(item!.id);
  if (!v) fail(409, 'This item is not in this round yet');
  const count = comments.countInRound(item!.id, round.number);
  if (count >= LIMITS.commentsPerItemPerRound) fail(409, 'This item has reached 500 comments in this round');
  return { item: item!, v: v!, page: Math.max(1, Math.min(Math.floor(Number(page)) || 1, v!.page_count)) };
}

export function ownClip(reviewer: any, id: any) {
  const k = comments.findClipOfReviewer(num(id), reviewer.id);
  if (!k) fail(404, 'Recording not found');
  if (k!.comment_state === 'sent') fail(409, 'Sent recordings are locked. To remove data, ask the creator');
  return k!;
}

/** The browser's time zone (x-tz header) is remembered so messages show local times. */
export function rememberTz(req: FastifyRequest, table: 'creators' | 'reviewers', row: any) {
  const tz = req.headers['x-tz'];
  if (typeof tz !== 'string' || tz === row.tz || tz.length > 64) return;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { return; }
  setTimeZone(table, row.id, tz);
}
