import { all, insert, now, run } from '../db.js';

/** Repositorio de avisos dentro de la aplicación (campana). */

export const forCreator = (reviewId: number) =>
  all("SELECT * FROM notifications WHERE review_id = ? AND recipient_kind = 'creator' ORDER BY id DESC LIMIT 100", reviewId);
export const markCreatorRead = (reviewId: number) =>
  run("UPDATE notifications SET read_at = ? WHERE review_id = ? AND recipient_kind = 'creator' AND read_at IS NULL", now(), reviewId);

export const forReviewer = (reviewerId: number) =>
  all("SELECT * FROM notifications WHERE recipient_kind = 'reviewer' AND recipient_id = ? ORDER BY id DESC LIMIT 50", reviewerId);
export const remove = (id: number) => run('DELETE FROM notifications WHERE id = ?', id);
export const markReviewerRead = (reviewerId: number) =>
  run("UPDATE notifications SET read_at = ? WHERE recipient_kind = 'reviewer' AND recipient_id = ? AND read_at IS NULL", now(), reviewerId);

export const insertNotification = (reviewId: any, recipientKind: any, recipientId: any, text: any, link: any, sendsMessage: any, createdAt: any, kind: any) =>
  insert('INSERT INTO notifications (review_id, recipient_kind, recipient_id, text, link, sends_message, created_at, kind) VALUES (?,?,?,?,?,?,?,?)', reviewId, recipientKind, recipientId, text, link, sendsMessage, createdAt, kind);

export const markSendsMessage = (id: any) =>
  run('UPDATE notifications SET sends_message = 1 WHERE id = ?', id);
