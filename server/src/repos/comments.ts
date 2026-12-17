import { all, one, run } from '../db.js';

/** Repositorio de comentarios (se amplía por etapas: hoy solo las consultas que necesitan otros módulos). */

/** Comentarios guardados o en borrador de un revisor que aún no se enviaron. */
export const unsentCommentsOf = (reviewerId: number) =>
  all<{ id: number }>("SELECT id FROM comments WHERE reviewer_id = ? AND state != 'sent'", reviewerId);

type Row = Record<string, any>;

export const find = (id: number) => one<Row>('SELECT * FROM comments WHERE id = ?', id);
/** El comentario junto con la revisión a la que pertenece. */
export const findWithReview = (id: number) =>
  one<Row>('SELECT c.*, i.review_id FROM comments c JOIN items i ON i.id = c.item_id WHERE c.id = ?', id);
export const findOfReviewer = (id: number, reviewerId: number) =>
  one<Row>('SELECT * FROM comments WHERE id = ? AND reviewer_id = ?', id, reviewerId);
export const countOnItem = (itemId: number) => one<Row>('SELECT COUNT(*) n FROM comments WHERE item_id = ?', itemId)!.n as number;
/** Comentarios del ítem que ya no son borradores (guardados o enviados). */
export const countNonDraftOnItem = (itemId: number) =>
  one<Row>("SELECT COUNT(*) n FROM comments WHERE item_id = ? AND state != 'draft'", itemId)!.n as number;
export const countInRound = (itemId: number, roundNumber: number) =>
  one<Row>('SELECT COUNT(*) n FROM comments WHERE item_id = ? AND round_number = ?', itemId, roundNumber)!.n as number;
export const markDone = (id: number, note: string | null) => run("UPDATE comments SET status = 'done', done_note = ? WHERE id = ?", note, id);
export const setStatusClearingNote = (id: number, status: string) => run('UPDATE comments SET status = ?, done_note = NULL WHERE id = ?', status, id);
/** Clip de voz de un revisor junto con el estado de su comentario. */
export const findClipOfReviewer = (id: number, reviewerId: number) =>
  one<Row>('SELECT k.*, c.state comment_state FROM clips k JOIN comments c ON c.id = k.comment_id WHERE k.id = ? AND k.reviewer_id = ?', id, reviewerId);
