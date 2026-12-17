import { all, insert, one, run } from '../db.js';

/** Repositorio de grabaciones de voz de los comentarios. */

type Row = Record<string, any>;

export const find = (id: number) => one<Row>('SELECT * FROM clips WHERE id = ?', id);
/** Una grabación ya subida desde el mismo dispositivo (el identificador lo da el cliente). */
export const findByClientId = (reviewerId: number, clientId: string) =>
  one<Row>('SELECT * FROM clips WHERE reviewer_id = ? AND client_id = ?', reviewerId, clientId);
export const insertClip = (commentId: number, reviewerId: number, clientId: string | null, file: string, size: number, durationMs: number, createdAt: number) =>
  insert('INSERT INTO clips (comment_id, reviewer_id, client_id, file, size, duration_ms, created_at) VALUES (?,?,?,?,?,?,?)',
    commentId, reviewerId, clientId, file, size, durationMs, createdAt);
/** Asocia a un comentario las grabaciones sueltas del mismo revisor. */
export const attachToComment = (clipId: number, reviewerId: number, commentId: number) =>
  run('UPDATE clips SET comment_id = ? WHERE id = ? AND reviewer_id = ? AND comment_id IS NULL', commentId, clipId, reviewerId);
export const setTranscript = (id: number, transcript: string) =>
  run("UPDATE clips SET transcript = ?, transcript_state = 'done' WHERE id = ?", transcript, id);
export const remove = (id: number) => run('DELETE FROM clips WHERE id = ?', id);

export const countOf = (commentId: any) =>
  one('SELECT COUNT(*) n FROM clips WHERE comment_id = ?', commentId);

export const detachFrom = (commentId: any) =>
  run('UPDATE clips SET comment_id = NULL WHERE comment_id = ?', commentId);

export const filesOf = (commentId: any) =>
  all('SELECT file FROM clips WHERE comment_id = ?', commentId);

export const removeOf = (commentId: any) =>
  run('DELETE FROM clips WHERE comment_id = ?', commentId);
