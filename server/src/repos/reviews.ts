import { all, insert, now, one, run } from '../db.js';

/**
 * Repositorio de revisiones: el estado de cada revisión (borrador, activa, archivada, borrada).
 * Las transiciones y sus reglas viven en services/; aquí solo se persiste.
 */

type Row = Record<string, any>;

export const insertReview = (creatorId: number, title: string, draftDueAt: number) => {
  const t = now();
  return insert('INSERT INTO reviews (creator_id, title, state, draft_due_at, created_at, updated_at) VALUES (?,?,?,?,?,?)',
    creatorId, title, 'draft', draftDueAt, t, t);
};
export const setTitle = (id: number, title: string) => run('UPDATE reviews SET title = ?, updated_at = ? WHERE id = ?', title, now(), id);
export const setDraftDue = (id: number, dueAt: number) => run('UPDATE reviews SET draft_due_at = ? WHERE id = ?', dueAt, id);
export const setVExpected = (id: number, at: number) => run('UPDATE reviews SET v_expected_at = ? WHERE id = ?', at, id);

export const archive = (id: number) =>
  run("UPDATE reviews SET prev_state = state, state = 'archived', updated_at = ? WHERE id = ?", now(), id);
/** Vuelve al estado anterior al archivado (activa si no se conoce). */
export const unarchive = (id: number) =>
  run('UPDATE reviews SET state = COALESCE(prev_state, ?), prev_state = NULL, updated_at = ? WHERE id = ?', 'active', now(), id);

export const markDeleted = (id: number) =>
  run("UPDATE reviews SET prev_state = state, state = 'deleted', deleted_at = ?, updated_at = ? WHERE id = ?", now(), now(), id);
export const findRestorable = (id: number, creatorId: number) =>
  one<Row>("SELECT * FROM reviews WHERE id = ? AND creator_id = ? AND state = 'deleted' AND purged_at IS NULL", id, creatorId);
export const restore = (id: number) =>
  run('UPDATE reviews SET state = COALESCE(prev_state, ?), prev_state = NULL, deleted_at = NULL, updated_at = ? WHERE id = ?', 'draft', now(), id);
export const listDeleted = (creatorId: number) =>
  all<Row>("SELECT id, title, deleted_at FROM reviews WHERE creator_id = ? AND state = 'deleted' AND purged_at IS NULL ORDER BY deleted_at DESC", creatorId);

/** Borrado de cuenta: todas las revisiones vivas de la creadora pasan a «borradas» en el mismo instante. */
export const markAllDeleted = (creatorId: number, at: number) => {
  for (const r of all("SELECT id FROM reviews WHERE creator_id = ? AND state != 'deleted'", creatorId))
    run("UPDATE reviews SET prev_state = state, state = 'deleted', deleted_at = ? WHERE id = ?", at, r.id);
};
/** Cancelar el borrado de cuenta: devuelve las revisiones borradas junto con la cuenta. */
export const restoreDeletedWithAccount = (creatorId: number, deletedAt: number) => {
  for (const r of all("SELECT id FROM reviews WHERE creator_id = ? AND state = 'deleted' AND purged_at IS NULL AND deleted_at >= ?", creatorId, deletedAt))
    run('UPDATE reviews SET state = COALESCE(prev_state, ?), deleted_at = NULL WHERE id = ?', 'active', r.id);
};
export const touch = (id: number) => run('UPDATE reviews SET updated_at = ? WHERE id = ?', now(), id);
/** Fecha esperada de la versión siguiente; vacía la borra. */
export const setVExpectedOrClear = (id: number, at: number | null) => run('UPDATE reviews SET v_expected_at = ? WHERE id = ?', at, id);
export const reactivate = (id: number, at: number) => run("UPDATE reviews SET state = 'active', updated_at = ? WHERE id = ?", at, id);

export const find = (id: any) =>
  one('SELECT * FROM reviews WHERE id = ?', id);

export const activate = (updatedAt: any, id: any) =>
  run("UPDATE reviews SET state = 'active', v_expected_at = NULL, updated_at = ? WHERE id = ?", updatedAt, id);

export const complete = (completedAt: any, updatedAt: any, id: any) =>
  run("UPDATE reviews SET state = 'completed', completed_at = ?, updated_at = ? WHERE id = ?", completedAt, updatedAt, id);

export const withExpectedVersion = () =>
  all("SELECT * FROM reviews WHERE state = 'active' AND v_expected_at IS NOT NULL");

export const storageByReview = (creatorId: any) =>
  all(`SELECT r.id, r.title, r.created_at,
       COALESCE((SELECT SUM(v.size) FROM versions v JOIN items i ON i.id = v.item_id WHERE i.review_id = r.id), 0)
       + COALESCE((SELECT SUM(k.size) FROM clips k JOIN comments c ON c.id = k.comment_id JOIN items i2 ON i2.id = c.item_id WHERE i2.review_id = r.id AND k.audio_deleted_at IS NULL), 0) bytes
     FROM reviews r WHERE r.creator_id = ? AND r.purged_at IS NULL ORDER BY bytes DESC`, creatorId);

/** Revisiones borradas cuyo período de recuperación ya terminó. */
export const purgeable = (before: number) =>
  all<Row>("SELECT * FROM reviews WHERE state = 'deleted' AND purged_at IS NULL AND deleted_at <= ?", before);

export const listOfCreator = (creatorId: any, excludedState: any) =>
  all('SELECT * FROM reviews WHERE creator_id = ? AND state != ? ORDER BY updated_at DESC', creatorId, excludedState);

export const titleAndCreatorName = (reviewId: any) =>
  one('SELECT r.title, c.name FROM reviews r JOIN creators c ON c.id = r.creator_id WHERE r.id = ?', reviewId);

export const creatorIdOf = (id: any) =>
  one('SELECT creator_id FROM reviews WHERE id = ?', id);

export const listOfCreatorNotDeleted = (creatorId: any) =>
  all("SELECT * FROM reviews WHERE creator_id = ? AND state != 'deleted' ORDER BY updated_at DESC", creatorId);

export const insertWithDue = (creatorId: any, title: any, state: any, draftDueAt: any, createdAt: any, updatedAt: any) =>
  insert('INSERT INTO reviews (creator_id, title, state, draft_due_at, created_at, updated_at) VALUES (?,?,?,?,?,?)', creatorId, title, state, draftDueAt, createdAt, updatedAt);
