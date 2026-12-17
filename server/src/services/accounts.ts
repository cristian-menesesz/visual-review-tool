import * as accounts from '../repos/accounts.js';
import * as reviews from '../repos/reviews.js';
import { now, token, tx } from '../db.js';
import { HOUR } from '../config.js';

/**
 * Casos de uso de la cuenta de la creadora: ingreso por enlace al correo, sesión y borrado con período de recuperación.
 * No conocen HTTP ni SQL: reciben datos simples y usan los repositorios.
 */

export const SESSION_MS = 30 * 24 * HOUR;

/** Crea un código de ingreso (válido 1 hora). Si se da un nombre y la cuenta no existe, la crea. */
export function requestLogin(email: string, name: string): string {
  const addr = email.toLowerCase();
  const t = token();
  accounts.insertLoginToken(t, addr, now() + HOUR);
  if (name && !accounts.findCreatorByEmail(addr)) accounts.insertCreator(addr, name);
  return t;
}

/**
 * Canjea un código de ingreso (de un solo uso). Devuelve la sesión nueva, o null si no sirve.
 * Entrar durante el período de recuperación cancela el borrado de la cuenta.
 */
export function signInWithToken(loginToken: string): string | null {
  const row = accounts.findUsableLoginToken(loginToken);
  if (!row) return null;
  accounts.markLoginTokenUsed(loginToken);
  let creator = accounts.findCreatorByEmail(row.email);
  if (!creator) creator = accounts.findCreatorById(accounts.insertCreator(row.email, row.email.split('@')[0]))!;
  if (creator.deleted_at) {
    reviews.restoreDeletedWithAccount(creator.id, creator.deleted_at);
    accounts.clearCreatorDeleted(creator.id);
  }
  const sid = token();
  accounts.insertSession(sid, creator.id, now() + SESSION_MS);
  return sid;
}

export const signOut = (sid: string) => accounts.deleteSession(sid);

/** Marca la cuenta y todas sus revisiones como borradas; se pueden recuperar entrando de nuevo. */
export function deleteAccount(creatorId: number): number {
  const t = now();
  tx(() => {
    reviews.markAllDeleted(creatorId, t);
    accounts.markCreatorDeleted(creatorId, t);
    accounts.deleteSessionsOf(creatorId);
  });
  return t;
}
