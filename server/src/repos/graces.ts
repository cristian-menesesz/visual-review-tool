import { insert, one, run } from '../db.js';

/** Repositorio del tiempo extra («gracia») que se da a una ronda cerrada por vencimiento. */

export const activeOf = (roundId: any) =>
  one('SELECT * FROM graces WHERE round_id = ? AND ended_at IS NULL', roundId);

export const end = (endedAt: any, reason: any, id: any) =>
  run('UPDATE graces SET ended_at = ?, end_reason = ? WHERE id = ?', endedAt, reason, id);

export const insertGrace = (roundId: any, givenAt: any, until: any, reviewerIds: any, approverDecides: any) =>
  insert('INSERT INTO graces (round_id, given_at, until, reviewer_ids, approver_decides) VALUES (?,?,?,?,?)', roundId, givenAt, until, reviewerIds, approverDecides);
