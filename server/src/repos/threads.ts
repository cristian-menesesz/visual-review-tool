import { all, insert, now, one, run } from '../db.js';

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

export const undeliveredOf = (commentId: any) =>
  all('SELECT * FROM questions WHERE comment_id = ? AND cleared_at IS NULL AND delivered_at IS NULL', commentId);

export const removeRepliesOf = (commentId: any) =>
  run('DELETE FROM replies WHERE comment_id = ?', commentId);

export const removeQuestionsOf = (commentId: any) =>
  run('DELETE FROM questions WHERE comment_id = ?', commentId);

export const findQuestion = (id: any) =>
  one('SELECT * FROM questions WHERE id = ?', id);

export const markDelivered = (at: any, id: any) =>
  run('UPDATE questions SET delivered_at = ? WHERE id = ?', at, id);

export const deliveredNotMessaged = () =>
  all(`SELECT q.*, i.review_id FROM questions q JOIN comments c ON c.id = q.comment_id JOIN items i ON i.id = c.item_id
     WHERE q.delivered_at IS NOT NULL AND q.messaged_at IS NULL ORDER BY q.delivered_at, q.id`);

export const markMessaged = (at: any, burstId: any, id: any) =>
  run('UPDATE questions SET messaged_at = ?, burst_id = ? WHERE id = ?', at, burstId, id);

export const dueForReminder = (before: any) =>
  all(`SELECT q.*, i.review_id, c.number FROM questions q JOIN comments c ON c.id = q.comment_id JOIN items i ON i.id = c.item_id
     WHERE q.burst_id IS NOT NULL AND q.reminded_at IS NULL AND q.messaged_at IS NOT NULL
       AND q.burst_id IN (SELECT burst_id FROM questions WHERE id = burst_id AND delivered_at <= ?)`, before);

export const markReminded = (at: any, id: any) =>
  run('UPDATE questions SET reminded_at = ? WHERE id = ?', at, id);

export const countOpenOfReview = (reviewId: any) =>
  one(`SELECT COUNT(*) n FROM questions q JOIN comments c ON c.id = q.comment_id JOIN items i ON i.id = c.item_id
     WHERE i.review_id = ? AND q.cleared_at IS NULL`, reviewId);

export const openQuestionOf = (commentId: any) =>
  one('SELECT * FROM questions WHERE comment_id = ? AND cleared_at IS NULL ORDER BY id DESC LIMIT 1', commentId);

export const repliesOf = (commentId: any) =>
  all('SELECT p.*, r.name reviewer_name, t.name via_name FROM replies p LEFT JOIN reviewers r ON r.id = p.reviewer_id LEFT JOIN agent_tokens t ON t.id = p.via_token_id WHERE comment_id = ? ORDER BY p.id', commentId);

export const insertReplyVia = (commentId: any, authorKind: any, reviewerId: any, text: any, createdAt: any, viaTokenId: any) =>
  insert('INSERT INTO replies (comment_id, author_kind, reviewer_id, text, created_at, via_token_id) VALUES (?,?,?,?,?,?)', commentId, authorKind, reviewerId, text, createdAt, viaTokenId);

export const markCleared = (at: any, id: any) =>
  run('UPDATE questions SET cleared_at = ? WHERE id = ?', at, id);

export const countAskedToCreator = (reviewId: any) =>
  one(`SELECT COUNT(*) n FROM questions q JOIN comments c ON c.id = q.comment_id JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND q.cleared_at IS NULL AND q.target_kind = 'creator' AND c.state = 'sent'`, reviewId);

export const insertCreatorReplyVia = (commentId: any, authorKind: any, text: any, createdAt: any, viaTokenId: any) =>
  insert('INSERT INTO replies (comment_id, author_kind, text, created_at, via_token_id) VALUES (?,?,?,?,?)', commentId, authorKind, text, createdAt, viaTokenId);
