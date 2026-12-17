import { all, insert, one, run } from '../db.js';

/** Repositorio de rondas: prórrogas, envíos de los revisores y comentarios que pasan de una ronda a otra. */

type Row = Record<string, any>;

export const gracesOfRound = (roundId: number) => all<Row>('SELECT * FROM graces WHERE round_id = ? ORDER BY id', roundId);
/** ¿Este revisor ya envió a mano sus comentarios en la ronda? */
export const hasSentManually = (reviewerId: number, roundId: number) =>
  !!one('SELECT 1 x FROM reviewer_sends WHERE reviewer_id = ? AND round_id = ? AND automatic = 0', reviewerId, roundId);
/** Comentarios enviados que siguen sin resolverse y pasan a la ronda siguiente. */
export const carriedOverCommentIds = (reviewId: number) =>
  all<Row>("SELECT c.id FROM comments c JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND c.state = 'sent' AND c.status IN ('open','not_yet','preferred_earlier','done')", reviewId)
    .map((c) => c.id as number);
export const find = (id: number) => one<Row>('SELECT * FROM rounds WHERE id = ?', id);
/** Mueve el límite de comentarios de una ronda y permite que vuelva a recordarse. */
export const setDueDate = (id: number, dueAt: number) => run('UPDATE rounds SET due_at = ?, reminded = 0 WHERE id = ?', dueAt, id);
/** ¿Este revisor ya envió sus comentarios en la ronda (a mano o automáticamente)? */
export const hasSent = (reviewerId: number, roundId: number) =>
  (one<Row>('SELECT COUNT(*) n FROM reviewer_sends WHERE reviewer_id = ? AND round_id = ?', reviewerId, roundId)!.n as number) > 0;

export const latestOf = (reviewId: any) =>
  one('SELECT * FROM rounds WHERE review_id = ? ORDER BY number DESC LIMIT 1', reviewId);

export const stateOfItemRound = (itemId: any, roundNumber: any) =>
  one('SELECT state FROM rounds WHERE review_id = (SELECT review_id FROM items WHERE id = ?) AND number = ?', itemId, roundNumber);

export const insertSend = (reviewerId: any, roundId: any, sentAt: any, count: any, automatic: any) =>
  insert('INSERT INTO reviewer_sends (reviewer_id, round_id, sent_at, count, automatic) VALUES (?,?,?,?,?)', reviewerId, roundId, sentAt, count, automatic);

export const setRecord = (recordJson: any, id: any) =>
  run('UPDATE rounds SET record_json = ? WHERE id = ?', recordJson, id);

export const insertRound = (reviewId: any, number: any, state: any, dueAt: any, openedAt: any) =>
  insert('INSERT INTO rounds (review_id, number, state, due_at, opened_at) VALUES (?,?,?,?,?)', reviewId, number, state, dueAt, openedAt);

export const sendCount = (reviewerId: any, roundId: any) =>
  one('SELECT COUNT(*) n FROM reviewer_sends WHERE reviewer_id = ? AND round_id = ?', reviewerId, roundId);

export const close = (state: any, closedAt: any, closeReason: any, recordJson: any, id: any) =>
  run('UPDATE rounds SET state = ?, closed_at = ?, close_reason = ?, record_json = ?, grace_until = NULL WHERE id = ?', state, closedAt, closeReason, recordJson, id);

export const dueBy = (at: any) =>
  all("SELECT * FROM rounds WHERE state = 'open' AND COALESCE(grace_until, due_at) <= ?", at);

export const needingReminder = () =>
  all("SELECT * FROM rounds WHERE state = 'open' AND reminded = 0 AND grace_until IS NULL");

export const markReminded = (id: any) =>
  run('UPDATE rounds SET reminded = 1 WHERE id = ?', id);

export const setVersionMiss = (recordJson: any, missedFor: any, remindedFor: any, id: any) =>
  run('UPDATE rounds SET record_json = ?, v_missed_for = ?, v_reminded_for = COALESCE(v_reminded_for, ?) WHERE id = ?', recordJson, missedFor, remindedFor, id);

export const setVersionReminded = (at: any, id: any) =>
  run('UPDATE rounds SET v_reminded_for = ? WHERE id = ?', at, id);

export const manualSendsSince = (reviewerId: any, roundId: any, since: any) =>
  one('SELECT COUNT(*) n FROM reviewer_sends WHERE reviewer_id = ? AND round_id = ? AND automatic = 0 AND sent_at >= ?', reviewerId, roundId, since);

export const reopenWithGrace = (until: any, id: any) =>
  run("UPDATE rounds SET state = 'open', grace_until = ?, closed_at = NULL WHERE id = ?", until, id);

export const listOf = (reviewId: any) =>
  all('SELECT * FROM rounds WHERE review_id = ? ORDER BY number', reviewId);

export const sendsOf = (reviewerId: any, roundId: any) =>
  all('SELECT * FROM reviewer_sends WHERE reviewer_id = ? AND round_id = ? ORDER BY id', reviewerId, roundId);

export const countSenders = (roundId: any) =>
  one('SELECT COUNT(DISTINCT reviewer_id) n FROM reviewer_sends WHERE round_id = ?', roundId);

export const stateOf = (reviewId: any, roundNumber: any) =>
  one('SELECT state FROM rounds WHERE review_id = ? AND number = ?', reviewId, roundNumber);
