import { all, one, run } from '../db.js';

/** Repositorio de rondas: prórrogas, envíos de los revisores y comentarios que pasan de una ronda a otra. */

type Row = Record<string, any>;

export const gracesOfRound = (roundId: number) => all<Row>('SELECT * FROM graces WHERE round_id = ? ORDER BY id', roundId);
/** ¿Este revisor ya envió a mano sus comentarios en la ronda? */
export const hasSentManually = (reviewerId: number, roundId: number) =>
  !!one('SELECT 1 x FROM reviewer_sends WHERE reviewer_id = ? AND round_id = ? AND automatic = 0', reviewerId, roundId);
/** Comentarios enviados que siguen sin resolverse y pasan a la ronda siguiente. */
export const carriedOverCommentIds = (reviewId: number) =>
  all<Row>("SELECT c.id FROM comments c JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND c.state = 'sent' AND c.status IN ('open','not_yet','preferred_earlier','done')", reviewId)
    .map((c) => c.id as number);
