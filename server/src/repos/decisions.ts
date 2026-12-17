import { all, insert, now, one } from '../db.js';

/** Repositorio de decisiones sobre un ítem en una ronda: aprobar, aprobar con arreglos, pedir cambios o reabrir. */

export const record = (itemId: number, roundNumber: number, reviewerId: number, decision: string, at: number = now()) =>
  insert('INSERT INTO decisions (item_id, round_number, reviewer_id, decision, created_at) VALUES (?,?,?,?,?)', itemId, roundNumber, reviewerId, decision, at);
export const recordReopen = (itemId: number, roundNumber: number, reviewerId: number, reason: string, at: number) =>
  insert('INSERT INTO decisions (item_id, round_number, reviewer_id, decision, reason, created_at) VALUES (?,?,?,?,?,?)', itemId, roundNumber, reviewerId, 'reopened', reason, at);

export const latest = (itemId: any) =>
  one("SELECT * FROM decisions WHERE item_id = ? AND decision != 'none' ORDER BY id DESC LIMIT 1", itemId);

export const latestInRound = (itemId: any, roundNumber: any) =>
  one('SELECT * FROM decisions WHERE item_id = ? AND round_number = ? ORDER BY id DESC LIMIT 1', itemId, roundNumber);

export const latestWithAuthor = (itemId: any) =>
  one("SELECT d.*, r.name FROM decisions d LEFT JOIN reviewers r ON r.id = d.reviewer_id WHERE item_id = ? AND decision != 'none' ORDER BY d.id DESC LIMIT 1", itemId);

export const latestUpTo = (itemId: any, roundNumber: any) =>
  one("SELECT * FROM decisions WHERE item_id = ? AND round_number <= ? AND decision != 'none' ORDER BY id DESC LIMIT 1", itemId, roundNumber);

export const listWithAuthors = (itemId: any) =>
  all('SELECT d.*, r.name reviewer_name FROM decisions d LEFT JOIN reviewers r ON r.id = d.reviewer_id WHERE item_id = ? ORDER BY d.id', itemId);

export const historyOf = (itemId: any) =>
  all(`SELECT d.*, r.name FROM decisions d LEFT JOIN reviewers r ON r.id = d.reviewer_id WHERE d.item_id = ? ORDER BY d.id`, itemId);
