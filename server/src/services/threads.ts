import { insert, now, one, run, token, tx } from '../db.js';
import { tr } from '../i18n.js';
import { PUBLIC_URL, creatorOf, deliverQuestion, getReview, itemTitleOf, notify, openQuestion, reviewerLink } from '../service.js';
import { fail } from '../errors.js';
import { str } from '../http/input.js';

export type Ask = { targetKind: 'creator' | 'reviewer'; targetReviewerId?: number };

/** Validates an "ask to answer" target: the creator, or an active reviewer of this same review. */
export function parseAsk(raw: any, reviewId: number, author: { kind: 'creator' } | { kind: 'reviewer'; reviewer: any }): Ask | null {
  if (raw == null || raw === false) return null;
  if (typeof raw !== 'object') fail(400, 'Invalid question target');
  if (raw.targetKind === 'creator') {
    if (author.kind === 'creator') fail(400, "You can't ask yourself");
    return { targetKind: 'creator' };
  }
  if (raw.targetKind === 'reviewer') {
    const r = one('SELECT id FROM reviewers WHERE id = ? AND review_id = ? AND removed_at IS NULL', Number(raw.targetReviewerId), reviewId);
    if (!r) fail(400, 'That person is not on this review');
    if (author.kind === 'reviewer' && r!.id === author.reviewer.id) fail(400, "You can't ask yourself");
    return { targetKind: 'reviewer', targetReviewerId: r!.id };
  }
  return fail(400, 'Invalid question target');
}

export function addReply(c: any, author: { kind: 'creator' } | { kind: 'reviewer'; reviewer: any }, rawText: unknown, rawAsk?: unknown) {
  const review = getReview(c.review_id)!;
  if (['archived', 'completed', 'deleted'].includes(review.state)) fail(409, "This review is closed. Your reply wasn't sent.");
  const text = str(rawText).trim().slice(0, 10000);
  if (!text) fail(400, 'Write a reply');
  const ask = parseAsk(rawAsk, review.id, author);
  return tx(() => {
    const t = now();
    const reviewerId = author.kind === 'reviewer' ? author.reviewer.id : null;
    const who = author.kind === 'creator' ? creatorOf(review.id).name : author.reviewer.name;
    const id = insert('INSERT INTO replies (comment_id, author_kind, reviewer_id, text, created_at) VALUES (?,?,?,?,?)', c.id, author.kind, reviewerId, text, t);
    // A reply from the person who was asked clears the question.
    const q = openQuestion(c.id);
    const item = itemTitleOf(c.id);
    // Whoever gets "answered your question" is not also told "replied on your comment".
    let answered: { kind: 'creator' | 'reviewer'; id: number } | null = null;
    if (q && ((q.target_kind === 'creator' && author.kind === 'creator') || (q.target_kind === 'reviewer' && q.target_reviewer_id === reviewerId))) {
      run('UPDATE questions SET cleared_at = ? WHERE id = ?', t, q.id);
      const askerTo = q.asker_kind === 'creator' ? { kind: 'creator' as const, id: review.creator_id } : { kind: 'reviewer' as const, id: q.asker_reviewer_id };
      answered = askerTo;
      notify({ reviewId: review.id, to: askerTo, kind: 'answer', text: (lang) => tr(lang, '{who} answered your question on comment #{n} ({item}).', { who, n: c.number, item }), message: true,
        link: askerTo.kind === 'creator' ? `${PUBLIC_URL}/reviews/${review.id}` : reviewerLink(one('SELECT token FROM reviewers WHERE id = ?', askerTo.id)!.token) });
    } else if (q && ask) {
      // A new question replaces the open one.
      run('UPDATE questions SET cleared_at = ? WHERE id = ?', t, q.id);
    }
    if (ask) {
      const qid = insert('INSERT INTO questions (comment_id, asker_kind, asker_reviewer_id, target_kind, target_reviewer_id, created_at) VALUES (?,?,?,?,?,?)',
        c.id, author.kind, reviewerId, ask.targetKind, ask.targetReviewerId ?? null, t);
      // A question to the creator on an unsent comment is held until the comment is sent.
      if (!(ask.targetKind === 'creator' && c.state !== 'sent')) deliverQuestion(qid);
    } else if (author.kind === 'reviewer') {
      // Ordinary replies are in-app only.
      if (c.state === 'sent' && answered?.kind !== 'creator') notify({ reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'reply', text: (lang) => tr(lang, '{who} replied on comment #{n} ({item})', { who, n: c.number, item }) });
    } else if (c.state === 'sent' && !(answered?.kind === 'reviewer' && answered.id === c.reviewer_id)) {
      notify({ reviewId: review.id, to: { kind: 'reviewer', id: c.reviewer_id }, kind: 'reply', text: (lang) => tr(lang, '{who} replied on your comment #{n} ({item})', { who, n: c.number, item }) });
    }
    return id;
  });
}
