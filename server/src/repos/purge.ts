import { all, exec, run, tx, withoutIntegrityChecks } from '../db.js';

/** Borrado definitivo de una revisión: qué archivos tiene y cómo se elimina su contenido de la base. */

/** Archivos que pertenecen a la revisión (versiones, recortes y grabaciones), para quitarlos del disco. */
export function filesOfReview(reviewId: number): string[] {
  const itemIds = all('SELECT id FROM items WHERE review_id = ?', reviewId).map((i) => i.id);
  const inItems = itemIds.length ? `(${itemIds.join(',')})` : '(NULL)';
  return [
    ...all(`SELECT file, display_file, tiles_base FROM versions WHERE item_id IN ${inItems}`).flatMap((v) => [v.file, v.display_file, `${v.file}.words.json`, v.tiles_base && `${v.tiles_base}_files`, v.tiles_base && `${v.tiles_base}.dzi`]),
    ...all(`SELECT crop_file FROM comments WHERE item_id IN ${inItems}`).map((c) => c.crop_file),
    ...all(`SELECT k.file FROM clips k JOIN comments c ON c.id = k.comment_id WHERE c.item_id IN ${inItems}`).map((k) => k.file),
  ].filter(Boolean) as string[];
}

/** Borra el contenido de la revisión y deja sus enlaces inservibles. La revisión queda marcada como purgada. */
export function eraseReview(reviewId: number, at: number) {
  const itemIds = all('SELECT id FROM items WHERE review_id = ?', reviewId).map((i) => i.id);
  const inItems = itemIds.length ? `(${itemIds.join(',')})` : '(NULL)';
  const reviewerIds = all('SELECT id FROM reviewers WHERE review_id = ?', reviewId).map((x) => x.id);
  const inRev = reviewerIds.length ? `(${reviewerIds.join(',')})` : '(NULL)';
  withoutIntegrityChecks(() => {
    tx(() => {
      const commentIds = `(SELECT id FROM comments WHERE item_id IN ${inItems})`;
      for (const sql of [
        `DELETE FROM clips WHERE comment_id IN ${commentIds}`, `DELETE FROM replies WHERE comment_id IN ${commentIds}`, `DELETE FROM questions WHERE comment_id IN ${commentIds}`,
        `DELETE FROM comment_events WHERE comment_id IN ${commentIds}`, `DELETE FROM comments WHERE item_id IN ${inItems}`,
        `DELETE FROM decisions WHERE item_id IN ${inItems}`, `DELETE FROM final_files WHERE item_id IN ${inItems}`,
        `DELETE FROM versions WHERE item_id IN ${inItems}`, `DELETE FROM items WHERE review_id = ${reviewId}`,
        `DELETE FROM link_opens WHERE reviewer_id IN ${inRev}`, `DELETE FROM item_views WHERE reviewer_id IN ${inRev}`, `DELETE FROM reviewer_sends WHERE reviewer_id IN ${inRev}`,
        `DELETE FROM old_tokens WHERE reviewer_id IN ${inRev}`, `DELETE FROM not_me WHERE reviewer_id IN ${inRev}`,
        `DELETE FROM graces WHERE round_id IN (SELECT id FROM rounds WHERE review_id = ${reviewId})`,
        `DELETE FROM date_requests WHERE review_id = ${reviewId}`, `DELETE FROM notifications WHERE review_id = ${reviewId}`,
        `UPDATE reviewers SET token = 'purged-' || id, contact = '' WHERE review_id = ${reviewId}`,
      ]) exec(sql);
      run('UPDATE reviews SET purged_at = ? WHERE id = ?', at, reviewId);
    });
  });
}
