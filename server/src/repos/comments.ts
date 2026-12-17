import { all } from '../db.js';

/** Repositorio de comentarios (se amplía por etapas: hoy solo las consultas que necesitan otros módulos). */

/** Comentarios guardados o en borrador de un revisor que aún no se enviaron. */
export const unsentCommentsOf = (reviewerId: number) =>
  all<{ id: number }>("SELECT id FROM comments WHERE reviewer_id = ? AND state != 'sent'", reviewerId);
