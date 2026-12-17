import type { FastifyInstance, FastifyRequest } from 'fastify';
import { HttpError } from '../errors.js';
import { Lang, langOr, T, tr, trMatch, Vars } from '../i18n.js';

/** The viewer's interface language: the x-lang header, else the browser's language. */
export function reqLang(req: FastifyRequest): Lang {
  const h = req.headers['x-lang'];
  return langOr(typeof h === 'string' && h ? h : String(req.headers['accept-language'] ?? '').split(',')[0]);
}

/** Codes the web client matches on: never translated. */
const MACHINE_CODES = new Set(['link_replaced', 'link_unknown', 'removed', 'deleted', 'not_sent', 'needs_comment']);
/** Errors that arrive as finished English text (uploads, channel checks): translated by matching. */
const ERROR_TEMPLATES = [
  T('This file is empty: export it again'),
  T('Phone photo format (HEIC): export as JPEG or PNG'),
  T('GIF: export as PNG (animated images are not accepted)'),
  T("This file type isn't accepted: export as PNG, JPEG, WebP or PDF"),
  T("This image couldn't be read: export it again as PNG or JPEG"),
  T('Animated images are not accepted: export a single frame as PNG'),
  T("This PDF couldn't be opened: export it again, or check it isn't password-protected"),
  T('{format}: export as JPEG or PNG'),
  T("This file isn't a real {format} (it may be renamed): export it again as PNG, JPEG, WebP or PDF"),
  T("{format} isn't accepted: export as PNG, JPEG, WebP or PDF"),
  T('{size}: the limit for PDFs is 100 MB'),
  T('{n} pages: the limit is {max} pages'),
  T('{size}: the limit for images is 50 MB'),
  T('{w} × {h} px: the longest side can be up to 12,000 px'),
  T('{n} megapixels: the limit is 100'),
  T('{channel} is not connected'),
  T('Email failed: {error}'),
  T('WhatsApp failed: {error}'),
  T('{channel} webhook returned {status}: {details}'),
  T('{channel} webhook returned {status}'),
  T('{channel} webhook unreachable: {error}'),
];
export const trError = (lang: Lang, message: string, vars?: Vars) =>
  MACHINE_CODES.has(message) ? message : vars ? tr(lang, message, vars) : trMatch(lang, message, ERROR_TEMPLATES);

/** Convierte cualquier error en una respuesta JSON traducida; los fallos inesperados no filtran detalles. */
export function registerErrors(app: FastifyInstance) {
  app.setErrorHandler((err: any, req, reply) => {
    const lang = reqLang(req);
    if (err instanceof HttpError) return reply.code(err.status).send({ error: trError(lang, err.message, err.vars), ...err.extra });
    if (err.statusCode && err.statusCode < 500)
      return reply.code(err.statusCode).send({ error: String(err.code ?? '').startsWith('FST_') ? tr(lang, "The request couldn't be read. Reload the page and try again") : err.message });
    console.error(err);
    reply.code(500).send({ error: tr(lang, 'Something went wrong on our side. Your work is saved; try again in a moment.') });
  });
}
