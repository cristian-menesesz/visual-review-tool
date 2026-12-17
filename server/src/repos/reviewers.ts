import { all, insert, now, one, run } from '../db.js';

/** Repositorio de revisores: sus datos, su rol y su enlace personal (con los enlaces reemplazados). */

type Row = Record<string, any>;

export const findReviewer = (id: number) => one<Row>('SELECT * FROM reviewers WHERE id = ?', id);
export const findActiveReviewer = (id: number, reviewId: number) =>
  one<Row>('SELECT * FROM reviewers WHERE id = ? AND review_id = ? AND removed_at IS NULL', id, reviewId);
export const findByToken = (token: string) => one<Row>('SELECT * FROM reviewers WHERE token = ?', token);
/** Revisión a la que pertenecía un enlace que ya fue reemplazado. */
export const reviewOfReplacedToken = (token: string) =>
  one<Row>('SELECT r.review_id FROM old_tokens o JOIN reviewers r ON r.id = o.reviewer_id WHERE o.token = ?', token);

export const nextPosition = (reviewId: number) =>
  ((one<Row>('SELECT MAX(position) n FROM reviewers WHERE review_id = ?', reviewId)!.n as number | null) ?? 0) + 1;
export const insertReviewer = (reviewId: number, name: string, contact: string, role: string, token: string, position: number) =>
  insert('INSERT INTO reviewers (review_id, name, contact, role, token, position, created_at) VALUES (?,?,?,?,?,?,?)',
    reviewId, name, contact, role, token, position, now());

export const setPreferences = (id: number, backupEmail: string | null, lang: string | null) =>
  run('UPDATE reviewers SET backup_email = ?, lang = ? WHERE id = ?', backupEmail, lang, id);
export const setName = (id: number, name: string) => run('UPDATE reviewers SET name = ? WHERE id = ?', name, id);
export const setBackupEmail = (id: number, email: string | null) => run('UPDATE reviewers SET backup_email = ? WHERE id = ?', email, id);
export const setLang = (id: number, lang: string | null) => run('UPDATE reviewers SET lang = ? WHERE id = ?', lang, id);
export const setContact = (id: number, contact: string) => run('UPDATE reviewers SET contact = ? WHERE id = ?', contact, id);

export const setRoleApprover = (id: number) => run("UPDATE reviewers SET role = 'approver' WHERE id = ?", id);
/** Invariante: una sola persona aprueba. Quien aprobaba pasa a revisor y la nueva pasa a aprobar (todo o nada lo da quien llama). */
export const makeApprover = (reviewId: number, id: number) => {
  run("UPDATE reviewers SET role = 'reviewer' WHERE review_id = ? AND role = 'approver'", reviewId);
  setRoleApprover(id);
};
export const deleteReviewer = (id: number) => run('DELETE FROM reviewers WHERE id = ?', id);
export const markRemoved = (id: number) => run("UPDATE reviewers SET removed_at = ?, role = 'reviewer' WHERE id = ?", now(), id);

/** Cambia el enlace personal y recuerda el anterior para poder avisar que fue reemplazado. */
export const replaceToken = (id: number, oldToken: string, newToken: string) => {
  run('INSERT INTO old_tokens (token, reviewer_id, replaced_at) VALUES (?,?,?) ON CONFLICT DO NOTHING', oldToken, id, now());
  run('UPDATE reviewers SET token = ? WHERE id = ?', newToken, id);
};

export const lastLinkOpen = (id: number) => one<Row>('SELECT at, device FROM link_opens WHERE reviewer_id = ? ORDER BY id DESC LIMIT 1', id);
export const recordLinkOpen = (id: number, device: string) =>
  run('INSERT INTO link_opens (reviewer_id, at, device) VALUES (?,?,?)', id, now(), device);
export const recordItemView = (reviewerId: number, itemId: number, versionId: number) =>
  run('INSERT INTO item_views (reviewer_id, item_id, version_id, at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING', reviewerId, itemId, versionId, now());
/** «¿No eres tú?»: aviso del revisor y su deshacer. */
export const lastNotMe = (reviewerId: number) =>
  one<Row>('SELECT * FROM not_me WHERE reviewer_id = ? AND undone_at IS NULL ORDER BY id DESC LIMIT 1', reviewerId);
export const undoNotMe = (id: number) => run('UPDATE not_me SET undone_at = ? WHERE id = ?', now(), id);
export const recordNotMe = (reviewerId: number, notificationId: number) =>
  insert('INSERT INTO not_me (reviewer_id, notification_id, created_at) VALUES (?,?,?)', reviewerId, notificationId, now());

export const activeOf = (reviewId: any) =>
  all('SELECT * FROM reviewers WHERE review_id = ? AND removed_at IS NULL ORDER BY position', reviewId);

export const approverOf = (reviewId: any) =>
  one("SELECT * FROM reviewers WHERE review_id = ? AND removed_at IS NULL AND role = 'approver'", reviewId);

export const nameOf = (id: any) =>
  one('SELECT name FROM reviewers WHERE id = ?', id);

export const tokenOf = (id: any) =>
  one('SELECT token FROM reviewers WHERE id = ?', id);

export const listOf = (reviewId: any) =>
  all('SELECT * FROM reviewers WHERE review_id = ? ORDER BY position', reviewId);

export const linkOpens = (reviewerId: any) =>
  all('SELECT at, device FROM link_opens WHERE reviewer_id = ? ORDER BY id DESC LIMIT 500', reviewerId);

export const viewersOf = (itemId: any, versionId: any) =>
  all(`SELECT r.name FROM item_views w JOIN reviewers r ON r.id = w.reviewer_id
           WHERE w.item_id = ? AND w.version_id = ? AND r.removed_at IS NULL ORDER BY r.position`, itemId, versionId);

export const idOf = (id: any) =>
  one('SELECT id FROM reviewers WHERE id = ?', id);

export const unsubscribe = (at: any, id: any) =>
  run('UPDATE reviewers SET unsubscribed_at = COALESCE(unsubscribed_at, ?) WHERE id = ?', at, id);

export const resubscribe = (id: any) =>
  run('UPDATE reviewers SET unsubscribed_at = NULL WHERE id = ?', id);

export const unsubscribedAtOf = (id: any) =>
  one('SELECT unsubscribed_at FROM reviewers WHERE id = ?', id);

export const contextForFailure = (id: any) =>
  one(`SELECT rv.name AS reviewer, r.id AS review_id, r.title, c.id AS creator_id, c.name AS creator
     FROM reviewers rv JOIN reviews r ON r.id = rv.review_id JOIN creators c ON c.id = r.creator_id WHERE rv.id = ?`, id);

export const unsubscribedAndCreator = (id: any) =>
  one('SELECT rv.unsubscribed_at, v.creator_id FROM reviewers rv JOIN reviews v ON v.id = rv.review_id WHERE rv.id = ?', id);

export const unsubscribedWithContext = (id: any) =>
  one(`SELECT rv.unsubscribed_at, r.title, c.name FROM reviewers rv JOIN reviews r ON r.id = rv.review_id JOIN creators c ON c.id = r.creator_id WHERE rv.id = ?`, id);

export const langOf = (id: any) =>
  one('SELECT lang FROM reviewers WHERE id = ?', id);

export const positionOf = (id: any) =>
  one('SELECT position FROM reviewers WHERE id = ?', id);

export const activeIdOf = (id: any, reviewId: any) =>
  one('SELECT id FROM reviewers WHERE id = ? AND review_id = ? AND removed_at IS NULL', id, reviewId);

export const insertReviewerAt = (reviewId: any, name: any, contact: any, role: any, token: any, position: any, createdAt: any) =>
  insert('INSERT INTO reviewers (review_id, name, contact, role, token, position, created_at) VALUES (?,?,?,?,?,?,?)', reviewId, name, contact, role, token, position, createdAt);

export const updateBackupEmail = (email: any, id: any) =>
  run('UPDATE reviewers SET backup_email = ? WHERE id = ?', email, id);
