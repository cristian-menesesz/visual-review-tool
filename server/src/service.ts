import { rmSync } from 'node:fs';
import path from 'node:path';
import { all, exec, FILES_DIR, insert, now, one, run, tx, withoutIntegrityChecks } from './db.js';
import { enqueue } from './delivery.js';
import { fmtDateFor, joinList, Lang, recipientLocale, T, tr, trMatch, trn } from './i18n.js';
import { queueCrops } from './crops.js';
import type { StoredFile } from './files.js';
import { runTextJobs, runTileJobs } from './textjobs.js';
import * as repo from './repos/index.js';

/* ---------- Shapes ---------- */

export type Decision = 'approve' | 'small_fixes' | 'changes';
export const OPEN_STATUSES = ['open', 'not_yet', 'preferred_earlier'];

export const getReview = (id: number) => repo.reviews.find(id);
export const currentRound = (reviewId: number) =>
  repo.rounds.latestOf(reviewId);
export const creatorOf = (reviewId: number) =>
  repo.accounts.creatorOfReview(reviewId)!;
export const activeReviewers = (reviewId: number) =>
  repo.reviewers.activeOf(reviewId);
export const approverOf = (reviewId: number) =>
  repo.reviewers.approverOf(reviewId);
export const liveItems = (reviewId: number) =>
  repo.items.liveOf(reviewId);

/** Latest decision for an item in a given round, or overall when round is omitted. */
export function latestDecision(itemId: number, roundNumber?: number) {
  const d = roundNumber == null
    ? repo.decisions.latest(itemId)
    : repo.decisions.latestInRound(itemId, roundNumber);
  // A reopened item is back to "no decision".
  return d?.decision === 'reopened' ? undefined : d;
}

/** No decision yet in this round (never decided, "none" at a lock, or reopened). */
export const undecided = (itemId: number, roundNumber: number) => {
  const d = latestDecision(itemId, roundNumber);
  return !d || d.decision === 'none';
};

/** The latest reopen of an item, when it is the item's latest decision event. */
export function reopenedInfo(itemId: number) {
  const d = repo.decisions.latestWithAuthor(itemId);
  return d?.decision === 'reopened' ? { by: d.name, reason: d.reason, at: d.created_at, round: d.round_number } : null;
}

/** An item is approved when a closed round (or the open one) left "approve" or "small_fixes" as its latest decision. */
export function itemApprovedBefore(itemId: number, roundNumber: number) {
  // The latest decision up to this round: one made in this round (including a reopen) means the item is in it.
  const d = repo.decisions.latestUpTo(itemId, roundNumber);
  return !!d && d.round_number < roundNumber && (d.decision === 'approve' || d.decision === 'small_fixes');
}

/** Done: approved, or approved with small fixes plus a final file and every fix marked done. */
export function itemDone(itemId: number) {
  const d = latestDecision(itemId);
  if (!d) return false;
  const r = repo.rounds.stateOfItemRound(itemId, d.round_number);
  if (r?.state !== 'closed') return false;
  if (d.decision === 'approve') return true;
  if (d.decision !== 'small_fixes') return false;
  const final = repo.items.finalFileOf(itemId);
  const pending = repo.comments.countFixList(itemId)!.n;
  return !!final && pending === 0;
}

/** Items that take part in a round: everything not approved in an earlier round. */
export const roundItems = (reviewId: number, roundNumber: number) =>
  liveItems(reviewId).filter((i) => !itemApprovedBefore(i.id, roundNumber));

/* ---------- Notifications ---------- */


/** Formats a moment for the recipient: their language and time zone. */
export type Fmt = (at: number) => string;
/**
 * A message's text, written for one recipient: a function of their language and date format,
 * e.g. (lang, fmt) => tr(lang, 'Feedback due {date}.', { date: fmt(dueAt) }).
 * A plain English string is still accepted (agent tools): it is translated when it matches a known template.
 */
export type MsgText = string | ((lang: Lang, fmt: Fmt) => string);

/** English messages that may arrive as finished strings (from the agent tools), translated by matching. */
const PLAIN_TEMPLATES = [
  T('{who} answered your question on comment #{n} ({item}).'),
  T('{who} replied on your comment #{n} ({item})'),
  T('{who} replied on comment #{n} ({item})'),
  // Earlier forms, without the item.
  T('{who} answered your question on comment #{n}.'),
  T('{who} replied on your comment #{n}'),
  T('{who} replied on comment #{n}'),
];

/** The title of a comment's item, for messages that name a comment ("comment #2 (Poster)"). */
export const itemTitleOf = (commentId: number): string =>
  repo.comments.itemTitle(commentId)?.title ?? '';

/**
 * In-app notification, plus a message when the event needs someone to act.
 * Both are written in the recipient's language, with dates in their time zone.
 * Every message starts with the creator's name and the project.
 */
export function notify(opts: {
  reviewId: number; to: { kind: 'creator' | 'reviewer'; id: number }; text: MsgText; link?: string; message?: boolean;
  /** What happened, for the web (banners, icons): e.g. 'round_closed', 'question', 'grace'. */
  kind?: string;
}) {
  const t = now();
  const { lang, tz } = recipientLocale(opts.to);
  const fmt: Fmt = (at) => fmtDateFor(at, lang, tz);
  const text = typeof opts.text === 'function' ? opts.text(lang, fmt) : trMatch(lang, opts.text, PLAIN_TEMPLATES);
  const id = repo.notifications.insertNotification(opts.reviewId, opts.to.kind, opts.to.id, text, opts.link ?? null, opts.message ? 1 : 0, t, opts.kind ?? null);
  if (!opts.message) return id;
  const review = getReview(opts.reviewId)!;
  const creator = creatorOf(opts.reviewId);
  enqueue({ reviewId: opts.reviewId, to: opts.to, body: `${creator.name} · '${review.title}': ${text}`, link: opts.link });
  return id;
}

/** Sends only the message (no in-app note), written for the recipient. Used for grouped question messages. */
export function messageOnly(opts: { reviewId: number; to: { kind: 'creator' | 'reviewer'; id: number }; text: (lang: Lang, fmt: Fmt) => string; link?: string }) {
  const { lang, tz } = recipientLocale(opts.to);
  const text = opts.text(lang, (at) => fmtDateFor(at, lang, tz));
  const review = getReview(opts.reviewId)!;
  const creator = creatorOf(opts.reviewId);
  enqueue({ reviewId: opts.reviewId, to: opts.to, body: `${creator.name} · '${review.title}': ${text}`, link: opts.link });
}

/** The comment's marked area: the box around all its marks, or the whole item when there are none. */
export function unionBox(marks: any[]): { x: number; y: number; w: number; h: number } | null {
  if (!marks.length) return null;
  const x1 = Math.min(...marks.map((m) => m.box.x));
  const y1 = Math.min(...marks.map((m) => m.box.y));
  const x2 = Math.max(...marks.map((m) => m.box.x + m.box.w));
  const y2 = Math.max(...marks.map((m) => m.box.y + m.box.h));
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** Item names for a message: "Logo, Poster and Flyer", at most 4 names then "and {n} more". */
export function itemNames(lang: Lang, titles: string[], max = 4) {
  const shown = titles.length > max ? titles.slice(0, max - 1) : titles;
  const rest = titles.length - shown.length;
  return joinList(lang, rest > 0 ? [...shown, tr(lang, '{n} more', { n: rest })] : shown);
}

export const PUBLIC_URL = process.env.PUBLIC_URL ?? 'http://localhost:5173';
export const reviewerLink = (tokenStr: string) => `${PUBLIC_URL}/r/${tokenStr}`;

/* ---------- Comment events ---------- */

export function commentEvent(commentId: number, actor: string, event: string, roundNumber?: number) {
  repo.comments.insertEvent(commentId, now(), actor, event, roundNumber ?? null);
}

/* ---------- Sending ---------- */

/** Sends a reviewer's saved comments in the current round. Returns how many were sent. */
export function sendReviewerComments(reviewerId: number, opts: { automatic?: boolean; note?: string; itemId?: number } = {}) {
  const r = repo.reviewers.findReviewer(reviewerId)!;
  const round = currentRound(r.review_id)!;
  const t = now();
  const rows = repo.comments.sendable(reviewerId, !!opts.automatic, opts.itemId).filter((c) => c.state === 'saved' || hasContent(c));
  for (const c of rows) {
    let number = c.number;
    if (number == null) number = nextNumber(c.item_id);
    // A draft sent automatically never went through Save: give it its area now (its crop follows, see crops.ts).
    if (c.box_json == null) {
      const marks = JSON.parse(c.marks_json || '[]');
      const box = c.general || !marks.length ? { x: 0, y: 0, w: 1, h: 1 } : unionBox(marks);
      repo.comments.setBox(JSON.stringify(box), c.general || !marks.length ? 1 : 0, c.id);
    }
    repo.comments.markSent(t, number, opts.note ?? null, t, c.id);
    commentEvent(c.id, r.name, opts.note ?? 'sent', round.number);
    for (const q of repo.threads.undeliveredOf(c.id))
      deliverQuestion(q.id);
  }
  // Drafts with no content at the lock are simply empty panels: nothing to keep.
  if (opts.automatic) {
    for (const d of repo.comments.draftsOf(reviewerId)) deleteComment(d.id);
  }
  // An automatic send with nothing in it is not a send: the reviewer still shows as not sent.
  if (!opts.itemId && !(opts.automatic && rows.length === 0)) repo.rounds.insertSend(reviewerId, round.id, t, rows.length, opts.automatic ? 1 : 0);
  // Every comment with marks ends up with a crop, including ones sent without a Save (after the transaction commits).
  if (rows.length) queueCrops();
  return rows.length;
}

export function hasContent(c: any) {
  return (c.text ?? '').trim().length > 0 || JSON.parse(c.marks_json || '[]').length > 0 || c.general === 1
    || (c.id != null && repo.clips.countOf(c.id)!.n > 0);
}

/** Comment numbers are per item and permanent: a discarded comment's number is never reused. */
export function nextNumber(itemId: number) {
  const max = repo.comments.maxNumber(itemId)!.n ?? 0;
  const last = repo.items.lastNumber(itemId)!.n ?? 0;
  const n = Math.max(max, last) + 1;
  repo.items.setLastNumber(n, itemId);
  return n;
}

/** Removes a comment and everything hanging off it (used only for unsent comments). */
export function deleteComment(id: number, opts: { keepClips?: boolean } = {}) {
  // A discarded comment's recordings are detached, not lost, so its Undo can bring them back.
  if (opts.keepClips) repo.clips.detachFrom(id);
  else {
    for (const k of repo.clips.filesOf(id)) { try { rmSync(path.join(FILES_DIR, k.file), { force: true }); } catch { /* gone */ } }
    repo.clips.removeOf(id);
  }
  repo.threads.removeRepliesOf(id);
  repo.threads.removeQuestionsOf(id);
  repo.comments.removeEventsOf(id);
  repo.comments.remove(id);
}

/** A date in English and UTC (logs and agent tools). Messages to people use the recipient's format (see notify). */
export function fmtDate(at: number) {
  return fmtDateFor(at, 'en-GB', 'UTC');
}

/**
 * Delivers a question (held ones go out when their comment is sent): the in-app note is immediate; the message
 * waits so that a burst of questions to the same person within ~10 minutes goes out as one (see flushQuestionBursts).
 */
export function deliverQuestion(questionId: number) {
  const q = repo.threads.findQuestion(questionId)!;
  if (q.delivered_at) return;
  const c = repo.comments.findWithReview(q.comment_id)!;
  const reviewId = c.review_id;
  const t = now();
  repo.threads.markDelivered(t, q.id);
  const { asker, to, link } = questionParties(q, reviewId);
  const nid = notify({
    reviewId, to, link, kind: 'question',
    text: (lang) => tr(lang, '{asker} has a question for you on comment #{n} ({item}).', { asker, n: c.number, item: itemTitleOf(c.id) }),
  });
  // The message itself goes out grouped with the rest of the burst, a few minutes later.
  if (nid) repo.notifications.markSendsMessage(nid);
}

function questionParties(q: any, reviewId: number) {
  const review = getReview(reviewId)!;
  const asker = q.asker_kind === 'creator' ? creatorOf(reviewId).name : repo.reviewers.nameOf(q.asker_reviewer_id)!.name as string;
  const to = q.target_kind === 'creator' ? { kind: 'creator' as const, id: review.creator_id as number } : { kind: 'reviewer' as const, id: q.target_reviewer_id as number };
  const link = to.kind === 'creator' ? `${PUBLIC_URL}/reviews/${reviewId}` : reviewerLink(repo.reviewers.tokenOf(to.id)!.token);
  return { asker, to, link };
}

export const QUESTION_BURST_MS = 10 * 60e3;
export const QUESTION_REMINDER_MS = 24 * 3600e3;

/**
 * Blueprint, "Comment threads": questions to the same person within about 10 minutes go out as one message
 * ("Ana has 8 questions for you"), with one combined reminder. Run by tick().
 */
export function flushQuestionBursts(t = now()) {
  const pending = repo.threads.deliveredNotMessaged();
  const groups = new Map<string, any[]>();
  for (const q of pending) {
    const key = `${q.review_id}:${q.asker_kind}:${q.asker_reviewer_id ?? 0}:${q.target_kind}:${q.target_reviewer_id ?? 0}`;
    groups.set(key, [...(groups.get(key) ?? []), q]);
  }
  for (const qs of groups.values()) {
    const first = qs[0];
    if (t - first.delivered_at < QUESTION_BURST_MS) continue;
    const burst = qs.filter((q) => q.delivered_at <= first.delivered_at + QUESTION_BURST_MS);
    const live = burst.filter((q) => q.cleared_at == null);
    for (const q of burst) repo.threads.markMessaged(t, first.id, q.id);
    if (!live.length) continue; // all answered or cleared before the message went out
    const { asker, to, link } = questionParties(first, first.review_id);
    const n = live.length;
    const num = n === 1 ? repo.comments.numberOf(live[0].comment_id)!.number : null;
    const item = n === 1 ? itemTitleOf(live[0].comment_id) : '';
    messageOnly({
      reviewId: first.review_id, to, link,
      text: (lang) => n === 1
        ? tr(lang, '{asker} has a question for you on comment #{n} ({item}).', { asker, n: num, item })
        : tr(lang, '{asker} has {n} questions for you.', { asker, n }),
    });
  }
  // One reminder per burst, 24 h after it, unless every question in it was answered or cleared.
  const due = repo.threads.dueForReminder(t - QUESTION_REMINDER_MS);
  const bursts = new Map<number, any[]>();
  for (const q of due) bursts.set(q.burst_id, [...(bursts.get(q.burst_id) ?? []), q]);
  for (const qs of bursts.values()) {
    for (const q of qs) repo.threads.markReminded(t, q.id);
    const open = qs.filter((q) => q.cleared_at == null);
    if (!open.length) continue;
    const review = getReview(open[0].review_id);
    if (review?.state !== 'active') continue;
    const { to, link } = questionParties(open[0], open[0].review_id);
    notify({
      reviewId: open[0].review_id, to, link, message: true, kind: 'question_reminder',
      text: (lang) => open.length === 1
        ? tr(lang, 'Reminder: a question on comment #{n} ({item}) is waiting for your answer.', { n: open[0].number, item: itemTitleOf(open[0].comment_id) })
        : tr(lang, 'Reminder: {n} questions are waiting for your answer.', { n: open.length }),
    });
  }
}

/* ---------- Round lifecycle ---------- */

export function openRound(reviewId: number, dueAt: number) {
  const prev = currentRound(reviewId);
  const number = (prev?.number ?? 0) + 1;
  const t = now();
  // Blueprint, "Work window": the next version is recorded against "v2 expected" as met (early delivery) or late.
  const expected = getReview(reviewId)?.v_expected_at;
  if (prev && prev.state === 'closed' && expected) {
    const rec = prev.record_json ? JSON.parse(prev.record_json) : {};
    rec.vExpected = { ...(rec.vExpected ?? {}), at: expected, deliveredAt: t, met: t <= expected, late: t > expected };
    repo.rounds.setRecord(JSON.stringify(rec), prev.id);
  }
  const id = repo.rounds.insertRound(reviewId, number, 'open', dueAt, t);
  // Versions waiting to be sent go out with this round.
  repo.versions.assignRound(number, reviewId);
  repo.reviews.activate(t, reviewId);
  const creator = creatorOf(reviewId);
  const waiting = repo.threads.countOpenOfReview(reviewId)!.n;
  for (const r of activeReviewers(reviewId)) {
    const text = (lang: Lang, fmt: Fmt) =>
      number === 1
        ? tr(lang, 'Your review is ready. Feedback due {date}.', { date: fmt(dueAt) })
        : tr(lang, 'v{v} is ready for your feedback. Feedback due {date}.', { v: number, date: fmt(dueAt) })
          + (waiting ? ' ' + trn(lang, waiting, '{n} comment is waiting on an answer.', '{n} comments are waiting on an answer.') : '');
    void creator;
    notify({ reviewId, to: { kind: 'reviewer', id: r.id }, text, link: reviewerLink(r.token), message: true, kind: 'round_opened' });
  }
  return id;
}

/** Closes the open round: by the Approver ("approver") or at the feedback due date ("lock"). */
export function closeRound(reviewId: number, reason: 'approver' | 'lock', opts: { graceEnd?: string } = {}) {
  return tx(() => {
    const round = currentRound(reviewId);
    if (!round || round.state !== 'open') return null;
    const t = now();
    const note = reason === 'lock' ? 'sent automatically at the deadline' : `sent when ${approverOf(reviewId)?.name ?? 'the Approver'} closed the round`;
    const unsentBy: string[] = [];
    for (const r of activeReviewers(reviewId)) {
      const sentBefore = repo.rounds.sendCount(r.id, round.id)!.n > 0;
      const n = sendReviewerComments(r.id, { automatic: true, note });
      if (!sentBefore) unsentBy.push(r.name);
      if (n > 0)
        notify({
          reviewId, to: { kind: 'reviewer', id: r.id }, kind: 'times_up',
          text: (lang) => [
            reason === 'lock' ? tr(lang, "Time's up.") : tr(lang, 'The Approver closed the round.'),
            trn(lang, n, 'Your {n} comment was sent as it was.', 'Your {n} comments were sent as they were.'),
            tr(lang, 'You can still add a clarification as a reply in each thread.'),
          ].join(' '),
        });
    }

    // A carried-over comment marked done with no response at the close stays open.
    for (const c of repo.comments.doneInEarlierRound(reviewId, round.number)) {
      repo.comments.reopen(c.id);
      commentEvent(c.id, 'system', 'no response: still open', round.number);
    }

    // Apply decisions to comments.
    const vExpectedAt = getReview(reviewId)!.v_expected_at ?? null;
    const record: any = { round: round.number, closedAt: t, reason, items: [], notSent: unsentBy, vExpectedAt };
    for (const item of roundItems(reviewId, round.number)) {
      const d = latestDecision(item.id, round.number);
      const open = repo.comments.pendingOfItem(item.id);
      if (d?.decision === 'approve') {
        for (const c of open) {
          repo.comments.closeAsApproved(c.id);
          commentEvent(c.id, 'system', 'Closed: item approved', round.number);
        }
      } else if (d?.decision === 'small_fixes') {
        for (const c of open) {
          repo.comments.moveToFixList(c.id);
        }
      } else if (!d) {
        const approver = approverOf(reviewId);
        if (approver) repo.decisions.record(item.id, round.number, approver.id, 'none', t);
      }
      record.items.push({
        itemId: item.id, title: item.title, decision: d?.decision ?? 'none',
        open: repo.comments.openOfItem(item.id).length,
      });
    }
    record.openQuestions = repo.threads.countOpenOfReview(reviewId)!.n;
    // A round can close more than once (after more time was given): earlier records are kept.
    if (round.record_json) {
      const prevRec = JSON.parse(round.record_json);
      record.earlier = [...(prevRec.earlier ?? []), { ...prevRec, earlier: undefined }];
    }
    const grace = repo.graces.activeOf(round.id);
    if (grace) repo.graces.end(t, opts.graceEnd ?? 'time', grace.id);
    if (grace) record.afterMoreTime = true;
    repo.rounds.close('closed', t, reason, JSON.stringify(record), round.id);

    const approverName = approverOf(reviewId)?.name;
    const closed = (lang: Lang, fmt: Fmt) => {
      const summary = record.items.map((i: any) => `${i.title}: ${labelDecision(i.decision, lang)}`).join('; ');
      const who = reason === 'approver'
        ? (approverName ? tr(lang, '{name} closed the round', { name: approverName }) : tr(lang, 'The Approver closed the round'))
        : opts.graceEnd === 'everyone_in' ? tr(lang, "Grace ended: everyone's in") : grace ? tr(lang, 'The extra time ended') : tr(lang, 'Feedback closed at the due date');
      // Blueprint, "Notifications": the round-closed message carries each item's decision and the "v2 expected" date.
      const expected = vExpectedAt ? ' ' + tr(lang, '"v{v} expected": {date}.', { v: round.number + 1, date: fmt(vExpectedAt) }) : '';
      return `${who}. ${summary}.${expected}`;
    };
    notify({ reviewId, to: { kind: 'creator', id: getReview(reviewId)!.creator_id }, text: closed, link: `${PUBLIC_URL}/reviews/${reviewId}`, message: true, kind: 'round_closed' });
    for (const r of activeReviewers(reviewId))
      notify({ reviewId, to: { kind: 'reviewer', id: r.id }, text: closed, link: reviewerLink(r.token), message: true, kind: 'round_closed' });
    maybeComplete(reviewId);
    return record;
  });
}

export function labelDecision(d: string, lang: string | null = 'en') {
  const label = ({ approve: T('Approved'), small_fixes: T('Approved with small fixes'), changes: T('Changes requested'), none: T('No decision: moves to next round') } as Record<string, string>)[d];
  return label ? tr(lang, label) : d;
}

export function maybeComplete(reviewId: number) {
  const items = liveItems(reviewId);
  if (items.length && items.every((i) => itemDone(i.id))) {
    const review = getReview(reviewId)!;
    if (review.state === 'completed') return true;
    const t = now();
    repo.reviews.complete(t, t, reviewId);
    // In-app only (blueprint: "the review completed or archived" sends no message).
    if (review.state === 'active')
      notify({ reviewId, to: { kind: 'creator', id: review.creator_id }, kind: 'completed', link: `${PUBLIC_URL}/reviews/${reviewId}`,
        text: (lang) => tr(lang, 'Review complete: every item is approved.') });
    return true;
  }
  return false;
}

/* ---------- Questions ("Needs an answer") ---------- */

export function openQuestion(commentId: number) {
  return repo.threads.openQuestionOf(commentId);
}

/* ---------- Background job: the lock and reminders ---------- */

export function tick() {
  const t = now();
  expireDateRequests(t);
  purgeDeleted(t);
  flushQuestionBursts(t);
  vExpectedChecks(t);
  for (const round of repo.rounds.dueBy(t)) {
    const review = getReview(round.review_id);
    if (review?.state !== 'active') continue;
    console.log(`[lock] round ${round.number} of review ${round.review_id}`);
    closeRound(round.review_id, 'lock');
  }
  // Feedback due soon: 24 h before, or at the halfway point for rounds shorter than 48 h.
  for (const round of repo.rounds.needingReminder()) {
    const len = round.due_at - round.opened_at;
    const at = len < 48 * 3600e3 ? round.opened_at + len / 2 : round.due_at - 24 * 3600e3;
    if (t < at) continue;
    repo.rounds.markReminded(round.id);
    for (const r of activeReviewers(round.review_id)) {
      const sent = repo.rounds.sendCount(r.id, round.id)!.n > 0;
      const undecided = r.role === 'approver' && roundItems(round.review_id, round.number).some((i) => !latestDecision(i.id, round.number));
      if (sent && !undecided) continue;
      const unsent = repo.comments.countSavedOf(r.id)!.n;
      notify({
        reviewId: round.review_id, to: { kind: 'reviewer', id: r.id },
        text: (lang, fmt) => tr(lang, 'Feedback due {date}.', { date: fmt(round.due_at) })
          + (unsent ? ' ' + trn(lang, unsent, 'You have {n} comment not yet sent.', 'You have {n} comments not yet sent.') : ''),
        link: reviewerLink(r.token), message: true, kind: 'due_soon',
      });
    }
  }
  // Question reminders: one per burst, see flushQuestionBursts.
}

/** When the "v2 expected" reminder goes out: 24 h before, or halfway for windows shorter than 48 h, measured from the round's close. */
export function vExpectedReminderAt(closedAt: number, expectedAt: number) {
  const len = expectedAt - closedAt;
  return len < 48 * 3600e3 ? closedAt + len / 2 : expectedAt - 24 * 3600e3;
}

/**
 * Blueprint, "Work window" and "Notifications": "v2 expected" soon (same timing as feedback due) tells the creator;
 * at the date a missed-date snapshot is recorded (what's open, and that the date was missed). Threads stay open.
 */
function vExpectedChecks(t: number) {
  for (const review of repo.reviews.withExpectedVersion()) {
    const round = currentRound(review.id);
    if (!round || round.state !== 'closed' || !round.closed_at) continue;
    const at = review.v_expected_at as number;
    const link = `${PUBLIC_URL}/reviews/${review.id}`;
    const v = round.number + 1;
    if (t >= at) {
      if (round.v_missed_for === at) continue;
      const open = repo.comments.countOpenOfReview(review.id)!.n;
      const done = repo.comments.countDoneOfReview(review.id)!.n;
      const questions = repo.threads.countOpenOfReview(review.id)!.n;
      const rec = round.record_json ? JSON.parse(round.record_json) : {};
      rec.vExpected = { ...(rec.vExpected ?? {}), at, missed: true, snapshotAt: t, open, done, questions };
      repo.rounds.setVersionMiss(JSON.stringify(rec), at, at, round.id);
      notify({
        reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, link, kind: 'v_expected_missed',
        text: (lang, fmt) => tr(lang, '"v{v} expected" ({date}) has passed and is recorded as missed. You can still send the new version.', { v, date: fmt(at) })
          + ' ' + trn(lang, open, '{n} comment is open.', '{n} comments are open.')
          + (questions ? ' ' + trn(lang, questions, '{n} question is waiting on an answer.', '{n} questions are waiting on an answer.') : ''),
      });
      continue;
    }
    if (round.v_reminded_for === at || t < vExpectedReminderAt(round.closed_at, at)) continue;
    repo.rounds.setVersionReminded(at, round.id);
    notify({
      reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, link, message: true, kind: 'v_expected_soon',
      text: (lang, fmt) => tr(lang, '"v{v} expected" is {date}.', { v, date: fmt(at) }),
    });
  }
}

/* ---------- More time (grace) ---------- */

export const activeGrace = (roundId: number) => repo.graces.activeOf(roundId);

const sentManually = (reviewerId: number, roundId: number, since = 0) =>
  repo.rounds.manualSendsSince(reviewerId, roundId, since)!.n > 0;

/** What a reviewer may do in the open round: during extra time only those it was given to can work. */
export function roundAccess(reviewer: any, round: any) {
  if (!round || round.state !== 'open') return { comment: false, decide: false, graceUntil: null as number | null };
  const g = activeGrace(round.id);
  if (!g) return { comment: true, decide: reviewer.role === 'approver', graceUntil: null };
  const ids: number[] = JSON.parse(g.reviewer_ids);
  const owes = ids.includes(reviewer.id) && !sentManually(reviewer.id, round.id, g.given_at);
  const decide = reviewer.role === 'approver' && roundItems(round.review_id, round.number).some((i) => undecided(i.id, round.number));
  return { comment: owes, decide, graceUntil: g.until as number };
}

/** Gives more time after a round locked at its due date. */
export function giveGrace(reviewId: number, ms: number) {
  return tx(() => {
    const round = currentRound(reviewId)!;
    const t = now();
    const owe = activeReviewers(reviewId).filter((r) => !sentManually(r.id, round.id));
    const undecidedItems = roundItems(reviewId, round.number).filter((i) => undecided(i.id, round.number));
    const approver = approverOf(reviewId);
    const until = t + ms;
    repo.graces.insertGrace(round.id, t, until, JSON.stringify(owe.map((r) => r.id)), undecidedItems.length ? 1 : 0);
    repo.rounds.reopenWithGrace(until, round.id);
    const told = new Set<number>();
    const timeText = new Date(until).toISOString();
    for (const r of owe) told.add(r.id);
    if (approver && undecidedItems.length) told.add(approver.id);
    for (const id of told) {
      const r = repo.reviewers.findReviewer(id)!;
      notify({ reviewId, to: { kind: 'reviewer', id }, text: (lang, fmt) => tr(lang, 'Reopened for you until {date}.', { date: fmt(until) }), link: reviewerLink(r.token), message: true, kind: 'grace' });
    }
    void timeText;
    return { until, told: [...told].map((id) => repo.reviewers.nameOf(id)!.name) };
  });
}

/** Extra time ends early once everyone it was given to has sent and no item is left without a decision. */
export function maybeEndGrace(reviewId: number) {
  const round = currentRound(reviewId);
  if (!round || round.state !== 'open') return;
  const g = activeGrace(round.id);
  if (!g) return;
  const ids: number[] = JSON.parse(g.reviewer_ids);
  const active = new Set(activeReviewers(reviewId).map((r) => r.id));
  const allIn = ids.filter((id) => active.has(id)).every((id) => sentManually(id, round.id, g.given_at));
  const decided = roundItems(reviewId, round.number).every((i) => !undecided(i.id, round.number));
  if (allIn && decided) closeRound(reviewId, 'lock', { graceEnd: 'everyone_in' });
}

/* ---------- Asking to move a date ---------- */

export function dateRequestPayload(reviewId: number) {
  return repo.dateRequests.recentOf(reviewId).map((d) => ({
    id: d.id, kind: d.kind, requesterKind: d.requester_kind, requesterName: d.requester_kind === 'creator' ? creatorOf(reviewId).name : d.requester_name,
    currentAt: d.current_at, proposedAt: d.proposed_at, reason: d.reason, state: d.state, answerReason: d.answer_reason,
    createdAt: d.created_at, answeredAt: d.answered_at, expiresAt: d.current_at,
  }));
}

function expireDateRequests(t: number) {
  for (const d of repo.dateRequests.pendingDueBy(t)) {
    repo.dateRequests.expire(t, d.id);
    const approver = approverOf(d.review_id);
    const text = (lang: Lang, fmt: Fmt) => d.kind === 'due'
      ? tr(lang, 'The request to move the feedback due date to {date} expired. The date stayed {current}.', { date: fmt(d.proposed_at), current: fmt(d.current_at) })
      : tr(lang, 'The request to move the "v2 expected" date to {date} expired. The date stayed {current}.', { date: fmt(d.proposed_at), current: fmt(d.current_at) });
    notify({ reviewId: d.review_id, to: { kind: 'creator', id: getReview(d.review_id)!.creator_id }, text, kind: 'date_expired' });
    if (approver) notify({ reviewId: d.review_id, to: { kind: 'reviewer', id: approver.id }, text, kind: 'date_expired' });
  }
}

/* ---------- Deleting: 30-day recovery, then files and links are removed ---------- */

export const RECOVERY_MS = 30 * 24 * 3600e3;

/** Removes a deleted review's files and content for good, once its recovery period is over. */
export function purgeDeleted(t = now()) {
  for (const r of repo.reviews.purgeable(t - RECOVERY_MS)) {
    for (const f of repo.purge.filesOfReview(r.id)) { try { rmSync(path.join(FILES_DIR, f), { force: true, recursive: true }); } catch { /* already gone */ } }
    repo.purge.eraseReview(r.id, t);
    console.log(`[purge] review ${r.id}`);
  }
}

/* ---------- Storage quota (uploads from the web app and from the agent) ---------- */

export const QUOTA_BYTES = Number(process.env.STORAGE_QUOTA_BYTES ?? 2 * 1024 ** 3);
const mbText = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1024 ** 2))} MB`);

export function storageByReview(creatorId: number) {
  return repo.reviews.storageByReview(creatorId);
}
export function storageUsed(creatorId: number) {
  return storageByReview(creatorId).reduce((n, r) => n + r.bytes, 0);
}
export function quotaError(creatorId: number, lang: Lang) {
  const big = storageByReview(creatorId).filter((r) => r.bytes > 0).slice(0, 3).map((r) => `"${r.title}" (${mbText(r.bytes)})`);
  const vars = { used: mbText(storageUsed(creatorId)), quota: mbText(QUOTA_BYTES), list: big.join(', ') };
  return big.length
    ? tr(lang, 'Storage full: {used} of {quota} used. Free space by deleting your largest or oldest reviews: {list}', vars)
    : tr(lang, 'Storage full: {used} of {quota} used. Free space by deleting your largest or oldest reviews', vars);
}

/** Stores a new version row; text recognition and tiles run in the background and never block sending. */
export function insertVersion(itemId: number, s: StoredFile, roundNumber: number | null) {
  const number = (repo.versions.maxNumber(itemId)!.n ?? 0) + 1;
  const id = repo.versions.insertVersion(itemId, number, s.kind, s.file, s.displayFile, s.originalName, s.mime, s.size, s.width, s.height, s.pageCount, s.pages ? JSON.stringify(s.pages) : null, s.cmyk ? 1 : 0, s.hasAlpha ? 1 : 0, roundNumber, now());
  repo.versions.markTextPending(id);
  setTimeout(() => { runTileJobs().catch((e) => console.error('[tiles]', e)); runTextJobs().catch((e) => console.error('[text]', e)); }, 50);
  return id;
}
