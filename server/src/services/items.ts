import { fail } from '../errors.js';
import { LIMITS } from '../files.js';
import { Lang, T, tr } from '../i18n.js';
import * as comments from '../repos/comments.js';
import * as items from '../repos/items.js';
import * as reviews from '../repos/reviews.js';
import * as versions from '../repos/versions.js';
import {
  activeReviewers, approverOf, creatorOf, currentRound, insertVersion, itemApprovedBefore, latestDecision, maybeComplete, notify,
} from '../service.js';

/**
 * Casos de uso de los ítems: agregar archivos, cambiar su nombre, quitarlos, reemplazar el archivo
 * y subir el archivo final. Un archivo ya recibido llega como `Upload` (guardado o con su error).
 */

export type Upload = { name: string; stored?: any; error?: string };

/** Agrega los archivos recibidos como ítems. Cada uno devuelve su resultado o el motivo por el que no se agregó. */
export function addItems(review: any, uploads: Upload[], lang: Lang) {
  let used = items.countLive(review.id);
  const round = currentRound(review.id);
  // En una ronda abierta los ítems nuevos entran ya; entre rondas salen con la versión siguiente.
  const roundNumber = round?.state === 'open' ? round.number : null;
  const results = uploads.map((u) => {
    if (!u.stored) return { name: u.name, error: u.error };
    if (used >= LIMITS.itemsPerReview) return { name: u.name, error: tr(lang, 'A review can have up to {n} items', { n: LIMITS.itemsPerReview }) };
    used++;
    const itemId = items.insertItem(review.id, u.name.replace(/\.[^.]+$/, ''), items.nextPosition(review.id));
    insertVersion(itemId, u.stored, roundNumber);
    return { name: u.name, itemId };
  });
  reviews.touch(review.id);
  return results;
}

export function renameItem(item: any, title: string) {
  if (title) items.setTitle(item.id, title);
}

/** Con una revisión ya enviada, un ítem con comentarios solo cambia por una versión nueva. */
export function removeItem(item: any, review: any) {
  if (review.state !== 'draft' && comments.countOnItem(item.id) > 0)
    fail(409, comments.countNonDraftOnItem(item.id)
      ? T('This item has comments, so it changes only through a new version')
      : T('Someone is commenting on this item'));
  items.markRemoved(item.id);
}

/** Cambia el archivo de un ítem: en el mismo lugar mientras nadie comentó, o como versión siguiente entre rondas. */
export function replaceFile(item: any, review: any, u: Upload) {
  if (!u) fail(400, 'Choose a file');
  if (!u.stored) fail(400, u.error!);
  const round = currentRound(review.id);
  if (review.state === 'draft' || (round?.state === 'open' && comments.countOnItem(item.id) === 0)) {
    // Mismo número de versión, archivo nuevo.
    const v = versions.latest(item.id)!;
    // Quienes ya abrieron el archivo reemplazado reciben un aviso.
    const openedBy = new Set(versions.openedBy(item.id, v.id));
    versions.remove(v.id);
    const id = insertVersion(item.id, u.stored, v.round_number);
    versions.setNumber(id, v.number);
    if (review.state !== 'draft')
      for (const r of activeReviewers(review.id))
        if (openedBy.has(r.id))
          notify({ reviewId: review.id, to: { kind: 'reviewer', id: r.id }, kind: 'replaced', text: (lang) => tr(lang, '{creator} replaced the file "{title}"', { creator: creatorOf(review.id).name, title: item.title }) });
    return { ok: true, replaced: true };
  }
  if (round?.state === 'open')
    fail(409, comments.countNonDraftOnItem(item.id)
      ? T('Someone has commented on this item, so it changes only through a new version')
      : T('Someone is commenting on this item'));
  if (itemApprovedBefore(item.id, (round?.number ?? 0) + 1)) fail(409, 'This item is approved. Use "Upload final file" for small fixes');
  // Versión siguiente, a la espera de enviarse.
  versions.removePending(item.id);
  insertVersion(item.id, u.stored, null);
  return { ok: true, pending: true };
}

export const discardPendingVersion = (item: any) => versions.removePendingBeyondFirst(item.id);

/** Archivo final para un ítem aprobado con arreglos menores, una vez cerrada la ronda. Primero se comprueban las reglas y solo después se lee el archivo. */
export async function uploadFinal(item: any, review: any, readUpload: () => Promise<Upload | undefined>) {
  if (review.state === 'archived') fail(409, 'This review is archived');
  const d = latestDecision(item.id);
  if (d?.decision !== 'small_fixes' || currentRound(review.id)?.state !== 'closed' && d.round_number === currentRound(review.id)?.number)
    fail(409, 'A final file is for items approved with small fixes, after the round closes');
  const u = await readUpload();
  if (!u?.stored) fail(400, u?.error ?? T('Choose a file'));
  const vid = insertVersion(item.id, u!.stored, currentRound(review.id)!.number);
  items.insertFinalFile(item.id, vid);
  const approver = approverOf(review.id);
  if (approver) notify({ reviewId: review.id, to: { kind: 'reviewer', id: approver.id }, kind: 'final_file', text: (lang) => tr(lang, 'Final file ready for "{title}". Compare it with the earlier version.', { title: item.title }) });
  maybeComplete(review.id);
}
