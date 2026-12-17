import { all, insert, one, run } from '../db.js';

/** Repositorio de la cola de mensajes salientes (correo y chat) y sus reintentos. */

export const skipPendingOfReviewer = (reviewerId: any) =>
  run(`UPDATE outbox SET status = 'skipped', error = 'unsubscribed' WHERE recipient_kind = 'reviewer' AND recipient_id = ? AND status IN ('pending','waiting_cap')`, reviewerId);

export const enqueueNotification = (channel: any, toAddr: any, subject: any, body: any, createdAt: any, reviewId: any, recipientKind: any, recipientId: any, link: any, mainChannel: any, backupChannel: any, nextAttemptAt: any, lang: any) =>
  insert(`INSERT INTO outbox (channel, to_addr, subject, body, status, created_at, review_id, recipient_kind, recipient_id, link, main_channel, backup_channel, next_attempt_at, lang)
     VALUES (?,?,?,?, 'pending', ?,?,?,?,?,?,?,?,?)`, channel, toAddr, subject, body, createdAt, reviewId, recipientKind, recipientId, link, mainChannel, backupChannel, nextAttemptAt, lang);

export const enqueueEmail = (toAddr: any, subject: any, body: any, createdAt: any, link: any, nextAttemptAt: any, lang: any) =>
  insert(`INSERT INTO outbox (channel, to_addr, subject, body, status, created_at, link, main_channel, next_attempt_at, lang) VALUES ('email',?,?,?, 'pending', ?,?, 'email', ?, ?)`, toAddr, subject, body, createdAt, link, nextAttemptAt, lang);

export const releaseWaitingCap = (at: any) =>
  run(`UPDATE outbox SET status = 'pending', next_attempt_at = ? WHERE status = 'waiting_cap'`, at);

export const duePending = (at: any) =>
  all(`SELECT * FROM outbox WHERE status = 'pending' AND COALESCE(next_attempt_at, 0) <= ? ORDER BY id LIMIT 50`, at);

export const markSending = (at: any, id: any) =>
  run(`UPDATE outbox SET status = 'sending', attempted_at = ? WHERE id = ? AND status = 'pending'`, at, id);

export const retryLater = (error: any, nextAttemptAt: any, id: any) =>
  run(`UPDATE outbox SET status = 'pending', error = ?, next_attempt_at = ? WHERE id = ?`, error, nextAttemptAt, id);

export const skipUnsubscribed = (id: any) =>
  run(`UPDATE outbox SET status = 'skipped', error = 'unsubscribed' WHERE id = ?`, id);

export const markWaitingCap = (attempts: any, mainError: any, error: any, id: any) =>
  run(`UPDATE outbox SET status = 'waiting_cap', attempts = ?, main_error = ?, error = ? WHERE id = ?`, attempts, mainError, error, id);

export const markDelivered = (usedChannel: any, toAddr: any, deliveredAt: any, attempts: any, mainError: any, error: any, id: any) =>
  run(`UPDATE outbox SET status = 'delivered', used_channel = ?, to_addr = ?, delivered_at = ?, attempts = ?, main_error = ?, error = ? WHERE id = ?`, usedChannel, toAddr, deliveredAt, attempts, mainError, error, id);

export const scheduleRetry = (attempts: any, mainError: any, error: any, nextAttemptAt: any, id: any) =>
  run(`UPDATE outbox SET status = 'pending', attempts = ?, main_error = ?, error = ?, next_attempt_at = ? WHERE id = ?`, attempts, mainError, error, nextAttemptAt, id);

export const markFailed = (attempts: any, mainError: any, error: any, id: any) =>
  run(`UPDATE outbox SET status = 'failed', attempts = ?, main_error = ?, error = ? WHERE id = ?`, attempts, mainError, error, id);

export const latestOfReviewer = (reviewerId: any) =>
  one(`SELECT * FROM outbox WHERE recipient_kind = 'reviewer' AND recipient_id = ? AND status IN ('pending','sending','delivered','failed','waiting_cap') ORDER BY id DESC LIMIT 1`, reviewerId);

export const insertCreatorSend = (channel: any, toAddr: any, subject: any, body: any, createdAt: any, creatorId: any, mainChannel: any, attemptedAt: any, lang: any) =>
  insert(`INSERT INTO outbox (channel, to_addr, subject, body, status, created_at, recipient_kind, recipient_id, main_channel, attempted_at, attempts, lang)
     VALUES (?,?,?,?, 'sending', ?, 'creator', ?, ?, ?, 1, ?)`, channel, toAddr, subject, body, createdAt, creatorId, mainChannel, attemptedAt, lang);

export const markSentDirect = (usedChannel: any, deliveredAt: any, error: any, id: any) =>
  run(`UPDATE outbox SET status = 'delivered', used_channel = ?, delivered_at = ?, error = ? WHERE id = ?`, usedChannel, deliveredAt, error, id);

export const markDirectFailed = (error: any, mainError: any, id: any) =>
  run(`UPDATE outbox SET status = 'failed', error = ?, main_error = ? WHERE id = ?`, error, mainError, id);

export const resetSending = () =>
  run(`UPDATE outbox SET status = 'pending' WHERE status = 'sending'`);

/** Correos entregados desde un momento dado (para el límite mensual). */
export const emailsDeliveredSince = (since: number): number =>
  one<{ n: number }>(`SELECT COUNT(*) AS n FROM outbox WHERE used_channel = 'email' AND delivered_at >= ?`, since)!.n;
