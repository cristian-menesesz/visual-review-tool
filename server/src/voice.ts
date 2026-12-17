import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { all, FILES_DIR, now, one, run, token } from './db.js';
import { T } from './i18n.js';
import * as repo from './repos/index.js';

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

export const clipsOf = (commentId: number) => repo.clips.listOf(commentId).map(clipOut);

/* ---------- Transcription queue: one clip at a time, on our own server ---------- */

let busy = false;
export async function runTranscriptions() {
  if (busy) return;
  busy = true;
  try {
    for (;;) {
      const k = repo.clips.nextPendingTranscript();
      if (!k) break;
      try {
        const { transcribe } = await import('./speech.js');
        const hint = repo.reviewers.langOf(k.reviewer_id)?.lang ?? undefined;
        const res = await transcribe(readFileSync(path.join(FILES_DIR, k.file)), { language: hint });
        repo.clips.setTranscriptResult(res.text.trim(), res.language, k.id);
      } catch (e: any) {
        console.error('[transcribe] failed', k.id, e?.message ?? e);
        repo.clips.markTranscriptFailed(k.id);
      }
    }
  } finally { busy = false; }
}

/** Audio is deleted 12 months after the review completes. Transcripts are kept. */
export function expireAudio(t = now()) {
  for (const k of repo.clips.expiredAudio(t - AUDIO_RETENTION_MS)) {
    try { rmSync(path.join(FILES_DIR, k.file), { force: true }); } catch { /* gone */ }
    repo.clips.markAudioDeleted(t, k.id);
  }
}

/** Recordings detached by a discarded comment are kept for its Undo, then removed. */
export function purgeDetachedClips(t = now()) {
  for (const k of repo.clips.orphansBefore(t - 3600e3)) {
    try { rmSync(path.join(FILES_DIR, k.file), { force: true }); } catch { /* gone */ }
    repo.clips.remove(k.id);
  }
}
