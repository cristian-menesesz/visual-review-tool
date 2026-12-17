import type { FastifyInstance } from 'fastify';
import path from 'node:path';
import { rmSync } from 'node:fs';
import { cutCrop } from '../crops.js';
import { FILES_DIR, now, tx } from '../db.js';
import * as clips from '../repos/clips.js';
import * as comments from '../repos/comments.js';
import { forReviewer } from '../repos/notifications.js';
import * as threads from '../repos/threads.js';
import { lastLinkOpen, recordLinkOpen } from '../repos/reviewers.js';
import * as versions from '../repos/versions.js';
import { tr } from '../i18n.js';
import { commentEvent, creatorOf, currentRound, dateRequestPayload, deleteComment, hasContent, itemTitleOf, nextNumber, notify, openQuestion, roundAccess, unionBox } from '../service.js';
import { reviewPayload } from '../view.js';
import { MAX_CLIP_MS, clipOut, runTranscriptions, storeClip } from '../voice.js';
import { fail } from '../errors.js';
import { commentWithReview, draftTarget, ownClip, ownComment, requireOpenRound, reviewerFrom } from '../http/guards.js';
import { MAX_TEXT, device, str } from '../http/input.js';
import { cleanMarks } from '../services/marks.js';
import { addReply } from '../services/threads.js';

export function registerReviewerComments(app: FastifyInstance) {
  app.get('/api/r/:token', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (review.state === 'draft') fail(409, 'not_sent', undefined, { reviewTitle: review.title, creatorName: creatorOf(review.id).name });
    // A new open is recorded on another device type, or after 30 minutes on the same one.
    const last = lastLinkOpen(reviewer.id);
    const dev = device(req.headers['user-agent']);
    if (!last || last.device !== dev || now() - last.at > 30 * 60e3) recordLinkOpen(reviewer.id, dev);
    const payload = reviewPayload(review.id, { kind: 'reviewer', reviewer });
    const notifications = forReviewer(reviewer.id);
    const access = roundAccess(reviewer, currentRound(review.id));
    return { ...payload, notifications, access, dateRequests: reviewer.role === 'approver' ? dateRequestPayload(review.id) : [] };
  });

  /** Autosaved draft of the open comment. */
  app.put('/api/r/:token/comments/draft', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    const round = requireOpenRound(review, reviewer);
    const { id, itemId, page = 1, text = '', marks = [], general = false } = req.body as any;
    // Nothing a person wrote is silently cut: too long is refused so they can shorten it themselves.
    if (str(text).length > MAX_TEXT) fail(400, 'Keep the comment under {n} characters', { n: MAX_TEXT });
    const marksClean = cleanMarks(marks);
    const t = now();
    if (id) {
      const c = ownComment(reviewer, id);
      if (c.state === 'sent') fail(409, 'Sent comments can\'t be changed');
      const newText = str(text).slice(0, 10000);
      const newMarks = JSON.stringify(marksClean);
      const changed = newText !== c.text || newMarks !== c.marks_json || (general ? 1 : 0) !== c.general;
      if (!changed) return { id: c.id };
      // "edited" only when the content changed after co-reviewers could see it.
      const visible = c.state === 'saved' && c.visible_since;
      comments.updateContent(c.id, newText, newMarks, !!general, visible ? 1 : c.edited);
      return { id: c.id };
    }
    const target = draftTarget(review, round, itemId, page);
    const newId = comments.insertDraft({
      itemId: target.item.id, reviewerId: reviewer.id, versionId: target.v.id, page: target.page, roundNumber: round.number,
      text: str(text).slice(0, 10000), marksJson: JSON.stringify(marksClean), general: !!general,
    });
    return { id: newId };
  });

  /** Save: the comment gets its permanent number and its crop, and becomes visible to co-reviewers. */
  app.post('/api/r/:token/comments/:id/save', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    requireOpenRound(review, reviewer);
    const c = ownComment(reviewer, (req.params as any).id);
    if (c.state === 'sent') fail(409, 'Already sent');
    if (!hasContent(c)) fail(400, 'Add a mark or some words first');
    const marks = JSON.parse(c.marks_json);
    const box = c.general || !marks.length ? { x: 0, y: 0, w: 1, h: 1 } : unionBox(marks)!;
    const v = versions.find(c.version_id)!;
    let crop: string | null = c.crop_file;
    // Images and PDFs both get a crop (PDF: the padded box rendered from the page, see crops.ts).
    if (!c.general && marks.length && (c.box_json !== JSON.stringify(box) || !crop)) {
      try { crop = await cutCrop(v, c.page, box); } catch (e) { console.error('crop failed', e); }
    }
    const number = c.number ?? nextNumber(c.item_id);
    comments.markSaved(c.id, number, JSON.stringify(box), !!(c.general || !marks.length), crop);
    return { id: c.id, number };
  });

  app.delete('/api/r/:token/comments/:id', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (review.state !== 'active') fail(409, 'This review is closed');
    const c = ownComment(reviewer, (req.params as any).id);
    if (c.state === 'sent') fail(409, "Sent comments can't be deleted");
    const other = comments.otherParticipant(c.id, reviewer.id);
    if (other) other.name ? fail(409, "Can't delete: {name} replied. You can still edit it.", { name: other.name }) : fail(409, "Can't delete: someone replied. You can still edit it.");
    tx(() => deleteComment(c.id, { keepClips: true }));
    return { ok: true };
  });

  /** Restore a discarded comment (the 5-second Undo). */
  app.post('/api/r/:token/comments/restore', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    const round = requireOpenRound(review, reviewer);
    const c = req.body as any;
    const target = draftTarget(review, round, c.itemId, c.page);
    const t = now();
    const id = comments.insertDraft({
      itemId: target.item.id, reviewerId: reviewer.id, versionId: target.v.id, page: target.page, roundNumber: round.number,
      text: str(c.text).slice(0, 10000), marksJson: JSON.stringify(cleanMarks(c.marks)), general: !!c.general,
    });
    // Recordings come back with the comment.
    for (const kid of Array.isArray(c.clipIds) ? c.clipIds.slice(0, 50) : [])
      clips.attachToComment(Number(kid), reviewer.id, id);
    return { id };
  });

  /* ---------- Voice clips ---------- */

  app.post('/api/r/:token/comments/:id/clips', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (review.state !== 'active') fail(409, 'This review is closed');
    const c = ownComment(reviewer, (req.params as any).id);
    const fields: Record<string, string> = {};
    let buf: Buffer | null = null;
    for await (const part of req.parts()) {
      if (part.type === 'file') buf = await part.toBuffer();
      else fields[part.fieldname] = String(part.value);
    }
    if (!buf) fail(400, 'No recording received');
    const clientId = str(fields.clientId).slice(0, 80) || null;
    if (clientId) {
      const existing = clips.findByClientId(reviewer.id, clientId);
      if (existing) return clipOut(existing); // already uploaded: the device can forget it
    }
    const recordedAt = Number(fields.recordedAt) || now();
    // A clip recorded before its comment was sent (or locked) may still arrive afterwards: it follows.
    if (c.state === 'sent' && !(c.sent_at && recordedAt <= c.sent_at + 60e3)) fail(409, "Sent comments can't be changed");
    if (c.state !== 'sent') requireOpenRound(review, reviewer);
    const duration = Math.min(MAX_CLIP_MS, Math.max(0, Number(fields.durationMs) || 0));
    let file: string;
    try { file = storeClip(buf!); } catch (e: any) { return fail(400, e.message); }
    const id = clips.insertClip(c.id, reviewer.id, clientId, file, buf!.length, duration, recordedAt);
    runTranscriptions().catch((e) => console.error('[transcribe]', e));
    return clipOut(clips.find(id));
  });

  app.patch('/api/r/:token/clips/:id', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (review.state !== 'active') fail(409, 'This review is closed');
    const k = ownClip(reviewer, (req.params as any).id);
    clips.setTranscript(k.id, str((req.body as any).transcript).slice(0, 20000));
    return { ok: true };
  });

  app.delete('/api/r/:token/clips/:id', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (review.state !== 'active') fail(409, 'This review is closed');
    const k = ownClip(reviewer, (req.params as any).id);
    try { rmSync(path.join(FILES_DIR, k.file), { force: true }); } catch { /* gone */ }
    clips.remove(k.id);
    return { ok: true };
  });

  app.post('/api/r/:token/comments/:id/replies', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    const c = commentWithReview((req.params as any).id);
    if (c.review_id !== review.id) fail(404, 'Comment not found');
    if (c.state === 'draft') fail(404, 'Comment not found');
    const { text, ask } = req.body as any;
    const id = addReply(c, { kind: 'reviewer', reviewer }, text, ask);
    return { id };
  });

  app.post('/api/r/:token/comments/:id/clear-question', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    const c = commentWithReview((req.params as any).id);
    if (c.review_id !== review.id || c.state === 'draft') fail(404, 'Comment not found');
    const q = openQuestion(c.id);
    if (!q) return { ok: true };
    if (!(q.asker_kind === 'reviewer' && q.asker_reviewer_id === reviewer.id)) fail(403, 'Only the person who asked can clear the question');
    threads.clearQuestion(q.id);
    return { ok: true };
  });

  /** Response to a comment the creator marked done: Fixed / Not yet / I preferred the earlier version. */
  app.post('/api/r/:token/comments/:id/check', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    const round = requireOpenRound(review);
    const c = commentWithReview((req.params as any).id);
    if (c.review_id !== review.id || c.state !== 'sent') fail(404, 'Comment not found');
    // The author responds; the Approver can respond for a removed author and override any response.
    if (c.reviewer_id !== reviewer.id && reviewer.role !== 'approver') fail(403, 'Only the comment author or the Approver can respond');
    const { result } = req.body as any;
    const map: Record<string, string> = { fixed: 'fixed', not_yet: 'not_yet', preferred_earlier: 'preferred_earlier' };
    if (!map[result]) fail(400, 'Invalid response');
    if (!['done', 'fixed', 'not_yet', 'preferred_earlier'].includes(c.status)) fail(409, 'This comment is not waiting for a check');
    comments.setStatus(c.id, map[result]);
    commentEvent(c.id, reviewer.name, { fixed: 'confirmed fixed', not_yet: 'not yet', preferred_earlier: 'preferred the earlier version' }[result as string]!, round.number);
    return { ok: true };
  });

  app.post('/api/r/:token/comments/:id/skip', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (reviewer.role !== 'approver') fail(403, 'Only the Approver can skip a change');
    const c = commentWithReview((req.params as any).id);
    if (c.review_id !== review.id || c.state === 'draft') fail(404, 'Comment not found');
    if (c.state !== 'sent') fail(409, 'Only sent comments can be skipped');
    if (review.state !== 'active') fail(409, 'This review is closed');
    const { undo } = req.body as any;
    const round = currentRound(review.id)!;
    if (undo) {
      if (c.status !== 'skipped') fail(409, 'Not skipped');
      // Undo is possible until the next version is sent: the skip and the undo must be in the same round.
      const skippedIn = comments.lastSkipEvent(c.id);
      if (skippedIn && skippedIn.round_number !== round.number) fail(409, 'A new version was sent since; the skip is final');
      comments.unskip(c.id);
      commentEvent(c.id, reviewer.name, 'undid skip', round.number);
    } else {
      if (!['open', 'not_yet', 'preferred_earlier', 'fix_list'].includes(c.status)) fail(409, 'This comment is already closed');
      comments.skip(c.id, c.status);
      commentEvent(c.id, reviewer.name, `Skipped by ${reviewer.name}`, round.number);
      notify({ reviewId: review.id, to: { kind: 'reviewer', id: c.reviewer_id }, kind: 'skipped', text: (lang) => tr(lang, '{name} skipped your comment #{n} ({item}). You can reply in its thread.', { name: reviewer.name, n: c.number, item: itemTitleOf(c.id) }) });
    }
    return { ok: true };
  });
}
