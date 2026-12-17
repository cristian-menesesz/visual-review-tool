import { insert, now, one, run } from '../db.js';

/** Repositorio de respuestas y preguntas dentro de la conversación de un comentario. */

type Row = Record<string, any>;

export const clearQuestion = (id: number, at: number = now()) => run('UPDATE questions SET cleared_at = ? WHERE id = ?', at, id);
export const insertReply = (commentId: number, authorKind: string, reviewerId: number | null, text: string, at: number) =>
  insert('INSERT INTO replies (comment_id, author_kind, reviewer_id, text, created_at) VALUES (?,?,?,?,?)', commentId, authorKind, reviewerId, text, at);
/** Nota que la creadora deja al marcar «hecho»: queda como respuesta suya. */
export const insertCreatorNote = (commentId: number, text: string) =>
  insert('INSERT INTO replies (comment_id, author_kind, text, created_at) VALUES (?,?,?,?)', commentId, 'creator', text, now());
export const insertQuestion = (commentId: number, askerKind: string, askerReviewerId: number | null, targetKind: string, targetReviewerId: number | null, at: number) =>
  insert('INSERT INTO questions (comment_id, asker_kind, asker_reviewer_id, target_kind, target_reviewer_id, created_at) VALUES (?,?,?,?,?,?)',
    commentId, askerKind, askerReviewerId, targetKind, targetReviewerId, at);
/** Último «marcado como hecho» de un comentario, para saber si se puede deshacer. */
export const lastDoneEvent = (commentId: number) =>
  one<Row>("SELECT event, round_number FROM comment_events WHERE comment_id = ? AND event LIKE 'marked done%' ORDER BY id DESC LIMIT 1", commentId);
