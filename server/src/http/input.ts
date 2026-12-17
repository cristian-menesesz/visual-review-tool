import { fail } from '../errors.js';

export { HOUR } from '../config.js';
export const LANGS = ['en', 'es', 'pt', 'fr', 'de', 'it'];
export const MAX_TEXT = 10_000;
/** Coerces untrusted input to a string ("" for anything else) so bad bodies give 400s, not 500s. */
export const str = (v: unknown) => (typeof v === 'string' ? v : '');
export const device = (ua = '') => (/iPad|Tablet/i.test(ua) ? 'tablet' : /Mobi|Android|iPhone/i.test(ua) ? 'phone' : 'desktop');
export const num = (v: any) => {
  const n = Number(v);
  if (!Number.isInteger(n)) fail(400, 'Invalid id');
  return n;
};
