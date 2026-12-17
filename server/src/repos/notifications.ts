import { all, now, run } from '../db.js';

/** Repositorio de avisos dentro de la aplicación (campana). */

export const forCreator = (reviewId: number) =>
  all("SELECT * FROM notifications WHERE review_id = ? AND recipient_kind = 'creator' ORDER BY id DESC LIMIT 100", reviewId);
export const markCreatorRead = (reviewId: number) =>
  run("UPDATE notifications SET read_at = ? WHERE review_id = ? AND recipient_kind = 'creator' AND read_at IS NULL", now(), reviewId);
