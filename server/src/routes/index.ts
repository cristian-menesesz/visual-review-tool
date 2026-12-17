import type { FastifyInstance } from 'fastify';
import { registerAuth } from './auth.js';
import { registerAccount } from './account.js';
import { registerReviews } from './reviews.js';
import { registerDateRequests } from './dateRequests.js';
import { registerItems } from './items.js';
import { registerReviewers } from './reviewers.js';
import { registerThreads } from './threads.js';
import { registerReviewerComments } from './reviewerComments.js';
import { registerReviewerRound } from './reviewerRound.js';

/**
 * Capa de transporte: cada archivo agrupa las rutas de un recurso o de un rol.
 * Creadora (sesión por cookie): auth, account, reviews, dateRequests, items, reviewers, threads.
 * Revisor (enlace personal): reviewerComments, reviewerRound.
 */
export function registerRoutes(app: FastifyInstance) {
  registerAuth(app);
  registerAccount(app);
  registerReviews(app);
  registerDateRequests(app);
  registerItems(app);
  registerReviewers(app);
  registerThreads(app);
  registerReviewerComments(app);
  registerReviewerRound(app);
}
