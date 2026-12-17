import { insert, now, one, run } from '../db.js';

/**
 * Repositorio de cuentas: creadoras, sesiones y códigos de ingreso.
 * Es el único lugar que escribe SQL sobre estas tres tablas.
 */

type Row = Record<string, any>;

export const findCreatorById = (id: number) => one<Row>('SELECT * FROM creators WHERE id = ?', id);
export const findCreatorByEmail = (email: string) => one<Row>('SELECT * FROM creators WHERE email = ?', email);
export const insertCreator = (email: string, name: string) =>
  insert('INSERT INTO creators (email, name, created_at) VALUES (?,?,?)', email, name, now());
export const renameCreator = (id: number, name: string) => run('UPDATE creators SET name = ? WHERE id = ?', name, id);
export const markCreatorDeleted = (id: number, at: number) => run('UPDATE creators SET deleted_at = ? WHERE id = ?', at, id);
export const clearCreatorDeleted = (id: number) => run('UPDATE creators SET deleted_at = NULL WHERE id = ?', id);

export const insertLoginToken = (token: string, email: string, expiresAt: number) =>
  run('INSERT INTO login_tokens (token, email, expires_at) VALUES (?,?,?)', token, email, expiresAt);
export const findUsableLoginToken = (token: string) =>
  one<Row>('SELECT * FROM login_tokens WHERE token = ? AND used = 0 AND expires_at > ?', token, now());
export const markLoginTokenUsed = (token: string) => run('UPDATE login_tokens SET used = 1 WHERE token = ?', token);

export const insertSession = (token: string, creatorId: number, expiresAt: number) =>
  run('INSERT INTO sessions (token, creator_id, expires_at) VALUES (?,?,?)', token, creatorId, expiresAt);
export const findLiveSession = (token: string) =>
  one<Row>('SELECT * FROM sessions WHERE token = ? AND expires_at > ?', token, now());
export const deleteSession = (token: string) => run('DELETE FROM sessions WHERE token = ?', token);
export const deleteSessionsOf = (creatorId: number) => run('DELETE FROM sessions WHERE creator_id = ?', creatorId);

/** Guarda la zona horaria del navegador de una creadora o de un revisor. */
export const setTimeZone = (table: 'creators' | 'reviewers', id: number, tz: string) =>
  run(`UPDATE ${table} SET tz = ? WHERE id = ?`, tz, id);

export const creatorOfReview = (reviewId: any) =>
  one('SELECT c.* FROM creators c JOIN reviews r ON r.creator_id = c.id WHERE r.id = ?', reviewId);
