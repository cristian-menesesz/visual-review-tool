import { all, columns, insert, one, run, tables } from '../db.js';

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

export const listOf = (commentId: any) =>
  all('SELECT * FROM clips WHERE comment_id = ? ORDER BY id', commentId);

export const nextPendingTranscript = () =>
  one("SELECT * FROM clips WHERE transcript_state = 'pending' AND comment_id IS NOT NULL ORDER BY id LIMIT 1");

export const setTranscriptResult = (text: any, language: any, id: any) =>
  run("UPDATE clips SET transcript = ?, language = ?, transcript_state = 'done' WHERE id = ? AND transcript_state = 'pending'", text, language, id);

export const markTranscriptFailed = (id: any) =>
  run("UPDATE clips SET transcript_state = 'failed' WHERE id = ?", id);

export const expiredAudio = (before: any) =>
  all(`SELECT k.* FROM clips k JOIN comments c ON c.id = k.comment_id JOIN items i ON i.id = c.item_id JOIN reviews r ON r.id = i.review_id
     WHERE k.audio_deleted_at IS NULL AND r.state = 'completed' AND COALESCE(r.completed_at, r.updated_at) <= ?`, before);

export const markAudioDeleted = (at: any, id: any) =>
  run('UPDATE clips SET audio_deleted_at = ? WHERE id = ?', at, id);

export const orphansBefore = (before: any) =>
  all('SELECT * FROM clips WHERE comment_id IS NULL AND created_at <= ?', before);

/** Transcripciones de un comentario, esté donde esté el dato: cualquier tabla con `comment_id` y una columna de transcripción. */
export function transcriptRows(commentId: number): { source: string; row: Row }[] {
  const out: { source: string; row: Row }[] = [];
  for (const table of tables()) {
    if (table === 'comments') continue;
    const cs = columns(table);
    if (!cs.includes('comment_id') || !cs.some((x) => /transcript/i.test(x))) continue;
    for (const row of all(`SELECT * FROM ${table} WHERE comment_id = ? ORDER BY ${cs.includes('position') ? 'position, ' : ''}id`, commentId)) out.push({ source: table, row });
  }
  return out;
}
