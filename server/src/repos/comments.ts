import { all, insert, now, one, run } from '../db.js';

/** Repositorio de comentarios (se amplía por etapas: hoy solo las consultas que necesitan otros módulos). */

/** Comentarios guardados o en borrador de un revisor que aún no se enviaron. */
export const unsentCommentsOf = (reviewerId: number) =>
  all<{ id: number }>("SELECT id FROM comments WHERE reviewer_id = ? AND state != 'sent'", reviewerId);

type Row = Record<string, any>;

export const find = (id: number) => one<Row>('SELECT * FROM comments WHERE id = ?', id);
/** El comentario junto con la revisión a la que pertenece. */
export const findWithReview = (id: number) =>
  one<Row>('SELECT c.*, i.review_id FROM comments c JOIN items i ON i.id = c.item_id WHERE c.id = ?', id);
export const findOfReviewer = (id: number, reviewerId: number) =>
  one<Row>('SELECT * FROM comments WHERE id = ? AND reviewer_id = ?', id, reviewerId);
export const countOnItem = (itemId: number) => one<Row>('SELECT COUNT(*) n FROM comments WHERE item_id = ?', itemId)!.n as number;
/** Comentarios del ítem que ya no son borradores (guardados o enviados). */
export const countNonDraftOnItem = (itemId: number) =>
  one<Row>("SELECT COUNT(*) n FROM comments WHERE item_id = ? AND state != 'draft'", itemId)!.n as number;
export const countInRound = (itemId: number, roundNumber: number) =>
  one<Row>('SELECT COUNT(*) n FROM comments WHERE item_id = ? AND round_number = ?', itemId, roundNumber)!.n as number;
export const markDone = (id: number, note: string | null) => run("UPDATE comments SET status = 'done', done_note = ? WHERE id = ?", note, id);
export const setStatusClearingNote = (id: number, status: string) => run('UPDATE comments SET status = ?, done_note = NULL WHERE id = ?', status, id);
/** Clip de voz de un revisor junto con el estado de su comentario. */
export const findClipOfReviewer = (id: number, reviewerId: number) =>
  one<Row>('SELECT k.*, c.state comment_state FROM clips k JOIN comments c ON c.id = k.comment_id WHERE k.id = ? AND k.reviewer_id = ?', id, reviewerId);

export const insertDraft = (c: { itemId: number; reviewerId: number; versionId: number; page: number | null; roundNumber: number; text: string; marksJson: string; general: boolean }) => {
  const t = now();
  return insert('INSERT INTO comments (item_id, reviewer_id, version_id, page, round_number, text, marks_json, general, state, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    c.itemId, c.reviewerId, c.versionId, c.page, c.roundNumber, c.text, c.marksJson, c.general ? 1 : 0, 'draft', t, t);
};
export const updateContent = (id: number, text: string, marksJson: string, general: boolean, edited: number) =>
  run('UPDATE comments SET text = ?, marks_json = ?, general = ?, updated_at = ?, edited = ? WHERE id = ?', text, marksJson, general ? 1 : 0, now(), edited, id);
/** Guarda el comentario (de borrador a «guardado») con su número, su recorte y el área marcada. */
export const markSaved = (id: number, number: number, boxJson: string, general: boolean, crop: string | null) =>
  run("UPDATE comments SET state = 'saved', number = ?, box_json = ?, general = ?, crop_file = ?, visible_since = COALESCE(visible_since, ?), updated_at = ? WHERE id = ?",
    number, boxJson, general ? 1 : 0, crop, now(), now(), id);
export const setStatus = (id: number, status: string) => run('UPDATE comments SET status = ? WHERE id = ?', status, id);
export const skip = (id: number, previousStatus: string) => run("UPDATE comments SET status = 'skipped', prev_status = ? WHERE id = ?", previousStatus, id);
export const unskip = (id: number) => run('UPDATE comments SET status = COALESCE(prev_status, ?), prev_status = NULL WHERE id = ?', 'open', id);
/** Última vez que se omitió el comentario, para saber en qué ronda y si aún se puede deshacer. */
export const lastSkipEvent = (id: number) =>
  one<Row>("SELECT round_number FROM comment_events WHERE comment_id = ? AND event LIKE 'Skipped%' ORDER BY id DESC LIMIT 1", id);
/** Alguien más (otra persona distinta del revisor) ya respondió en el hilo. */
export const otherParticipant = (commentId: number, reviewerId: number) =>
  one<Row>('SELECT r.name FROM replies p LEFT JOIN reviewers r ON r.id = p.reviewer_id WHERE p.comment_id = ? AND (p.reviewer_id IS NULL OR p.reviewer_id != ?) LIMIT 1', commentId, reviewerId);

/** Títulos de los ítems donde el revisor tiene comentarios guardados sin enviar. */
export const titlesWithSavedComments = (reviewerId: number) =>
  all<Row>("SELECT i.title FROM items i WHERE i.id IN (SELECT item_id FROM comments WHERE reviewer_id = ? AND state = 'saved') ORDER BY i.position, i.id", reviewerId)
    .map((i) => i.title as string);
/** Comentarios que aún piden trabajo (o los guardados del propio revisor): sin ellos no se puede pedir cambios. */
export const countPendingForDecision = (itemId: number, reviewerId: number) =>
  one<Row>(`SELECT COUNT(*) n FROM comments WHERE item_id = ? AND ((state = 'sent' AND status IN ('open','not_yet','preferred_earlier','done')) OR (reviewer_id = ? AND state = 'saved'))`, itemId, reviewerId)!.n as number;
export const countUnresolved = (itemId: number) =>
  one<Row>("SELECT COUNT(*) n FROM comments WHERE item_id = ? AND state IN ('saved','sent') AND status IN ('open','not_yet','preferred_earlier','done','fix_list')", itemId)!.n as number;
/** Comentarios cerrados por aprobación o en lista de arreglos, que vuelven a abrirse al reabrir el ítem. */
export const closedByApproval = (itemId: number) =>
  all<Row>("SELECT * FROM comments WHERE item_id = ? AND state = 'sent' AND status IN ('closed_approved','fix_list')", itemId);
export const restorePreviousStatus = (id: number) =>
  run('UPDATE comments SET status = COALESCE(prev_status, ?), prev_status = NULL WHERE id = ?', 'open', id);
/** Comentario general ya enviado que deja constancia del motivo al reabrir un ítem entre rondas. */
export const insertReopenNote = (itemId: number, reviewerId: number, versionId: number, roundNumber: number, number: number, text: string, at: number) =>
  insert(`INSERT INTO comments (item_id, reviewer_id, version_id, page, round_number, number, text, marks_json, box_json, general, state, status, created_at, updated_at, sent_at, visible_since)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    itemId, reviewerId, versionId, 1, roundNumber, number, text, '[]', JSON.stringify({ x: 0, y: 0, w: 1, h: 1 }), 1, 'sent', 'open', at, at, at, at);

export const countFixList = (itemId: any) =>
  one("SELECT COUNT(*) n FROM comments WHERE item_id = ? AND status = 'fix_list'", itemId);

export const itemTitle = (commentId: any) =>
  one('SELECT i.title FROM comments c JOIN items i ON i.id = c.item_id WHERE c.id = ?', commentId);

export const insertEvent = (commentId: any, at: any, actor: any, event: any, roundNumber: any) =>
  insert('INSERT INTO comment_events (comment_id, at, actor, event, round_number) VALUES (?,?,?,?,?)', commentId, at, actor, event, roundNumber);

export const setBox = (boxJson: any, general: any, id: any) =>
  run('UPDATE comments SET box_json = ?, general = ? WHERE id = ?', boxJson, general, id);

export const markSent = (sentAt: any, number: any, note: any, visibleSince: any, id: any) =>
  run("UPDATE comments SET state = 'sent', sent_at = ?, number = ?, history_note = COALESCE(?, history_note), visible_since = COALESCE(visible_since, ?) WHERE id = ?", sentAt, number, note, visibleSince, id);

export const draftsOf = (reviewerId: any) =>
  all("SELECT id FROM comments WHERE reviewer_id = ? AND state = 'draft'", reviewerId);

export const maxNumber = (itemId: any) =>
  one('SELECT MAX(number) n FROM comments WHERE item_id = ?', itemId);

export const removeEventsOf = (commentId: any) =>
  run('DELETE FROM comment_events WHERE comment_id = ?', commentId);

export const remove = (id: any) =>
  run('DELETE FROM comments WHERE id = ?', id);

export const numberOf = (id: any) =>
  one('SELECT number FROM comments WHERE id = ?', id);

export const doneInEarlierRound = (reviewId: any, roundNumber: any) =>
  all(`SELECT c.id FROM comments c JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND c.state = 'sent' AND c.status = 'done'
       AND (SELECT round_number FROM comment_events e WHERE e.comment_id = c.id AND e.event LIKE 'marked done%' ORDER BY e.id DESC LIMIT 1) < ?`, reviewId, roundNumber);

export const reopen = (id: any) =>
  run("UPDATE comments SET status = 'open' WHERE id = ?", id);

export const pendingOfItem = (itemId: any) =>
  all(`SELECT id FROM comments WHERE item_id = ? AND state = 'sent' AND status IN ('open','not_yet','preferred_earlier','done')`, itemId);

export const closeAsApproved = (id: any) =>
  run("UPDATE comments SET prev_status = status, status = 'closed_approved' WHERE id = ?", id);

export const moveToFixList = (id: any) =>
  run("UPDATE comments SET prev_status = status, status = 'fix_list' WHERE id = ? AND status != 'done'", id);

export const openOfItem = (itemId: any) =>
  all("SELECT id FROM comments WHERE item_id = ? AND state = 'sent' AND status IN ('open','not_yet','preferred_earlier','fix_list')", itemId);

export const countSavedOf = (reviewerId: any) =>
  one("SELECT COUNT(*) n FROM comments WHERE reviewer_id = ? AND state = 'saved'", reviewerId);

export const countOpenOfReview = (reviewId: any) =>
  one(`SELECT COUNT(*) n FROM comments c JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND i.removed_at IS NULL AND c.state = 'sent'
         AND c.status IN ('open','not_yet','preferred_earlier','fix_list')`, reviewId);

export const countDoneOfReview = (reviewId: any) =>
  one(`SELECT COUNT(*) n FROM comments c JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND i.removed_at IS NULL AND c.state = 'sent' AND c.status = 'done'`, reviewId);

/** Comentarios de un revisor listos para enviar. Un envío automático (al cerrar la ronda) incluye también los borradores. */
export const sendable = (reviewerId: number, automatic: boolean, itemId?: number) =>
  all<Row>(`SELECT c.* FROM comments c WHERE c.reviewer_id = ? AND c.state IN ${automatic ? "('saved','draft')" : "('saved')"} ${itemId ? 'AND c.item_id = ?' : ''}`,
    ...(itemId ? [reviewerId, itemId] : [reviewerId]));

export const countUnsentOf = (reviewerId: any) =>
  one("SELECT COUNT(*) n FROM comments WHERE reviewer_id = ? AND state IN ('saved','draft')", reviewerId);

export const listOfItem = (itemId: any) =>
  all('SELECT * FROM comments WHERE item_id = ? ORDER BY COALESCE(number, 1e9), id', itemId);

export const lastDoneMark = (commentId: any) =>
  one("SELECT id, event, round_number FROM comment_events WHERE comment_id = ? AND event LIKE 'marked done%' ORDER BY id DESC LIMIT 1", commentId);

export const lastResponseBefore = (commentId: any, markId: any) =>
  one(`SELECT event FROM comment_events WHERE comment_id = ? AND id < ? AND event IN ('not yet','preferred the earlier version','confirmed fixed','carried over','no response: still open','undid done')
     ORDER BY id DESC LIMIT 1`, commentId, markId);

export const eventsOf = (commentId: any) =>
  all('SELECT e.at, e.actor, e.event, e.round_number, t.name via_name FROM comment_events e LEFT JOIN agent_tokens t ON t.id = e.via_token_id WHERE e.comment_id = ? ORDER BY e.id', commentId);

export const countOpenAnyItemOfReview = (reviewId: any) =>
  one(`SELECT COUNT(*) n FROM comments c JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND c.state = 'sent' AND c.status IN ('open','not_yet','preferred_earlier','fix_list')`, reviewId);

export const needingCrop = () =>
  all(`SELECT * FROM comments WHERE state IN ('saved','sent') AND general = 0 AND crop_file IS NULL AND box_json IS NOT NULL
       AND marks_json != '[]' ORDER BY id LIMIT 50`);

export const setCrop = (file: any, id: any) =>
  run('UPDATE comments SET crop_file = ? WHERE id = ? AND crop_file IS NULL', file, id);

export const insertEventVia = (commentId: any, at: any, actor: any, event: any, roundNumber: any, viaTokenId: any) =>
  insert('INSERT INTO comment_events (comment_id, at, actor, event, round_number, via_token_id) VALUES (?,?,?,?,?,?)', commentId, at, actor, event, roundNumber, viaTokenId);

export const sentCountByVersion = (itemId: any) =>
  all("SELECT v.number, COUNT(c.id) n FROM comments c JOIN versions v ON v.id = c.version_id WHERE c.item_id = ? AND c.state = 'sent' GROUP BY v.number", itemId);

export const sentOnPage = (itemId: any, versionId: any, page: any) =>
  all("SELECT * FROM comments WHERE item_id = ? AND version_id = ? AND page = ? AND state = 'sent' ORDER BY number", itemId, versionId, page);

export const sentOnPageAnyOrder = (itemId: any, versionId: any, page: any) =>
  all("SELECT * FROM comments WHERE item_id = ? AND version_id = ? AND page = ? AND state = 'sent'", itemId, versionId, page);

export const unresolvedOfReview = (reviewId: any) =>
  all("SELECT c.id FROM comments c JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND c.state = 'sent' AND c.status IN ('open','not_yet','preferred_earlier','done')", reviewId);

/** Comentarios enviados con cualquiera de los estados dados; `statuses` es una lista SQL fija escrita por el código, p. ej. ('open','done'). */
export const countSentByStatuses = (reviewId: number, statuses: string) =>
  one(`SELECT COUNT(*) n FROM comments c JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND i.removed_at IS NULL AND c.state = 'sent' AND c.status IN ${statuses}`, reviewId);
