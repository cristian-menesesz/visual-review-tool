import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { all, FILES_DIR, now, one, run, token } from './db.js';
import { T } from './i18n.js';

/** Recordings are stored as 16-bit mono WAV, as recorded by the browser. */
export const MAX_CLIP_MS = 5 * 60e3 + 15e3;
export const AUDIO_RETENTION_MS = 365 * 24 * 3600e3;

export function storeClip(buf: Buffer) {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error(T('This recording could not be read'));
  mkdirSync(path.join(FILES_DIR, 'audio'), { recursive: true });
  const file = `audio/${token(12)}.wav`;
  writeFileSync(path.join(FILES_DIR, file), buf);
  return file;
}

export const clipOut = (k: any) => ({
  id: k.id, clientId: k.client_id, url: k.audio_deleted_at ? null : `/files/${k.file}`, durationMs: k.duration_ms,
  transcript: k.transcript, transcriptState: k.transcript_state, language: k.language, createdAt: k.created_at,
});

export const clipsOf = (commentId: number) => all('SELECT * FROM clips WHERE comment_id = ? ORDER BY id', commentId).map(clipOut);

/* ---------- Transcription queue: one clip at a time, on our own server ---------- */

let busy = false;
export async function runTranscriptions() {
  if (busy) return;
  busy = true;
  try {
    for (;;) {
      const k = one("SELECT * FROM clips WHERE transcript_state = 'pending' AND comment_id IS NOT NULL ORDER BY id LIMIT 1");
      if (!k) break;
      try {
        const { transcribe } = await import('./speech.js');
        const hint = one('SELECT lang FROM reviewers WHERE id = ?', k.reviewer_id)?.lang ?? undefined;
        const res = await transcribe(readFileSync(path.join(FILES_DIR, k.file)), { language: hint });
        run("UPDATE clips SET transcript = ?, language = ?, transcript_state = 'done' WHERE id = ? AND transcript_state = 'pending'", res.text.trim(), res.language, k.id);
      } catch (e: any) {
        console.error('[transcribe] failed', k.id, e?.message ?? e);
        run("UPDATE clips SET transcript_state = 'failed' WHERE id = ?", k.id);
      }
    }
  } finally { busy = false; }
}

/** Audio is deleted 12 months after the review completes. Transcripts are kept. */
export function expireAudio(t = now()) {
  for (const k of all(
    `SELECT k.* FROM clips k JOIN comments c ON c.id = k.comment_id JOIN items i ON i.id = c.item_id JOIN reviews r ON r.id = i.review_id
     WHERE k.audio_deleted_at IS NULL AND r.state = 'completed' AND COALESCE(r.completed_at, r.updated_at) <= ?`, t - AUDIO_RETENTION_MS,
  )) {
    try { rmSync(path.join(FILES_DIR, k.file), { force: true }); } catch { /* gone */ }
    run('UPDATE clips SET audio_deleted_at = ? WHERE id = ?', t, k.id);
  }
}

/** Recordings detached by a discarded comment are kept for its Undo, then removed. */
export function purgeDetachedClips(t = now()) {
  for (const k of all('SELECT * FROM clips WHERE comment_id IS NULL AND created_at <= ?', t - 3600e3)) {
    try { rmSync(path.join(FILES_DIR, k.file), { force: true }); } catch { /* gone */ }
    run('DELETE FROM clips WHERE id = ?', k.id);
  }
}
