import { all, insert, one, run } from '../db.js';

/** Repositorio de los tokens de agentes externos y del registro de lo que hicieron. */

export const findByHash = (hash: any) =>
  one('SELECT * FROM agent_tokens WHERE token_hash = ?', hash);

export const touch = (at: any, id: any) =>
  run('UPDATE agent_tokens SET last_used_at = ? WHERE id = ?', at, id);

export const recordAction = (creatorId: any, tokenId: any, reviewId: any, tool: any, summary: any, at: any) =>
  insert('INSERT INTO agent_actions (creator_id, token_id, review_id, tool, summary, at) VALUES (?,?,?,?,?,?)', creatorId, tokenId, reviewId, tool, summary, at);

export const listTokens = (creatorId: any) =>
  all('SELECT * FROM agent_tokens WHERE creator_id = ? ORDER BY id DESC', creatorId);

export const insertToken = (creatorId: any, name: any, hash: any, createdAt: any, expiresAt: any) =>
  insert('INSERT INTO agent_tokens (creator_id, name, token_hash, created_at, expires_at) VALUES (?,?,?,?,?)', creatorId, name, hash, createdAt, expiresAt);

export const findToken = (id: any) =>
  one('SELECT * FROM agent_tokens WHERE id = ?', id);

export const findTokenOf = (id: any, creatorId: any) =>
  one('SELECT * FROM agent_tokens WHERE id = ? AND creator_id = ?', id, creatorId);

export const revoke = (at: any, id: any) =>
  run('UPDATE agent_tokens SET revoked_at = ? WHERE id = ?', at, id);

export const recentActions = (creatorId: any, limit: any) =>
  all(`SELECT a.*, t.name token_name, r.title review_title FROM agent_actions a JOIN agent_tokens t ON t.id = a.token_id
       LEFT JOIN reviews r ON r.id = a.review_id WHERE a.creator_id = ? ORDER BY a.id DESC LIMIT ?`, creatorId, limit);
