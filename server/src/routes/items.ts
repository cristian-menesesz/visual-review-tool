import type { FastifyInstance } from 'fastify';
import { all, insert, now, one, run } from '../db.js';
import { LIMITS } from '../files.js';
import { T, tr } from '../i18n.js';
import { activeReviewers, approverOf, creatorOf, currentRound, insertVersion, itemApprovedBefore, latestDecision, maybeComplete, notify } from '../service.js';
import { fail } from '../errors.js';
import { reqLang } from '../http/errors.js';
import { ownItem, ownReview } from '../http/guards.js';
import { str } from '../http/input.js';
import { readUploads } from '../http/uploads.js';

export const commentsOnItem = (itemId: number) => one('SELECT COUNT(*) n FROM comments WHERE item_id = ?', itemId)!.n;

export function registerItems(app: FastifyInstance) {
  app.post('/api/reviews/:id/items', async (req) => {
    const { review } = ownReview(req, (req.params as any).id);
    if (['archived', 'deleted'].includes(review.state)) fail(409, 'This review is archived');
    const uploads = await readUploads(req, review.creator_id);
    const counted = one('SELECT COUNT(*) n FROM items WHERE review_id = ? AND removed_at IS NULL', review.id)!.n;
    const round = currentRound(review.id);
    // In an open round, new items join it now; between rounds they go out with the next version.
    const roundNumber = round?.state === 'open' ? round.number : null;
    let used = counted;
    const out = uploads.map((u) => {
      if (!u.stored) return { name: u.name, error: u.error };
      if (used >= LIMITS.itemsPerReview) return { name: u.name, error: tr(reqLang(req), 'A review can have up to {n} items', { n: LIMITS.itemsPerReview }) };
      used++;
      const pos = (one('SELECT MAX(position) n FROM items WHERE review_id = ?', review.id)!.n ?? 0) + 1;
      const itemId = insert('INSERT INTO items (review_id, title, position, created_at) VALUES (?,?,?,?)', review.id, u.name.replace(/\.[^.]+$/, ''), pos, now());
      insertVersion(itemId, u.stored, roundNumber);
      return { name: u.name, itemId };
    });
    run('UPDATE reviews SET updated_at = ? WHERE id = ?', now(), review.id);
    return { results: out };
  });

  app.patch('/api/items/:id', async (req) => {
    const { item } = ownItem(req, (req.params as any).id);
    const { title } = req.body as any;
    if (str(title).trim()) run('UPDATE items SET title = ? WHERE id = ?', str(title).trim(), item.id);
    return { ok: true };
  });

  app.delete('/api/items/:id', async (req) => {
    const { item, review } = ownItem(req, (req.params as any).id);
    if (review.state !== 'draft' && commentsOnItem(item.id) > 0)
      fail(409, one("SELECT COUNT(*) n FROM comments WHERE item_id = ? AND state != 'draft'", item.id)!.n
        ? T('This item has comments, so it changes only through a new version')
        : T('Someone is commenting on this item'));
    run('UPDATE items SET removed_at = ? WHERE id = ?', now(), item.id);
    return { ok: true };
  });

  /** Replace the file of an item: while nobody has commented (any state), or as the next version between rounds. */
  app.post('/api/items/:id/versions', async (req) => {
    const { item, review } = ownItem(req, (req.params as any).id);
    const [u] = await readUploads(req, review.creator_id);
    if (!u) fail(400, 'Choose a file');
    if (!u.stored) fail(400, u.error!);
    const round = currentRound(review.id);
    if (review.state === 'draft' || (round?.state === 'open' && commentsOnItem(item.id) === 0)) {
      // Replace in place: same version number, new file.
      const v = one('SELECT * FROM versions WHERE item_id = ? ORDER BY number DESC LIMIT 1', item.id)!;
      // Reviewers who already opened the replaced file are told (item opens are reported by the reviewer page).
      const openedBy = new Set(all('SELECT reviewer_id FROM item_views WHERE item_id = ? AND version_id = ?', item.id, v.id).map((w) => w.reviewer_id));
      run('DELETE FROM versions WHERE id = ?', v.id);
      const id = insertVersion(item.id, u.stored!, v.round_number);
      run('UPDATE versions SET number = ? WHERE id = ?', v.number, id);
      if (review.state !== 'draft')
        for (const r of activeReviewers(review.id))
          if (openedBy.has(r.id))
            notify({ reviewId: review.id, to: { kind: 'reviewer', id: r.id }, kind: 'replaced', text: (lang) => tr(lang, '{creator} replaced the file "{title}"', { creator: creatorOf(review.id).name, title: item.title }) });
      return { ok: true, replaced: true };
    }
    if (round?.state === 'open')
      fail(409, one("SELECT COUNT(*) n FROM comments WHERE item_id = ? AND state != 'draft'", item.id)!.n
        ? T('Someone has commented on this item, so it changes only through a new version')
        : T('Someone is commenting on this item'));
    if (itemApprovedBefore(item.id, (round?.number ?? 0) + 1)) fail(409, 'This item is approved. Use "Upload final file" for small fixes');
    // Next version, waiting to be sent.
    run('DELETE FROM versions WHERE item_id = ? AND round_number IS NULL', item.id);
    insertVersion(item.id, u.stored!, null);
    return { ok: true, pending: true };
  });

  app.delete('/api/items/:id/pending-version', async (req) => {
    const { item } = ownItem(req, (req.params as any).id);
    run('DELETE FROM versions WHERE item_id = ? AND round_number IS NULL AND number > 1', item.id);
    return { ok: true };
  });

  app.post('/api/items/:id/final', async (req) => {
    const { item, review } = ownItem(req, (req.params as any).id);
    if (review.state === 'archived') fail(409, 'This review is archived');
    const d = latestDecision(item.id);
    if (d?.decision !== 'small_fixes' || currentRound(review.id)?.state !== 'closed' && d.round_number === currentRound(review.id)?.number)
      fail(409, 'A final file is for items approved with small fixes, after the round closes');
    const [u] = await readUploads(req, review.creator_id);
    if (!u?.stored) fail(400, u?.error ?? T('Choose a file'));
    const vid = insertVersion(item.id, u.stored!, currentRound(review.id)!.number);
    insert('INSERT INTO final_files (item_id, version_id, created_at) VALUES (?,?,?)', item.id, vid, now());
    const approver = approverOf(review.id);
    if (approver) notify({ reviewId: review.id, to: { kind: 'reviewer', id: approver.id }, kind: 'final_file', text: (lang) => tr(lang, 'Final file ready for "{title}". Compare it with the earlier version.', { title: item.title }) });
    maybeComplete(review.id);
    return { ok: true };
  });
}
