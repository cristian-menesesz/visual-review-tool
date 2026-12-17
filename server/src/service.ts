import { rmSync } from 'node:fs';
import path from 'node:path';
import { all, db, FILES_DIR, insert, now, one, run, tx } from './db.js';
import { enqueue } from './delivery.js';
import { fmtDateFor, joinList, Lang, recipientLocale, T, tr, trMatch, trn } from './i18n.js';
import { queueCrops } from './crops.js';
import type { StoredFile } from './files.js';
import { runTextJobs, runTileJobs } from './textjobs.js';

/* ---------- Shapes ---------- */

export type Decision = 'approve' | 'small_fixes' | 'changes';
export const OPEN_STATUSES = ['open', 'not_yet', 'preferred_earlier'];

export const getReview = (id: number) => one('SELECT * FROM reviews WHERE id = ?', id);
export const currentRound = (reviewId: number) =>
  one('SELECT * FROM rounds WHERE review_id = ? ORDER BY number DESC LIMIT 1', reviewId);
export const creatorOf = (reviewId: number) =>
  one('SELECT c.* FROM creators c JOIN reviews r ON r.creator_id = c.id WHERE r.id = ?', reviewId)!;
export const activeReviewers = (reviewId: number) =>
  all('SELECT * FROM reviewers WHERE review_id = ? AND removed_at IS NULL ORDER BY position', reviewId);
export const approverOf = (reviewId: number) =>
  one("SELECT * FROM reviewers WHERE review_id = ? AND removed_at IS NULL AND role = 'approver'", reviewId);
export const liveItems = (reviewId: number) =>
  all('SELECT * FROM items WHERE review_id = ? AND removed_at IS NULL ORDER BY position, id', reviewId);

/** Latest decision for an item in a given round, or overall when round is omitted. */
export function latestDecision(itemId: number, roundNumber?: number) {
  const d = roundNumber == null
    ? one("SELECT * FROM decisions WHERE item_id = ? AND decision != 'none' ORDER BY id DESC LIMIT 1", itemId)
    : one('SELECT * FROM decisions WHERE item_id = ? AND round_number = ? ORDER BY id DESC LIMIT 1', itemId, roundNumber);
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
  const d = one("SELECT d.*, r.name FROM decisions d LEFT JOIN reviewers r ON r.id = d.reviewer_id WHERE item_id = ? AND decision != 'none' ORDER BY d.id DESC LIMIT 1", itemId);
  return d?.decision === 'reopened' ? { by: d.name, reason: d.reason, at: d.created_at, round: d.round_number } : null;
}

/** An item is approved when a closed round (or the open one) left "approve" or "small_fixes" as its latest decision. */
export function itemApprovedBefore(itemId: number, roundNumber: number) {
  // The latest decision up to this round: one made in this round (including a reopen) means the item is in it.
  const d = one(
    "SELECT * FROM decisions WHERE item_id = ? AND round_number <= ? AND decision != 'none' ORDER BY id DESC LIMIT 1",
    itemId, roundNumber,
  );
  return !!d && d.round_number < roundNumber && (d.decision === 'approve' || d.decision === 'small_fixes');
}

/** Done: approved, or approved with small fixes plus a final file and every fix marked done. */
export function itemDone(itemId: number) {
  const d = latestDecision(itemId);
  if (!d) return false;
  const r = one('SELECT state FROM rounds WHERE review_id = (SELECT review_id FROM items WHERE id = ?) AND number = ?', itemId, d.round_number);
  if (r?.state !== 'closed') return false;
  if (d.decision === 'approve') return true;
  if (d.decision !== 'small_fixes') return false;
  const final = one('SELECT id FROM final_files WHERE item_id = ?', itemId);
  const pending = one("SELECT COUNT(*) n FROM comments WHERE item_id = ? AND status = 'fix_list'", itemId)!.n;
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
  one('SELECT i.title FROM comments c JOIN items i ON i.id = c.item_id WHERE c.id = ?', commentId)?.title ?? '';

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
  const id = insert(
    'INSERT INTO notifications (review_id, recipient_kind, recipient_id, text, link, sends_message, created_at, kind) VALUES (?,?,?,?,?,?,?,?)',
    opts.reviewId, opts.to.kind, opts.to.id, text, opts.link ?? null, opts.message ? 1 : 0, t, opts.kind ?? null,
  );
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
  insert('INSERT INTO comment_events (comment_id, at, actor, event, round_number) VALUES (?,?,?,?,?)', commentId, now(), actor, event, roundNumber ?? null);
}

/* ---------- Sending ---------- */

/** Sends a reviewer's saved comments in the current round. Returns how many were sent. */
export function sendReviewerComments(reviewerId: number, opts: { automatic?: boolean; note?: string; itemId?: number } = {}) {
  const r = one('SELECT * FROM reviewers WHERE id = ?', reviewerId)!;
  const round = currentRound(r.review_id)!;
  const t = now();
  const states = opts.automatic ? "('saved','draft')" : "('saved')";
  const rows = all(
    `SELECT c.* FROM comments c WHERE c.reviewer_id = ? AND c.state IN ${states} ${opts.itemId ? 'AND c.item_id = ?' : ''}`,
    ...(opts.itemId ? [reviewerId, opts.itemId] : [reviewerId]),
  ).filter((c) => c.state === 'saved' || hasContent(c));
  for (const c of rows) {
    let number = c.number;
    if (number == null) number = nextNumber(c.item_id);
    // A draft sent automatically never went through Save: give it its area now (its crop follows, see crops.ts).
    if (c.box_json == null) {
      const marks = JSON.parse(c.marks_json || '[]');
      const box = c.general || !marks.length ? { x: 0, y: 0, w: 1, h: 1 } : unionBox(marks);
      run('UPDATE comments SET box_json = ?, general = ? WHERE id = ?', JSON.stringify(box), c.general || !marks.length ? 1 : 0, c.id);
    }
    run(
      "UPDATE comments SET state = 'sent', sent_at = ?, number = ?, history_note = COALESCE(?, history_note), visible_since = COALESCE(visible_since, ?) WHERE id = ?",
      t, number, opts.note ?? null, t, c.id,
    );
    commentEvent(c.id, r.name, opts.note ?? 'sent', round.number);
    for (const q of all('SELECT * FROM questions WHERE comment_id = ? AND cleared_at IS NULL AND delivered_at IS NULL', c.id))
      deliverQuestion(q.id);
  }
  // Drafts with no content at the lock are simply empty panels: nothing to keep.
  if (opts.automatic) {
    for (const d of all("SELECT id FROM comments WHERE reviewer_id = ? AND state = 'draft'", reviewerId)) deleteComment(d.id);
  }
  // An automatic send with nothing in it is not a send: the reviewer still shows as not sent.
  if (!opts.itemId && !(opts.automatic && rows.length === 0)) insert('INSERT INTO reviewer_sends (reviewer_id, round_id, sent_at, count, automatic) VALUES (?,?,?,?,?)', reviewerId, round.id, t, rows.length, opts.automatic ? 1 : 0);
  // Every comment with marks ends up with a crop, including ones sent without a Save (after the transaction commits).
  if (rows.length) queueCrops();
  return rows.length;
}

export function hasContent(c: any) {
  return (c.text ?? '').trim().length > 0 || JSON.parse(c.marks_json || '[]').length > 0 || c.general === 1
    || (c.id != null && one('SELECT COUNT(*) n FROM clips WHERE comment_id = ?', c.id)!.n > 0);
}

/** Comment numbers are per item and permanent: a discarded comment's number is never reused. */
export function nextNumber(itemId: number) {
  const max = one('SELECT MAX(number) n FROM comments WHERE item_id = ?', itemId)!.n ?? 0;
  const last = one('SELECT last_number n FROM items WHERE id = ?', itemId)!.n ?? 0;
  const n = Math.max(max, last) + 1;
  run('UPDATE items SET last_number = ? WHERE id = ?', n, itemId);
  return n;
}

/** Removes a comment and everything hanging off it (used only for unsent comments). */
export function deleteComment(id: number, opts: { keepClips?: boolean } = {}) {
  // A discarded comment's recordings are detached, not lost, so its Undo can bring them back.
  if (opts.keepClips) run('UPDATE clips SET comment_id = NULL WHERE comment_id = ?', id);
  else {
    for (const k of all('SELECT file FROM clips WHERE comment_id = ?', id)) { try { rmSync(path.join(FILES_DIR, k.file), { force: true }); } catch { /* gone */ } }
    run('DELETE FROM clips WHERE comment_id = ?', id);
  }
  run('DELETE FROM replies WHERE comment_id = ?', id);
  run('DELETE FROM questions WHERE comment_id = ?', id);
  run('DELETE FROM comment_events WHERE comment_id = ?', id);
  run('DELETE FROM comments WHERE id = ?', id);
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
  const q = one('SELECT * FROM questions WHERE id = ?', questionId)!;
  if (q.delivered_at) return;
  const c = one('SELECT c.*, i.review_id FROM comments c JOIN items i ON i.id = c.item_id WHERE c.id = ?', q.comment_id)!;
  const reviewId = c.review_id;
  const t = now();
  run('UPDATE questions SET delivered_at = ? WHERE id = ?', t, q.id);
  const { asker, to, link } = questionParties(q, reviewId);
  const nid = notify({
    reviewId, to, link, kind: 'question',
    text: (lang) => tr(lang, '{asker} has a question for you on comment #{n} ({item}).', { asker, n: c.number, item: itemTitleOf(c.id) }),
  });
  // The message itself goes out grouped with the rest of the burst, a few minutes later.
  if (nid) run('UPDATE notifications SET sends_message = 1 WHERE id = ?', nid);
}

function questionParties(q: any, reviewId: number) {
  const review = getReview(reviewId)!;
  const asker = q.asker_kind === 'creator' ? creatorOf(reviewId).name : one('SELECT name FROM reviewers WHERE id = ?', q.asker_reviewer_id)!.name as string;
  const to = q.target_kind === 'creator' ? { kind: 'creator' as const, id: review.creator_id as number } : { kind: 'reviewer' as const, id: q.target_reviewer_id as number };
  const link = to.kind === 'creator' ? `${PUBLIC_URL}/reviews/${reviewId}` : reviewerLink(one('SELECT token FROM reviewers WHERE id = ?', to.id)!.token);
  return { asker, to, link };
}

export const QUESTION_BURST_MS = 10 * 60e3;
export const QUESTION_REMINDER_MS = 24 * 3600e3;

/**
 * Blueprint, "Comment threads": questions to the same person within about 10 minutes go out as one message
 * ("Ana has 8 questions for you"), with one combined reminder. Run by tick().
 */
export function flushQuestionBursts(t = now()) {
  const pending = all(
    `SELECT q.*, i.review_id FROM questions q JOIN comments c ON c.id = q.comment_id JOIN items i ON i.id = c.item_id
     WHERE q.delivered_at IS NOT NULL AND q.messaged_at IS NULL ORDER BY q.delivered_at, q.id`,
  );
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
    for (const q of burst) run('UPDATE questions SET messaged_at = ?, burst_id = ? WHERE id = ?', t, first.id, q.id);
    if (!live.length) continue; // all answered or cleared before the message went out
    const { asker, to, link } = questionParties(first, first.review_id);
    const n = live.length;
    const num = n === 1 ? one('SELECT number FROM comments WHERE id = ?', live[0].comment_id)!.number : null;
    const item = n === 1 ? itemTitleOf(live[0].comment_id) : '';
    messageOnly({
      reviewId: first.review_id, to, link,
      text: (lang) => n === 1
        ? tr(lang, '{asker} has a question for you on comment #{n} ({item}).', { asker, n: num, item })
        : tr(lang, '{asker} has {n} questions for you.', { asker, n }),
    });
  }
  // One reminder per burst, 24 h after it, unless every question in it was answered or cleared.
  const due = all(
    `SELECT q.*, i.review_id, c.number FROM questions q JOIN comments c ON c.id = q.comment_id JOIN items i ON i.id = c.item_id
     WHERE q.burst_id IS NOT NULL AND q.reminded_at IS NULL AND q.messaged_at IS NOT NULL
       AND q.burst_id IN (SELECT burst_id FROM questions WHERE id = burst_id AND delivered_at <= ?)`,
    t - QUESTION_REMINDER_MS,
  );
  const bursts = new Map<number, any[]>();
  for (const q of due) bursts.set(q.burst_id, [...(bursts.get(q.burst_id) ?? []), q]);
  for (const qs of bursts.values()) {
    for (const q of qs) run('UPDATE questions SET reminded_at = ? WHERE id = ?', t, q.id);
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
    run('UPDATE rounds SET record_json = ? WHERE id = ?', JSON.stringify(rec), prev.id);
  }
  const id = insert('INSERT INTO rounds (review_id, number, state, due_at, opened_at) VALUES (?,?,?,?,?)', reviewId, number, 'open', dueAt, t);
  // Versions waiting to be sent go out with this round.
  run(
    'UPDATE versions SET round_number = ? WHERE round_number IS NULL AND item_id IN (SELECT id FROM items WHERE review_id = ?)',
    number, reviewId,
  );
  run("UPDATE reviews SET state = 'active', v_expected_at = NULL, updated_at = ? WHERE id = ?", t, reviewId);
  const creator = creatorOf(reviewId);
  const waiting = one(
    `SELECT COUNT(*) n FROM questions q JOIN comments c ON c.id = q.comment_id JOIN items i ON i.id = c.item_id
     WHERE i.review_id = ? AND q.cleared_at IS NULL`, reviewId,
  )!.n;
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
      const sentBefore = one('SELECT COUNT(*) n FROM reviewer_sends WHERE reviewer_id = ? AND round_id = ?', r.id, round.id)!.n > 0;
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
    for (const c of all(
      `SELECT c.id FROM comments c JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND c.state = 'sent' AND c.status = 'done'
       AND (SELECT round_number FROM comment_events e WHERE e.comment_id = c.id AND e.event LIKE 'marked done%' ORDER BY e.id DESC LIMIT 1) < ?`,
      reviewId, round.number,
    )) {
      run("UPDATE comments SET status = 'open' WHERE id = ?", c.id);
      commentEvent(c.id, 'system', 'no response: still open', round.number);
    }

    // Apply decisions to comments.
    const vExpectedAt = getReview(reviewId)!.v_expected_at ?? null;
    const record: any = { round: round.number, closedAt: t, reason, items: [], notSent: unsentBy, vExpectedAt };
    for (const item of roundItems(reviewId, round.number)) {
      const d = latestDecision(item.id, round.number);
      const open = all(
        `SELECT id FROM comments WHERE item_id = ? AND state = 'sent' AND status IN ('open','not_yet','preferred_earlier','done')`,
        item.id,
      );
      if (d?.decision === 'approve') {
        for (const c of open) {
          run("UPDATE comments SET prev_status = status, status = 'closed_approved' WHERE id = ?", c.id);
          commentEvent(c.id, 'system', 'Closed: item approved', round.number);
        }
      } else if (d?.decision === 'small_fixes') {
        for (const c of open) {
          run("UPDATE comments SET prev_status = status, status = 'fix_list' WHERE id = ? AND status != 'done'", c.id);
        }
      } else if (!d) {
        const approver = approverOf(reviewId);
        if (approver) insert('INSERT INTO decisions (item_id, round_number, reviewer_id, decision, created_at) VALUES (?,?,?,?,?)',
          item.id, round.number, approver.id, 'none', t);
      }
      record.items.push({
        itemId: item.id, title: item.title, decision: d?.decision ?? 'none',
        open: all("SELECT id FROM comments WHERE item_id = ? AND state = 'sent' AND status IN ('open','not_yet','preferred_earlier','fix_list')", item.id).length,
      });
    }
    record.openQuestions = one(
      `SELECT COUNT(*) n FROM questions q JOIN comments c ON c.id = q.comment_id JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND q.cleared_at IS NULL`,
      reviewId,
    )!.n;
    // A round can close more than once (after more time was given): earlier records are kept.
    if (round.record_json) {
      const prevRec = JSON.parse(round.record_json);
      record.earlier = [...(prevRec.earlier ?? []), { ...prevRec, earlier: undefined }];
    }
    const grace = one('SELECT * FROM graces WHERE round_id = ? AND ended_at IS NULL', round.id);
    if (grace) run('UPDATE graces SET ended_at = ?, end_reason = ? WHERE id = ?', t, opts.graceEnd ?? 'time', grace.id);
    if (grace) record.afterMoreTime = true;
    run('UPDATE rounds SET state = ?, closed_at = ?, close_reason = ?, record_json = ?, grace_until = NULL WHERE id = ?', 'closed', t, reason, JSON.stringify(record), round.id);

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
    run("UPDATE reviews SET state = 'completed', completed_at = ?, updated_at = ? WHERE id = ?", t, t, reviewId);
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
  return one('SELECT * FROM questions WHERE comment_id = ? AND cleared_at IS NULL ORDER BY id DESC LIMIT 1', commentId);
}

/* ---------- Background job: the lock and reminders ---------- */

export function tick() {
  const t = now();
  expireDateRequests(t);
  purgeDeleted(t);
  flushQuestionBursts(t);
  vExpectedChecks(t);
  for (const round of all("SELECT * FROM rounds WHERE state = 'open' AND COALESCE(grace_until, due_at) <= ?", t)) {
    const review = getReview(round.review_id);
    if (review?.state !== 'active') continue;
    console.log(`[lock] round ${round.number} of review ${round.review_id}`);
    closeRound(round.review_id, 'lock');
  }
  // Feedback due soon: 24 h before, or at the halfway point for rounds shorter than 48 h.
  for (const round of all("SELECT * FROM rounds WHERE state = 'open' AND reminded = 0 AND grace_until IS NULL")) {
    const len = round.due_at - round.opened_at;
    const at = len < 48 * 3600e3 ? round.opened_at + len / 2 : round.due_at - 24 * 3600e3;
    if (t < at) continue;
    run('UPDATE rounds SET reminded = 1 WHERE id = ?', round.id);
    for (const r of activeReviewers(round.review_id)) {
      const sent = one('SELECT COUNT(*) n FROM reviewer_sends WHERE reviewer_id = ? AND round_id = ?', r.id, round.id)!.n > 0;
      const undecided = r.role === 'approver' && roundItems(round.review_id, round.number).some((i) => !latestDecision(i.id, round.number));
      if (sent && !undecided) continue;
      const unsent = one("SELECT COUNT(*) n FROM comments WHERE reviewer_id = ? AND state = 'saved'", r.id)!.n;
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
  for (const review of all("SELECT * FROM reviews WHERE state = 'active' AND v_expected_at IS NOT NULL")) {
    const round = currentRound(review.id);
    if (!round || round.state !== 'closed' || !round.closed_at) continue;
    const at = review.v_expected_at as number;
    const link = `${PUBLIC_URL}/reviews/${review.id}`;
    const v = round.number + 1;
    if (t >= at) {
      if (round.v_missed_for === at) continue;
      const open = one(
        `SELECT COUNT(*) n FROM comments c JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND i.removed_at IS NULL AND c.state = 'sent'
         AND c.status IN ('open','not_yet','preferred_earlier','fix_list')`, review.id,
      )!.n;
      const done = one(
        `SELECT COUNT(*) n FROM comments c JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND i.removed_at IS NULL AND c.state = 'sent' AND c.status = 'done'`, review.id,
      )!.n;
      const questions = one(
        `SELECT COUNT(*) n FROM questions q JOIN comments c ON c.id = q.comment_id JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND q.cleared_at IS NULL`, review.id,
      )!.n;
      const rec = round.record_json ? JSON.parse(round.record_json) : {};
      rec.vExpected = { ...(rec.vExpected ?? {}), at, missed: true, snapshotAt: t, open, done, questions };
      run('UPDATE rounds SET record_json = ?, v_missed_for = ?, v_reminded_for = COALESCE(v_reminded_for, ?) WHERE id = ?', JSON.stringify(rec), at, at, round.id);
      notify({
        reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, link, kind: 'v_expected_missed',
        text: (lang, fmt) => tr(lang, '"v{v} expected" ({date}) has passed and is recorded as missed. You can still send the new version.', { v, date: fmt(at) })
          + ' ' + trn(lang, open, '{n} comment is open.', '{n} comments are open.')
          + (questions ? ' ' + trn(lang, questions, '{n} question is waiting on an answer.', '{n} questions are waiting on an answer.') : ''),
      });
      continue;
    }
    if (round.v_reminded_for === at || t < vExpectedReminderAt(round.closed_at, at)) continue;
    run('UPDATE rounds SET v_reminded_for = ? WHERE id = ?', at, round.id);
    notify({
      reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, link, message: true, kind: 'v_expected_soon',
      text: (lang, fmt) => tr(lang, '"v{v} expected" is {date}.', { v, date: fmt(at) }),
    });
  }
}

/* ---------- More time (grace) ---------- */

export const activeGrace = (roundId: number) => one('SELECT * FROM graces WHERE round_id = ? AND ended_at IS NULL', roundId);

const sentManually = (reviewerId: number, roundId: number, since = 0) =>
  one('SELECT COUNT(*) n FROM reviewer_sends WHERE reviewer_id = ? AND round_id = ? AND automatic = 0 AND sent_at >= ?', reviewerId, roundId, since)!.n > 0;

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
    insert('INSERT INTO graces (round_id, given_at, until, reviewer_ids, approver_decides) VALUES (?,?,?,?,?)',
      round.id, t, until, JSON.stringify(owe.map((r) => r.id)), undecidedItems.length ? 1 : 0);
    run("UPDATE rounds SET state = 'open', grace_until = ?, closed_at = NULL WHERE id = ?", until, round.id);
    const told = new Set<number>();
    const timeText = new Date(until).toISOString();
    for (const r of owe) told.add(r.id);
    if (approver && undecidedItems.length) told.add(approver.id);
    for (const id of told) {
      const r = one('SELECT * FROM reviewers WHERE id = ?', id)!;
      notify({ reviewId, to: { kind: 'reviewer', id }, text: (lang, fmt) => tr(lang, 'Reopened for you until {date}.', { date: fmt(until) }), link: reviewerLink(r.token), message: true, kind: 'grace' });
    }
    void timeText;
    return { until, told: [...told].map((id) => one('SELECT name FROM reviewers WHERE id = ?', id)!.name) };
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
  return all(
    `SELECT d.*, r.name requester_name FROM date_requests d LEFT JOIN reviewers r ON r.id = d.requester_reviewer_id
     WHERE d.review_id = ? ORDER BY d.id DESC LIMIT 20`, reviewId,
  ).map((d) => ({
    id: d.id, kind: d.kind, requesterKind: d.requester_kind, requesterName: d.requester_kind === 'creator' ? creatorOf(reviewId).name : d.requester_name,
    currentAt: d.current_at, proposedAt: d.proposed_at, reason: d.reason, state: d.state, answerReason: d.answer_reason,
    createdAt: d.created_at, answeredAt: d.answered_at, expiresAt: d.current_at,
  }));
}

function expireDateRequests(t: number) {
  for (const d of all("SELECT * FROM date_requests WHERE state = 'pending' AND current_at <= ?", t)) {
    run("UPDATE date_requests SET state = 'expired', answered_at = ? WHERE id = ?", t, d.id);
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
  for (const r of all("SELECT * FROM reviews WHERE state = 'deleted' AND purged_at IS NULL AND deleted_at <= ?", t - RECOVERY_MS)) {
    const items = all('SELECT id FROM items WHERE review_id = ?', r.id).map((i) => i.id);
    const inItems = items.length ? `(${items.join(',')})` : '(NULL)';
    const files = [
      ...all(`SELECT file, display_file, tiles_base FROM versions WHERE item_id IN ${inItems}`).flatMap((v) => [v.file, v.display_file, `${v.file}.words.json`, v.tiles_base && `${v.tiles_base}_files`, v.tiles_base && `${v.tiles_base}.dzi`]),
      ...all(`SELECT crop_file FROM comments WHERE item_id IN ${inItems}`).map((c) => c.crop_file),
      ...all(`SELECT k.file FROM clips k JOIN comments c ON c.id = k.comment_id WHERE c.item_id IN ${inItems}`).map((k) => k.file),
    ].filter(Boolean) as string[];
    for (const f of files) { try { rmSync(path.join(FILES_DIR, f), { force: true, recursive: true }); } catch { /* already gone */ } }
    const reviewerIds = all('SELECT id FROM reviewers WHERE review_id = ?', r.id).map((x) => x.id);
    const inRev = reviewerIds.length ? `(${reviewerIds.join(',')})` : '(NULL)';
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      tx(() => {
        const commentIds = `(SELECT id FROM comments WHERE item_id IN ${inItems})`;
        for (const sql of [
          `DELETE FROM clips WHERE comment_id IN ${commentIds}`, `DELETE FROM replies WHERE comment_id IN ${commentIds}`, `DELETE FROM questions WHERE comment_id IN ${commentIds}`,
          `DELETE FROM comment_events WHERE comment_id IN ${commentIds}`, `DELETE FROM comments WHERE item_id IN ${inItems}`,
          `DELETE FROM decisions WHERE item_id IN ${inItems}`, `DELETE FROM final_files WHERE item_id IN ${inItems}`,
          `DELETE FROM versions WHERE item_id IN ${inItems}`, `DELETE FROM items WHERE review_id = ${r.id}`,
          `DELETE FROM link_opens WHERE reviewer_id IN ${inRev}`, `DELETE FROM item_views WHERE reviewer_id IN ${inRev}`, `DELETE FROM reviewer_sends WHERE reviewer_id IN ${inRev}`,
          `DELETE FROM old_tokens WHERE reviewer_id IN ${inRev}`, `DELETE FROM not_me WHERE reviewer_id IN ${inRev}`,
          `DELETE FROM graces WHERE round_id IN (SELECT id FROM rounds WHERE review_id = ${r.id})`,
          `DELETE FROM date_requests WHERE review_id = ${r.id}`, `DELETE FROM notifications WHERE review_id = ${r.id}`,
          `UPDATE reviewers SET token = 'purged-' || id, contact = '' WHERE review_id = ${r.id}`,
        ]) db.exec(sql);
        run('UPDATE reviews SET purged_at = ? WHERE id = ?', t, r.id);
      });
    } finally { db.exec('PRAGMA foreign_keys = ON'); }
    console.log(`[purge] review ${r.id}`);
  }
}

/* ---------- Storage quota (uploads from the web app and from the agent) ---------- */

export const QUOTA_BYTES = Number(process.env.STORAGE_QUOTA_BYTES ?? 2 * 1024 ** 3);
const mbText = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1024 ** 2))} MB`);

export function storageByReview(creatorId: number) {
  return all(
    `SELECT r.id, r.title, r.created_at,
       COALESCE((SELECT SUM(v.size) FROM versions v JOIN items i ON i.id = v.item_id WHERE i.review_id = r.id), 0)
       + COALESCE((SELECT SUM(k.size) FROM clips k JOIN comments c ON c.id = k.comment_id JOIN items i2 ON i2.id = c.item_id WHERE i2.review_id = r.id AND k.audio_deleted_at IS NULL), 0) bytes
     FROM reviews r WHERE r.creator_id = ? AND r.purged_at IS NULL ORDER BY bytes DESC`, creatorId,
  );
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
  const number = (one('SELECT MAX(number) n FROM versions WHERE item_id = ?', itemId)!.n ?? 0) + 1;
  const id = insert(
    `INSERT INTO versions (item_id, number, kind, file, display_file, original_name, mime, size, width, height, page_count, pages_json, cmyk, has_alpha, round_number, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    itemId, number, s.kind, s.file, s.displayFile, s.originalName, s.mime, s.size, s.width, s.height, s.pageCount,
    s.pages ? JSON.stringify(s.pages) : null, s.cmyk ? 1 : 0, s.hasAlpha ? 1 : 0, roundNumber, now(),
  );
  run("UPDATE versions SET text_state = 'pending' WHERE id = ?", id);
  setTimeout(() => { runTileJobs().catch((e) => console.error('[tiles]', e)); runTextJobs().catch((e) => console.error('[text]', e)); }, 50);
  return id;
}
