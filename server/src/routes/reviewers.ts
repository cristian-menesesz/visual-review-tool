import type { FastifyInstance } from 'fastify';
import { all, insert, now, one, run, token, tx } from '../db.js';
import { LIMITS } from '../files.js';
import { tr } from '../i18n.js';
import { activeReviewers, approverOf, creatorOf, currentRound, deleteComment, notify, reviewerLink, sendReviewerComments } from '../service.js';
import { fail } from '../errors.js';
import { ownReview, ownReviewer } from '../http/guards.js';
import { LANGS, str } from '../http/input.js';
import { notCreator, noteApproverChange } from '../services/reviewers.js';

export function registerReviewers(app: FastifyInstance) {
  /* ---------- Reviewers ---------- */

  app.post('/api/reviews/:id/reviewers', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    const { name, contact, backupEmail, lang } = req.body as any;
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
    const pos = (one('SELECT MAX(position) n FROM reviewers WHERE review_id = ?', review.id)!.n ?? 0) + 1;
    const id = insert('INSERT INTO reviewers (review_id, name, contact, role, token, position, created_at) VALUES (?,?,?,?,?,?,?)',
      review.id, str(name).trim(), str(contact).trim(), role, token(), pos, now());
    run('UPDATE reviewers SET backup_email = ?, lang = ? WHERE id = ?', str(backupEmail).trim() || null, LANGS.includes(lang) ? lang : null, id);
    if (review.state === 'active') {
      const r = one('SELECT * FROM reviewers WHERE id = ?', id)!;
      notify({ reviewId: review.id, to: { kind: 'reviewer', id }, kind: 'added', text: (lang) => tr(lang, '{creator} added you to this review.', { creator: creatorOf(review.id).name }), link: reviewerLink(r.token), message: true });
    }
    return { id };
  });

  app.patch('/api/reviewers/:id', async (req) => {
    const { reviewer, review, creator } = ownReviewer(req, (req.params as any).id);
    const { name, contact, role, backupEmail, lang } = req.body as any;
    if (str(name).trim()) run('UPDATE reviewers SET name = ? WHERE id = ?', str(name).trim(), reviewer.id);
    if (backupEmail !== undefined) {
      if (str(backupEmail).trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(str(backupEmail).trim())) fail(400, 'The backup email address looks wrong');
      run('UPDATE reviewers SET backup_email = ? WHERE id = ?', str(backupEmail).trim() || null, reviewer.id);
    }
    if (lang !== undefined && lang !== null && lang !== '' && !LANGS.includes(lang)) fail(400, 'Unknown language');
    if (lang !== undefined) run('UPDATE reviewers SET lang = ? WHERE id = ?', LANGS.includes(lang) ? lang : null, reviewer.id);
    if (str(contact).trim()) {
      notCreator(review, contact);
      if (str(contact).trim().length > 200) fail(400, 'That name or contact is too long');
      const backup = backupEmail !== undefined ? str(backupEmail).trim() : reviewer.backup_email;
      if (!/@/.test(contact) && !backup) fail(400, "Add a backup email: it's used if WhatsApp fails");
      run('UPDATE reviewers SET contact = ? WHERE id = ?', str(contact).trim(), reviewer.id);
    }
    if (role === 'approver' && reviewer.role !== 'approver') {
      if (reviewer.removed_at) fail(409, '{name} was removed from this review', { name: reviewer.name });
      const old = approverOf(review.id);
      tx(() => {
        run("UPDATE reviewers SET role = 'reviewer' WHERE review_id = ? AND role = 'approver'", review.id);
        run("UPDATE reviewers SET role = 'approver' WHERE id = ?", reviewer.id);
      });
      if (review.state !== 'draft') {
        notify({ reviewId: review.id, to: { kind: 'reviewer', id: reviewer.id }, kind: 'made_approver', text: (lang) => tr(lang, '{creator} made you the Approver. You decide on each item.', { creator: creator.name }), link: reviewerLink(reviewer.token), message: true });
        if (old) notify({ reviewId: review.id, to: { kind: 'reviewer', id: old.id }, kind: 'approver_changed', text: (lang) => tr(lang, '{creator} made {name} the Approver. Your earlier decisions stay recorded.', { creator: creator.name, name: reviewer.name }) });
        noteApproverChange(review, old?.name, reviewer.name);
      }
    }
    return { ok: true };
  });

  app.delete('/api/reviewers/:id', async (req) => {
    const { reviewer, review } = ownReviewer(req, (req.params as any).id);
    const { keepUnsent = true, newApproverId } = (req.body ?? {}) as any;
    if (reviewer.role === 'approver' && review.state !== 'draft') {
      const next = one('SELECT * FROM reviewers WHERE id = ? AND review_id = ? AND removed_at IS NULL', Number(newApproverId), review.id);
      if (!next || next.id === reviewer.id) fail(400, 'Pick a new Approver first');
      run("UPDATE reviewers SET role = 'approver' WHERE id = ?", next!.id);
      notify({ reviewId: review.id, to: { kind: 'reviewer', id: next!.id }, kind: 'made_approver', text: (lang) => tr(lang, 'You are now the Approver. You decide on each item.'), link: reviewerLink(next!.token), message: true });
      noteApproverChange(review, reviewer.name, next!.name);
    }
    tx(() => {
      if (review.state === 'draft') {
        run('DELETE FROM reviewers WHERE id = ?', reviewer.id);
        const first = activeReviewers(review.id)[0];
        if (first && !approverOf(review.id)) run("UPDATE reviewers SET role = 'approver' WHERE id = ?", first.id);
        return;
      }
      if (keepUnsent && currentRound(review.id)?.state === 'open')
        sendReviewerComments(reviewer.id, { automatic: true, note: `kept when ${reviewer.name} was removed` });
      for (const c of all("SELECT id FROM comments WHERE reviewer_id = ? AND state != 'sent'", reviewer.id)) deleteComment(c.id);
      run("UPDATE reviewers SET removed_at = ?, role = 'reviewer' WHERE id = ?", now(), reviewer.id);
    });
    return { ok: true };
  });

  app.post('/api/reviewers/:id/new-link', async (req) => {
    const { reviewer, review, creator } = ownReviewer(req, (req.params as any).id);
    if (reviewer.removed_at) fail(409, '{name} was removed from this review', { name: reviewer.name });
    if (['archived', 'completed'].includes(review.state)) fail(409, 'This review is closed');
    const t = token();
    run('INSERT INTO old_tokens (token, reviewer_id, replaced_at) VALUES (?,?,?) ON CONFLICT DO NOTHING', reviewer.token, reviewer.id, now());
    run('UPDATE reviewers SET token = ? WHERE id = ?', t, reviewer.id);
    if (review.state !== 'draft')
      notify({ reviewId: review.id, to: { kind: 'reviewer', id: reviewer.id }, kind: 'new_link', text: (lang) => tr(lang, '{creator} sent you a new personal link. The old one no longer works.', { creator: creator.name }), link: reviewerLink(t), message: true });
    return { link: `/r/${t}` };
  });
}
