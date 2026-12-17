import { insert, now } from '../db.js';

/** Repositorio de decisiones sobre un ítem en una ronda: aprobar, aprobar con arreglos, pedir cambios o reabrir. */

export const record = (itemId: number, roundNumber: number, reviewerId: number, decision: string, at: number = now()) =>
  insert('INSERT INTO decisions (item_id, round_number, reviewer_id, decision, created_at) VALUES (?,?,?,?,?)', itemId, roundNumber, reviewerId, decision, at);
export const recordReopen = (itemId: number, roundNumber: number, reviewerId: number, reason: string, at: number) =>
  insert('INSERT INTO decisions (item_id, round_number, reviewer_id, decision, reason, created_at) VALUES (?,?,?,?,?,?)', itemId, roundNumber, reviewerId, 'reopened', reason, at);
