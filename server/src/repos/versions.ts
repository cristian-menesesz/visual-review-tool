import { all, insert, one, run } from '../db.js';

/** Repositorio de versiones de un ítem. `round_number` vacío significa «versión pendiente de enviar». */

type Row = Record<string, any>;

export const find = (id: number) => one<Row>('SELECT * FROM versions WHERE id = ?', id);
export const latest = (itemId: number) =>
  one<Row>('SELECT * FROM versions WHERE item_id = ? ORDER BY number DESC LIMIT 1', itemId);
/** Última versión que ya salió en alguna ronda. */
export const latestSent = (itemId: number) =>
  one<Row>('SELECT * FROM versions WHERE item_id = ? AND round_number IS NOT NULL ORDER BY number DESC LIMIT 1', itemId);
/** Quiénes ya abrieron una versión concreta (para avisarles si se reemplaza el archivo). */
export const openedBy = (itemId: number, versionId: number) =>
  all<Row>('SELECT reviewer_id FROM item_views WHERE item_id = ? AND version_id = ?', itemId, versionId).map((w) => w.reviewer_id as number);
export const remove = (id: number) => run('DELETE FROM versions WHERE id = ?', id);
export const setNumber = (id: number, n: number) => run('UPDATE versions SET number = ? WHERE id = ?', n, id);
export const removePending = (itemId: number) => run('DELETE FROM versions WHERE item_id = ? AND round_number IS NULL', itemId);
/** Descarta la versión pendiente, pero nunca la primera. */
export const removePendingBeyondFirst = (itemId: number) =>
  run('DELETE FROM versions WHERE item_id = ? AND round_number IS NULL AND number > 1', itemId);
export const findSentOfItem = (id: number, itemId: number) =>
  one<Row>('SELECT id FROM versions WHERE id = ? AND item_id = ? AND round_number IS NOT NULL', id, itemId);
/** Última versión enviada, con desempate por identificador. */
export const latestSentById = (itemId: number) =>
  one<Row>('SELECT id FROM versions WHERE item_id = ? AND round_number IS NOT NULL ORDER BY number DESC, id DESC LIMIT 1', itemId);

export const assignRound = (roundNumber: any, reviewId: any) =>
  run('UPDATE versions SET round_number = ? WHERE round_number IS NULL AND item_id IN (SELECT id FROM items WHERE review_id = ?)', roundNumber, reviewId);

export const maxNumber = (itemId: any) =>
  one('SELECT MAX(number) n FROM versions WHERE item_id = ?', itemId);

export const insertVersion = (itemId: any, number: any, kind: any, file: any, displayFile: any, originalName: any, mime: any, size: any, width: any, height: any, pageCount: any, pagesJson: any, cmyk: any, hasAlpha: any, roundNumber: any, createdAt: any) =>
  insert(`INSERT INTO versions (item_id, number, kind, file, display_file, original_name, mime, size, width, height, page_count, pages_json, cmyk, has_alpha, round_number, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, itemId, number, kind, file, displayFile, originalName, mime, size, width, height, pageCount, pagesJson, cmyk, hasAlpha, roundNumber, createdAt);

export const markTextPending = (id: any) =>
  run("UPDATE versions SET text_state = 'pending' WHERE id = ?", id);
