import type { FastifyInstance } from 'fastify';
import { all, insert, now, one, run, token, tx } from '../db.js';
import { T, joinList, tr, trn } from '../i18n.js';
import { Decision, PUBLIC_URL, activeReviewers, closeRound, commentEvent, currentRound, itemApprovedBefore, itemNames, latestDecision, maybeEndGrace, nextNumber, notify, roundItems, sendReviewerComments, undecided } from '../service.js';
import { fail } from '../errors.js';
import { requireOpenRound, reviewerFrom } from '../http/guards.js';
import { num, str } from '../http/input.js';
import { answerDateRequest, createDateRequest } from '../services/dateRequests.js';

export function registerReviewerRound(app: FastifyInstance) {
  app.post('/api/r/:token/send', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    const round = requireOpenRound(review, reviewer);
    const sentBefore = one('SELECT COUNT(*) n FROM reviewer_sends WHERE reviewer_id = ? AND round_id = ?', reviewer.id, round.id)!.n > 0;
    const titles = all(
      "SELECT i.title FROM items i WHERE i.id IN (SELECT item_id FROM comments WHERE reviewer_id = ? AND state = 'saved') ORDER BY i.position, i.id", reviewer.id,
    ).map((i) => i.title as string);
    const n = sendReviewerComments(reviewer.id);
    const everyone = activeReviewers(review.id).every((r) => one('SELECT COUNT(*) n FROM reviewer_sends WHERE reviewer_id = ? AND round_id = ?', r.id, round.id)!.n > 0);
    const name = reviewer.name;
    notify({
      reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'sent',
      text: (lang) => {
        // Blueprint, "Notifications": who, which items, how many comments ("Marta sent 3 comments on Logo, Poster").
        const items = itemNames(lang, titles);
        const text = sentBefore
          ? trn(lang, n, '{name} sent {n} more comment on {items}', '{name} sent {n} more comments on {items}', { name, items })
          : n === 0
            ? tr(lang, '{name} sent "No changes from me"', { name })
            : trn(lang, n, '{name} sent {n} comment on {items}', '{name} sent {n} comments on {items}', { name, items });
        return everyone && !sentBefore ? `${text}. ${tr(lang, 'All reviewers sent, waiting on Approver decisions.')}` : text;
      },
      link: `${PUBLIC_URL}/reviews/${review.id}`, message: true,
    });
    run('UPDATE reviews SET updated_at = ? WHERE id = ?', now(), review.id);
    maybeEndGrace(review.id);
    return { sent: n, at: now() };
  });

  app.post('/api/r/:token/items/:itemId/decision', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (reviewer.role !== 'approver') fail(403, 'Only the Approver decides');
    const round = requireOpenRound(review, reviewer, 'decide');
    const item = one('SELECT * FROM items WHERE id = ? AND review_id = ? AND removed_at IS NULL', num((req.params as any).itemId), review.id);
    if (!item) fail(404, 'Item not found');
    if (itemApprovedBefore(item!.id, round.number)) fail(409, 'This item is already approved');
    const { decision } = req.body as { decision: Decision };
    if (!['approve', 'small_fixes', 'changes'].includes(decision)) fail(400, 'Invalid decision');
    if (decision !== 'approve') {
      const open = one(
        `SELECT COUNT(*) n FROM comments WHERE item_id = ? AND ((state = 'sent' AND status IN ('open','not_yet','preferred_earlier','done')) OR (reviewer_id = ? AND state = 'saved'))`,
        item!.id, reviewer.id,
      )!.n;
      if (!open) fail(409, 'needs_comment', undefined, { needsComment: true });
    }
    insert('INSERT INTO decisions (item_id, round_number, reviewer_id, decision, created_at) VALUES (?,?,?,?,?)', item!.id, round.number, reviewer.id, decision, now());
    let sent = 0;
    if (decision !== 'approve' && !round.grace_until) sent = sendReviewerComments(reviewer.id, { itemId: item!.id });
    const decisionLabel = { approve: T('Approve'), small_fixes: T('Approve with small fixes'), changes: T('Request changes') }[decision];
    notify({
      reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'decision',
      text: (lang) => tr(lang, '{name}: "{title}" — {decision}', { name: reviewer.name, title: item!.title, decision: tr(lang, decisionLabel) })
        + (sent ? ` (${trn(lang, sent, 'with {n} comment', 'with {n} comments')})` : ''),
    });
    maybeEndGrace(review.id);
    return { ok: true, sent };
  });

  app.post('/api/r/:token/approve-all', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (reviewer.role !== 'approver') fail(403, 'Only the Approver decides');
    const round = requireOpenRound(review, reviewer, 'decide');
    const approved: string[] = [];
    for (const item of roundItems(review.id, round.number)) {
      if (!undecided(item.id, round.number)) continue;
      const open = one("SELECT COUNT(*) n FROM comments WHERE item_id = ? AND state IN ('saved','sent') AND status IN ('open','not_yet','preferred_earlier','done','fix_list')", item.id)!.n;
      if (open) continue;
      insert('INSERT INTO decisions (item_id, round_number, reviewer_id, decision, created_at) VALUES (?,?,?,?,?)', item.id, round.number, reviewer.id, 'approve', now());
      approved.push(item.title);
    }
    if (approved.length)
      notify({
        reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'decision',
        text: (lang) => trn(lang, approved.length, '{name} approved {n} item: {titles}', '{name} approved {n} items: {titles}', { name: reviewer.name, titles: joinList(lang, approved) }),
      });
    maybeEndGrace(review.id);
    return { approved };
  });

  app.post('/api/r/:token/close', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (reviewer.role !== 'approver') fail(403, 'Only the Approver closes the round');
    const round = requireOpenRound(review);
    if (round.grace_until) fail(409, 'The round closes by itself once everyone has sent and every item has a decision');
    const left = roundItems(review.id, round.number).filter((i) => undecided(i.id, round.number));
    if (left.length) fail(409, 'Decide every item first ({n} left)', { n: left.length });
    const { vExpectedAt } = (req.body ?? {}) as any;
    if (vExpectedAt) {
      if (Number(vExpectedAt) <= now()) fail(400, '"v2 expected" must be in the future');
      run('UPDATE reviews SET v_expected_at = ? WHERE id = ?', Number(vExpectedAt), review.id);
    }
    sendReviewerComments(reviewer.id, {});
    closeRound(review.id, 'approver');
    return { ok: true };
  });

  app.post('/api/r/:token/v-expected', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (reviewer.role !== 'approver') fail(403, 'Only the Approver sets this date');
    requireOpenRound(review);
    const { at } = req.body as any;
    if (at !== null && at !== undefined && !(Number.isFinite(Number(at)) && Number(at) > currentRound(review.id)!.due_at))
      fail(400, 'Pick a date after feedback closes');
    run('UPDATE reviews SET v_expected_at = ? WHERE id = ?', at == null ? null : Number(at), review.id);
    return { ok: true };
  });

  /**
   * The reviewer page reports each item it shows (once per reviewer, item and version), so the creator's
   * replace/remove confirmation can say who already opened it (blueprint, "Heavy actions").
   */
  app.post('/api/r/:token/items/:itemId/viewed', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    const item = one('SELECT * FROM items WHERE id = ? AND review_id = ? AND removed_at IS NULL', num((req.params as any).itemId), review.id);
    if (!item) fail(404, 'Item not found');
    const asked = Number((req.body as any)?.versionId);
    const v = Number.isInteger(asked) && asked > 0
      ? one('SELECT id FROM versions WHERE id = ? AND item_id = ? AND round_number IS NOT NULL', asked, item!.id)
      : one('SELECT id FROM versions WHERE item_id = ? AND round_number IS NOT NULL ORDER BY number DESC, id DESC LIMIT 1', item!.id);
    if (!v) fail(404, 'Item not found');
    run('INSERT INTO item_views (reviewer_id, item_id, version_id, at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING', reviewer.id, item!.id, v!.id, now());
    return { ok: true };
  });

  /** Reopen an approved item (Approver only, with a reason). */
  app.post('/api/r/:token/items/:itemId/reopen', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (reviewer.role !== 'approver') fail(403, 'Only the Approver can reopen an item');
    if (!['active', 'completed'].includes(review.state)) fail(409, 'This review is closed');
    const item = one('SELECT * FROM items WHERE id = ? AND review_id = ? AND removed_at IS NULL', num((req.params as any).itemId), review.id);
    if (!item) fail(404, 'Item not found');
    const reason = str((req.body as any).reason).trim().slice(0, 5000);
    if (!reason) fail(400, 'Give a reason for reopening');
    const round = currentRound(review.id)!;
    const last = latestDecision(item!.id);
    if (!last || !['approve', 'small_fixes'].includes(last.decision)) fail(409, 'This item is not approved');
    const t = now();
    tx(() => {
      insert('INSERT INTO decisions (item_id, round_number, reviewer_id, decision, reason, created_at) VALUES (?,?,?,?,?,?)', item!.id, round.number, reviewer.id, 'reopened', reason, t);
      // Comments return to their earlier states.
      for (const c of all("SELECT * FROM comments WHERE item_id = ? AND state = 'sent' AND status IN ('closed_approved','fix_list')", item!.id)) {
        run('UPDATE comments SET status = COALESCE(prev_status, ?), prev_status = NULL WHERE id = ?', 'open', c.id);
        commentEvent(c.id, reviewer.name, `reopened by ${reviewer.name}`, round.number);
      }
      if (round.state !== 'open') {
        // Between rounds the item joins the next round, with the reason posted as a general comment.
        const v = one('SELECT * FROM versions WHERE item_id = ? AND round_number IS NOT NULL ORDER BY number DESC LIMIT 1', item!.id)!;
        const cid = insert(
          `INSERT INTO comments (item_id, reviewer_id, version_id, page, round_number, number, text, marks_json, box_json, general, state, status, created_at, updated_at, sent_at, visible_since)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          item!.id, reviewer.id, v.id, 1, round.number, nextNumber(item!.id), `Reopened: ${reason}`, '[]', JSON.stringify({ x: 0, y: 0, w: 1, h: 1 }), 1, 'sent', 'open', t, t, t, t,
        );
        commentEvent(cid, reviewer.name, `reopened the item`, round.number);
      }
      if (review.state === 'completed') run("UPDATE reviews SET state = 'active', updated_at = ? WHERE id = ?", t, review.id);
    });
    notify({ reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'reopened', text: (lang) => tr(lang, '{name} reopened "{title}": "{reason}"', { name: reviewer.name, title: item!.title, reason }), link: `${PUBLIC_URL}/reviews/${review.id}`, message: true });
    return { ok: true };
  });

  /** "Not you?": tells the creator in-app; undo withdraws the notice. */
  app.post('/api/r/:token/not-me', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if ((req.body as any).undo) {
      const n = one('SELECT * FROM not_me WHERE reviewer_id = ? AND undone_at IS NULL ORDER BY id DESC LIMIT 1', reviewer.id);
      if (n) {
        run('UPDATE not_me SET undone_at = ? WHERE id = ?', now(), n.id);
        if (n.notification_id) run('DELETE FROM notifications WHERE id = ?', n.notification_id);
      }
      return { ok: true };
    }
    const nid = notify({ reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'not_me', text: (lang) => tr(lang, "Someone opening {name}'s link says they aren't {name}. You may want to send {name} a new link.", { name: reviewer.name }) });
    insert('INSERT INTO not_me (reviewer_id, notification_id, created_at) VALUES (?,?,?)', reviewer.id, nid, now());
    return { ok: true };
  });

  app.post('/api/r/:token/date-requests', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (reviewer.role !== 'approver') fail(403, 'Only the Approver can ask to move a date');
    return { id: createDateRequest(review, { kind: 'reviewer', reviewer }, req.body) };
  });

  app.post('/api/r/:token/date-requests/:rid', async (req) => {
    const { reviewer, review } = reviewerFrom(req);
    if (reviewer.role !== 'approver') fail(403, 'Only the Approver can answer');
    answerDateRequest(review, { kind: 'reviewer', reviewer }, num((req.params as any).rid), req.body);
    return { ok: true };
  });

  app.post('/api/r/:token/notifications/read', async (req) => {
    const { reviewer } = reviewerFrom(req);
    run("UPDATE notifications SET read_at = ? WHERE recipient_kind = 'reviewer' AND recipient_id = ? AND read_at IS NULL", now(), reviewer.id);
    return { ok: true };
  });
}
