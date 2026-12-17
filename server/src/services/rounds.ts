import { HOUR } from '../config.js';
import { now, tx } from '../db.js';
import { fail } from '../errors.js';
import { carriedOverCommentIds, hasSentManually } from '../repos/rounds.js';
import {
  activeReviewers, approverOf, commentEvent, currentRound, giveGrace, liveItems, openRound, roundItems, undecided,
} from '../service.js';

/**
 * Casos de uso del ciclo de rondas: primer envío, rondas siguientes y tiempo extra.
 * Aquí viven las reglas; las rutas solo validan la entrada y llaman a estas funciones.
 */

export function validDue(dueAt: any) {
  const d = Number(dueAt);
  if (!d || d < now() + HOUR - 60e3) fail(400, 'The feedback due date must be at least 1 hour from now');
  return d;
}

/** Primer envío: exige ítems, revisores y una persona que apruebe. Abre la ronda 1. */
export function sendReview(review: any, dueAt: unknown) {
  if (review.state !== 'draft') fail(409, 'This review was already sent');
  const due = validDue(dueAt);
  if (!liveItems(review.id).length) fail(400, 'Add at least one item');
  if (!activeReviewers(review.id).length) fail(400, 'Add at least one reviewer');
  if (!approverOf(review.id)) fail(400, 'Choose an Approver');
  openRound(review.id, due);
}

/** Abre la ronda siguiente con la versión nueva. Los comentarios sin resolver pasan a la nueva ronda. */
export function startNextRound(review: any, dueAt: unknown): { late: boolean } {
  const round = currentRound(review.id);
  if (!round) fail(409, 'Send the review first');
  if (round!.state === 'open') fail(409, 'The current round is still open for feedback');
  if (review.state === 'archived') fail(409, 'This review is archived');
  const due = validDue(dueAt);
  const next = round!.number + 1;
  if (!roundItems(review.id, next).length) fail(409, 'Every item is approved. Add an item to start a new round');
  const t = now();
  const expected = review.v_expected_at;
  tx(() => {
    openRound(review.id, due);
    for (const id of carriedOverCommentIds(review.id)) commentEvent(id, 'system', 'carried over', next);
  });
  return { late: expected ? t > expected : false };
}

/** Tiempo extra para quienes aún deben comentar, solo tras un cierre automático por vencimiento. */
export function grantMoreTime(review: any, ms: number) {
  const round = currentRound(review.id);
  if (review.state !== 'active' || !round) fail(409, 'More time can be given only on an active review');
  if (round!.state === 'open') round!.grace_until ? fail(409, "Extra time is already running. It can't be cut short") : fail(409, 'The round is still open');
  if (round!.close_reason !== 'lock') fail(409, 'More time is only for rounds that locked at the due date, not rounds the Approver closed');
  if (!Number.isFinite(ms) || ms < HOUR || ms > 7 * 24 * HOUR) fail(400, 'Choose between 1 hour and 7 days');
  // Más tiempo es para quien aún debe trabajo: con todos enviados y todos los ítems decididos no hay nada que reabrir.
  const owes = activeReviewers(review.id).some((r) => !hasSentManually(r.id, round!.id));
  const undecidedLeft = roundItems(review.id, round!.number).some((i) => undecided(i.id, round!.number));
  if (!owes && !undecidedLeft) fail(409, 'Everyone has sent and every item has a decision: there is nothing to give more time for');
  return giveGrace(review.id, ms);
}
