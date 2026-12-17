import { insert, now, one, run, token } from '../db.js';
import { Lang, T, tr } from '../i18n.js';
import { Fmt, PUBLIC_URL, approverOf, creatorOf, currentRound, notify, reviewerLink } from '../service.js';
import { fail } from '../errors.js';
import { HOUR, str } from '../http/input.js';

/* ---------- Asking to move a date ---------- */

export type Who = { kind: 'creator' } | { kind: 'reviewer'; reviewer: any };

export function createDateRequest(review: any, who: Who, body: any) {
  const round = currentRound(review.id);
  if (!round || review.state !== 'active') fail(409, 'Dates can be moved only on an active review');
  const kind = body.kind === 'v_expected' ? 'v_expected' : body.kind === 'due' ? 'due' : fail(400, 'Which date?');
  const at = Number(body.at);
  const reason = str(body.reason).trim().slice(0, 2000);
  if (!reason) fail(400, 'Say why the date should move');
  let current: number;
  if (kind === 'due') {
    if (round!.state !== 'open' || round!.grace_until) fail(409, 'The feedback due date can be moved only while the round is open');
    current = round!.due_at;
    if (!(at >= now() + HOUR - 60e3)) fail(400, 'The new due date must be at least 1 hour from now');
  } else {
    if (!review.v_expected_at) fail(409, 'There is no "v2 expected" date to move');
    if (who.kind === 'reviewer' && round!.state === 'open') fail(409, 'You can still change "v2 expected" directly until the round closes');
    current = review.v_expected_at;
    if (!(at > now())) fail(400, 'Pick a date in the future');
  }
  if (current! <= now()) fail(409, 'That date has already arrived');
  if (at === current!) fail(400, 'Pick a different date');
  if (one("SELECT id FROM date_requests WHERE review_id = ? AND kind = ? AND state = 'pending'", review.id, kind))
    fail(409, 'There is already a pending request for this date');
  const id = insert(
    'INSERT INTO date_requests (review_id, round_id, kind, requester_kind, requester_reviewer_id, current_at, proposed_at, reason, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    review.id, round!.id, kind, who.kind, who.kind === 'reviewer' ? who.reviewer.id : null, current!, at, reason, now(),
  );
  const asks = (name: string) => (lang: Lang, fmt: Fmt) => {
    const vars = { name, v: round!.number + 1, from: fmt(current!), to: fmt(at), reason };
    return kind === 'due'
      ? tr(lang, '{name} asks to move the feedback due date from {from} to {to}: "{reason}"', vars)
      : tr(lang, '{name} asks to move "v{v} expected" from {from} to {to}: "{reason}"', vars);
  };
  if (who.kind === 'creator') {
    const approver = approverOf(review.id);
    if (approver) notify({ reviewId: review.id, to: { kind: 'reviewer', id: approver.id }, kind: 'date_request', text: asks(creatorOf(review.id).name), link: reviewerLink(approver.token), message: true });
  } else {
    notify({ reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'date_request', text: asks(who.reviewer.name), link: `${PUBLIC_URL}/reviews/${review.id}`, message: true });
  }
  return id;
}

export function answerDateRequest(review: any, who: Who, id: number, body: any) {
  const d = one('SELECT * FROM date_requests WHERE id = ? AND review_id = ?', id, review.id);
  if (!d) fail(404, 'Request not found');
  if (d!.state !== 'pending') {
    const already: Record<string, string> = {
      accepted: T('This request was already accepted'), declined: T('This request was already declined'),
      withdrawn: T('This request was already withdrawn'), expired: T('This request was already expired'),
    };
    fail(409, already[d!.state] ?? T('This request was already {state}'), { state: d!.state });
  }
  const mine = who.kind === d!.requester_kind;
  const t = now();
  const requesterTo = d!.requester_kind === 'creator' ? { kind: 'creator' as const, id: review.creator_id } : { kind: 'reviewer' as const, id: d!.requester_reviewer_id };
  const whoName = who.kind === 'creator' ? creatorOf(review.id).name : who.reviewer.name;
  if (body.withdraw) {
    if (!mine) fail(403, 'Only the person who asked can withdraw it');
    run("UPDATE date_requests SET state = 'withdrawn', answered_at = ? WHERE id = ?", t, d!.id);
    return;
  }
  if (mine) fail(403, 'The other side answers this request');
  if (body.accept) {
    if (d!.kind === 'due') {
      const round = one('SELECT * FROM rounds WHERE id = ?', d!.round_id)!;
      if (round.state !== 'open') fail(409, 'The round has already closed');
      if (d!.proposed_at < t + 60e3) fail(409, 'The proposed date has already passed');
      run('UPDATE rounds SET due_at = ?, reminded = 0 WHERE id = ?', d!.proposed_at, round.id);
    } else run('UPDATE reviews SET v_expected_at = ? WHERE id = ?', d!.proposed_at, review.id);
    run("UPDATE date_requests SET state = 'accepted', answer_reason = ?, answered_at = ? WHERE id = ?", str(body.reason).trim() || null, t, d!.id);
    notify({
      reviewId: review.id, to: requesterTo, message: true, kind: 'date_request_accepted',
      text: (lang, fmt) => d!.kind === 'due'
        ? tr(lang, '{name} accepted: the feedback due date is now {date}.', { name: whoName, date: fmt(d!.proposed_at) })
        : tr(lang, '{name} accepted: "v2 expected" is now {date}.', { name: whoName, date: fmt(d!.proposed_at) }),
    });
  } else {
    run("UPDATE date_requests SET state = 'declined', answer_reason = ?, answered_at = ? WHERE id = ?", str(body.reason).trim() || null, t, d!.id);
    const why = str(body.reason).trim();
    notify({
      reviewId: review.id, to: requesterTo, message: true, kind: 'date_request_declined',
      text: (lang, fmt) => {
        const vars = { name: whoName, reason: why, date: fmt(d!.current_at) };
        if (d!.kind === 'due') return why
          ? tr(lang, '{name} declined moving the feedback due date: "{reason}". The date stays {date}.', vars)
          : tr(lang, '{name} declined moving the feedback due date. The date stays {date}.', vars);
        return why
          ? tr(lang, '{name} declined moving "v2 expected": "{reason}". The date stays {date}.', vars)
          : tr(lang, '{name} declined moving "v2 expected". The date stays {date}.', vars);
      },
    });
  }
}
