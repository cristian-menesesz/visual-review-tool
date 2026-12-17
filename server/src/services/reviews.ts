import { HOUR } from '../config.js';
import { now } from '../db.js';
import { fail } from '../errors.js';
import * as reviews from '../repos/reviews.js';
import { currentRound, maybeComplete, RECOVERY_MS } from '../service.js';
import { validDue } from './rounds.js';

/** Casos de uso de la revisión: crear, editar, archivar y borrar con período de recuperación. */

const checkTitle = (title: string) => {
  if (!title) fail(400, 'Give the review a title');
  if (title.length > 200) fail(400, 'Keep the title under 200 characters');
  return title;
};

export const createReview = (creatorId: number, title: string) =>
  reviews.insertReview(creatorId, checkTitle(title), now() + 3 * 24 * HOUR);

/** Cada campo presente se valida y se guarda; los ausentes no se tocan. */
export function updateReview(review: any, changes: { title?: string; dueAt?: unknown; vExpectedAt?: unknown }) {
  if (changes.title !== undefined) reviews.setTitle(review.id, checkTitle(changes.title));
  if (changes.dueAt !== undefined) {
    if (review.state !== 'draft') fail(409, 'The feedback due date is fixed once the round opens. Ask to move it instead.');
    reviews.setDraftDue(review.id, validDue(changes.dueAt));
  }
  if (changes.vExpectedAt !== undefined) {
    const round = currentRound(review.id);
    if (round?.state !== 'closed') fail(409, 'The creator sets "v2 expected" once the round is closed');
    if (review.v_expected_at) fail(409, '"v2 expected" is already set');
    if (!(Number.isFinite(Number(changes.vExpectedAt)) && Number(changes.vExpectedAt) > now())) fail(400, 'Pick a date in the future');
    reviews.setVExpected(review.id, Number(changes.vExpectedAt));
  }
}

export function archiveReview(review: any) {
  if (review.state === 'draft') fail(409, 'A draft has nothing to archive. Delete it instead');
  if (review.state === 'archived') return;
  // No se envía ningún mensaje: los enlaces pasan a solo lectura y muestran «Closed by {creator}».
  reviews.archive(review.id);
}

export function unarchiveReview(review: any) {
  if (review.state !== 'archived') fail(409, 'This review is not archived');
  reviews.unarchive(review.id);
  maybeComplete(review.id);
}

/** Pide escribir el título exacto; la revisión se puede recuperar durante RECOVERY_MS. */
export function deleteReview(review: any, confirm: string) {
  if (confirm.trim().toLowerCase() !== review.title.trim().toLowerCase()) fail(400, 'Type the review title exactly to confirm');
  reviews.markDeleted(review.id);
  return now() + RECOVERY_MS;
}

export const listDeletedReviews = (creatorId: number) =>
  reviews.listDeleted(creatorId).map((r) => ({ id: r.id, title: r.title, deletedAt: r.deleted_at, purgeAt: r.deleted_at + RECOVERY_MS }));

export function restoreReview(reviewId: number, creatorId: number) {
  const r = reviews.findRestorable(reviewId, creatorId);
  if (!r) fail(404, 'This review can no longer be restored');
  reviews.restore(r!.id);
}
