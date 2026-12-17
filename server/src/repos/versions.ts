import { all, one, run } from '../db.js';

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
