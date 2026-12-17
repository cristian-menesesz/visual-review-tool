import { all, insert, now, one, run } from '../db.js';

/** Repositorio de solicitudes para mover una fecha (límite de comentarios o «v2 esperada»). */

type Row = Record<string, any>;

export const findPending = (reviewId: number, kind: string) =>
  one<Row>("SELECT id FROM date_requests WHERE review_id = ? AND kind = ? AND state = 'pending'", reviewId, kind);
export const find = (id: number, reviewId: number) =>
  one<Row>('SELECT * FROM date_requests WHERE id = ? AND review_id = ?', id, reviewId);
export const insertRequest = (r: { reviewId: number; roundId: number; kind: string; requesterKind: string; requesterReviewerId: number | null; currentAt: number; proposedAt: number; reason: string }) =>
  insert('INSERT INTO date_requests (review_id, round_id, kind, requester_kind, requester_reviewer_id, current_at, proposed_at, reason, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    r.reviewId, r.roundId, r.kind, r.requesterKind, r.requesterReviewerId, r.currentAt, r.proposedAt, r.reason, now());
export const withdraw = (id: number, at: number) =>
  run("UPDATE date_requests SET state = 'withdrawn', answered_at = ? WHERE id = ?", at, id);
export const accept = (id: number, reason: string | null, at: number) =>
  run("UPDATE date_requests SET state = 'accepted', answer_reason = ?, answered_at = ? WHERE id = ?", reason, at, id);
export const decline = (id: number, reason: string | null, at: number) =>
  run("UPDATE date_requests SET state = 'declined', answer_reason = ?, answered_at = ? WHERE id = ?", reason, at, id);

export const recentOf = (reviewId: any) =>
  all(`SELECT d.*, r.name requester_name FROM date_requests d LEFT JOIN reviewers r ON r.id = d.requester_reviewer_id
     WHERE d.review_id = ? ORDER BY d.id DESC LIMIT 20`, reviewId);

export const pendingDueBy = (at: any) =>
  all("SELECT * FROM date_requests WHERE state = 'pending' AND current_at <= ?", at);

export const expire = (at: any, id: any) =>
  run("UPDATE date_requests SET state = 'expired', answered_at = ? WHERE id = ?", at, id);
