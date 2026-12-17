import { all, insert, now, one, run } from '../db.js';

/** Repositorio de ítems de una revisión (cada ítem es un archivo que se revisa) y de sus archivos finales. */

type Row = Record<string, any>;

export const findLive = (id: number) => one<Row>('SELECT * FROM items WHERE id = ? AND removed_at IS NULL', id);
export const findLiveIn = (id: number, reviewId: number) =>
  one<Row>('SELECT * FROM items WHERE id = ? AND review_id = ? AND removed_at IS NULL', id, reviewId);
export const countLive = (reviewId: number) =>
  one<Row>('SELECT COUNT(*) n FROM items WHERE review_id = ? AND removed_at IS NULL', reviewId)!.n as number;
export const nextPosition = (reviewId: number) =>
  ((one<Row>('SELECT MAX(position) n FROM items WHERE review_id = ?', reviewId)!.n as number | null) ?? 0) + 1;
export const insertItem = (reviewId: number, title: string, position: number) =>
  insert('INSERT INTO items (review_id, title, position, created_at) VALUES (?,?,?,?)', reviewId, title, position, now());
export const setTitle = (id: number, title: string) => run('UPDATE items SET title = ? WHERE id = ?', title, id);
export const markRemoved = (id: number) => run('UPDATE items SET removed_at = ? WHERE id = ?', now(), id);
export const insertFinalFile = (itemId: number, versionId: number) =>
  insert('INSERT INTO final_files (item_id, version_id, created_at) VALUES (?,?,?)', itemId, versionId, now());

export const liveOf = (reviewId: any) =>
  all('SELECT * FROM items WHERE review_id = ? AND removed_at IS NULL ORDER BY position, id', reviewId);

export const finalFileOf = (itemId: any) =>
  one('SELECT id FROM final_files WHERE item_id = ?', itemId);

export const lastNumber = (itemId: any) =>
  one('SELECT last_number n FROM items WHERE id = ?', itemId);

export const setLastNumber = (lastNumber: any, itemId: any) =>
  run('UPDATE items SET last_number = ? WHERE id = ?', lastNumber, itemId);
