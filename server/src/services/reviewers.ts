import { now } from '../db.js';
import { tr } from '../i18n.js';
import { creatorOf, notify } from '../service.js';
import { fail } from '../errors.js';
import { str } from '../http/input.js';

/** The creator can never be a reviewer of their own review. */
export function notCreator(review: any, contact: unknown) {
  if (str(contact).trim().toLowerCase() === String(creatorOf(review.id).email ?? '').toLowerCase())
    fail(400, "That's your own email address: you can't be a reviewer of your own review");
}

/** Role changes are recorded in the creator's activity (in-app). */
export function noteApproverChange(review: any, from: string | null | undefined, to: string) {
  notify({
    reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'role_change',
    text: (lang) => from ? tr(lang, 'Approver changed: {from} → {to}', { from, to }) : tr(lang, '{name} is now the Approver', { name: to }),
  });
}
