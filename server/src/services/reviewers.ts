import { now, token, tx } from '../db.js';
import { fail } from '../errors.js';
import { LIMITS } from '../files.js';
import { LANGS, str } from '../http/input.js';
import { tr } from '../i18n.js';
import { unsentCommentsOf } from '../repos/comments.js';
import {
  deleteReviewer, findActiveReviewer, findReviewer, insertReviewer, makeApprover, markRemoved, nextPosition, replaceToken,
  setBackupEmail, setContact, setLang, setName, setPreferences, setRoleApprover,
} from '../repos/reviewers.js';
import {
  activeReviewers, approverOf, creatorOf, currentRound, deleteComment, notify, reviewerLink, sendReviewerComments,
} from '../service.js';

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

/* ---------- Casos de uso: revisores de una revisión ---------- */

/** Añade un revisor con su enlace personal. El primero queda como quien aprueba. */
export function addReviewer(review: any, body: any) {
    const { name, contact, backupEmail, lang } = body;
    if (!str(name).trim()) fail(400, 'Add a name');
    if (str(backupEmail).trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(str(backupEmail).trim())) fail(400, 'The backup email address looks wrong');
    if (!str(contact).trim() || !(/@/.test(contact) || /^\+?[\d\s()-]{7,}$/.test(contact))) fail(400, 'Add an email address or a phone number');
    if (str(name).trim().length > 120 || str(contact).trim().length > 200) fail(400, 'That name or contact is too long');
    // Every WhatsApp reviewer also has an email backup, which takes over automatically.
    if (!/@/.test(contact) && !str(backupEmail).trim()) fail(400, "Add a backup email: it's used if WhatsApp fails");
    notCreator(review, contact);
    if (['archived', 'completed'].includes(review.state)) fail(409, 'This review is closed');
    const active = activeReviewers(review.id);
    // One personal link per person: the same contact can't be added twice.
    if (active.some((r) => String(r.contact).trim().toLowerCase() === str(contact).trim().toLowerCase())) fail(409, 'That contact is already a reviewer on this review');
    if (active.length >= LIMITS.reviewersPerReview) fail(409, 'A review can have up to {n} reviewers', { n: LIMITS.reviewersPerReview });
    const role = active.some((r) => r.role === 'approver') ? 'reviewer' : 'approver';
    const pos = nextPosition(review.id);
    const id = insertReviewer(review.id, str(name).trim(), str(contact).trim(), role, token(), pos);
    setPreferences(id, str(backupEmail).trim() || null, LANGS.includes(lang) ? lang : null);
    if (review.state === 'active') {
      const r = findReviewer(id)!;
      notify({ reviewId: review.id, to: { kind: 'reviewer', id }, kind: 'added', text: (lang) => tr(lang, '{creator} added you to this review.', { creator: creatorOf(review.id).name }), link: reviewerLink(r.token), message: true });
    }
    return { id };
}

/** Cambia nombre, contacto, correo de respaldo, idioma o quién aprueba. */
export function updateReviewer(reviewer: any, review: any, creator: any, body: any) {
    const { name, contact, role, backupEmail, lang } = body;
    if (str(name).trim()) setName(reviewer.id, str(name).trim());
    if (backupEmail !== undefined) {
      if (str(backupEmail).trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(str(backupEmail).trim())) fail(400, 'The backup email address looks wrong');
      setBackupEmail(reviewer.id, str(backupEmail).trim() || null);
    }
    if (lang !== undefined && lang !== null && lang !== '' && !LANGS.includes(lang)) fail(400, 'Unknown language');
    if (lang !== undefined) setLang(reviewer.id, LANGS.includes(lang) ? lang : null);
    if (str(contact).trim()) {
      notCreator(review, contact);
      if (str(contact).trim().length > 200) fail(400, 'That name or contact is too long');
      const backup = backupEmail !== undefined ? str(backupEmail).trim() : reviewer.backup_email;
      if (!/@/.test(contact) && !backup) fail(400, "Add a backup email: it's used if WhatsApp fails");
      setContact(reviewer.id, str(contact).trim());
    }
    if (role === 'approver' && reviewer.role !== 'approver') {
      if (reviewer.removed_at) fail(409, '{name} was removed from this review', { name: reviewer.name });
      const old = approverOf(review.id);
      tx(() => {
        makeApprover(review.id, reviewer.id);
      });
      if (review.state !== 'draft') {
        notify({ reviewId: review.id, to: { kind: 'reviewer', id: reviewer.id }, kind: 'made_approver', text: (lang) => tr(lang, '{creator} made you the Approver. You decide on each item.', { creator: creator.name }), link: reviewerLink(reviewer.token), message: true });
        if (old) notify({ reviewId: review.id, to: { kind: 'reviewer', id: old.id }, kind: 'approver_changed', text: (lang) => tr(lang, '{creator} made {name} the Approver. Your earlier decisions stay recorded.', { creator: creator.name, name: reviewer.name }) });
        noteApproverChange(review, old?.name, reviewer.name);
      }
    }
  return { ok: true };
}

/** Quita un revisor (si ya hay ronda, conserva sus comentarios enviados). Si era quien aprueba, exige un sustituto. */
export function removeReviewer(reviewer: any, review: any, body: any) {
    const { keepUnsent = true, newApproverId } = (body ?? {}) as any;
    if (reviewer.role === 'approver' && review.state !== 'draft') {
      const next = findActiveReviewer(Number(newApproverId), review.id);
      if (!next || next.id === reviewer.id) fail(400, 'Pick a new Approver first');
      setRoleApprover(next!.id);
      notify({ reviewId: review.id, to: { kind: 'reviewer', id: next!.id }, kind: 'made_approver', text: (lang) => tr(lang, 'You are now the Approver. You decide on each item.'), link: reviewerLink(next!.token), message: true });
      noteApproverChange(review, reviewer.name, next!.name);
    }
    tx(() => {
      if (review.state === 'draft') {
        deleteReviewer(reviewer.id);
        const first = activeReviewers(review.id)[0];
        if (first && !approverOf(review.id)) setRoleApprover(first.id);
        return;
      }
      if (keepUnsent && currentRound(review.id)?.state === 'open')
        sendReviewerComments(reviewer.id, { automatic: true, note: `kept when ${reviewer.name} was removed` });
      for (const c of unsentCommentsOf(reviewer.id)) deleteComment(c.id);
      markRemoved(reviewer.id);
    });
  return { ok: true };
}

/** Reemplaza el enlace personal; el anterior deja de funcionar y muestra que fue reemplazado. */
export function issueNewLink(reviewer: any, review: any, creator: any) {
    if (reviewer.removed_at) fail(409, '{name} was removed from this review', { name: reviewer.name });
    if (['archived', 'completed'].includes(review.state)) fail(409, 'This review is closed');
    const t = token();
    replaceToken(reviewer.id, reviewer.token, t);
    if (review.state !== 'draft')
      notify({ reviewId: review.id, to: { kind: 'reviewer', id: reviewer.id }, kind: 'new_link', text: (lang) => tr(lang, '{creator} sent you a new personal link. The old one no longer works.', { creator: creator.name }), link: reviewerLink(t), message: true });
    return { link: `/r/${t}` };
}
