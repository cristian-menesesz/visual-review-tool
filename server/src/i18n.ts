/**
 * Server-side language for messages and errors. Texts are written in English and wrapped in tr(lang, '…', vars);
 * dictionaries in ./locales/<lang>.ts map the English text to the translation. Missing → English.
 */
import es from './locales/es.js';
import pt from './locales/pt.js';
import fr from './locales/fr.js';
import de from './locales/de.js';
import it from './locales/it.js';
import { one } from './db.js';

export const LANGS = ['en', 'es', 'pt', 'fr', 'de', 'it'] as const;
export type Lang = (typeof LANGS)[number];
const dicts: Record<string, Record<string, string>> = { es, pt, fr, de, it };

export const isLang = (l: unknown): l is Lang => typeof l === 'string' && (LANGS as readonly string[]).includes(l);
export const langOr = (l: unknown, fallback: Lang = 'en'): Lang => {
  const s = typeof l === 'string' ? l.toLowerCase().slice(0, 2) : '';
  return isLang(s) ? s : fallback;
};

export type Vars = Record<string, string | number | null | undefined>;
export function tr(lang: string | null | undefined, s: string, vars?: Vars): string {
  const text = (lang && dicts[lang]?.[s]) || s;
  return vars ? text.replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : String(vars[k]))) : text;
}

/** Plural-aware: picks the one/many form by the language's rules. {n} is the count. */
export function trn(lang: string | null | undefined, n: number, oneForm: string, many: string, vars?: Vars) {
  const form = new Intl.PluralRules(lang ?? 'en').select(n) === 'one' ? oneForm : many;
  return tr(lang, form, { n, ...vars });
}

/** The creator's language (set in Settings), else English. */
export function creatorLang(creatorId: number): Lang {
  return langOr(one('SELECT lang FROM creator_channels WHERE creator_id = ?', creatorId)?.lang);
}
/** Messages use the creator's language, unless the creator set another one for this reviewer. */
export function reviewerLang(reviewerId: number): Lang {
  const r = one('SELECT r.lang, v.creator_id FROM reviewers r JOIN reviews v ON v.id = r.review_id WHERE r.id = ?', reviewerId);
  return r?.lang && isLang(r.lang) ? r.lang : r ? creatorLang(r.creator_id) : 'en';
}

/** A date in the recipient's language and time zone, e.g. "Fri 18 Dec, 18:00". */
export function fmtDateFor(at: number, lang: string | null | undefined, tz?: string | null) {
  const zone = tz || 'UTC';
  try {
    const s = new Date(at).toLocaleString(lang ?? 'en', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: zone });
    return zone === 'UTC' ? `${s} UTC` : s;
  } catch {
    return new Date(at).toISOString();
  }
}

/** Marks an English text as a translation key (for lists and maps); returns it unchanged. */
export const T = (s: string) => s;

/** Joins names with the language's "and"/"or": "A, B or C". */
export function joinList(lang: string | null | undefined, parts: string[], word: 'and' | 'or' = 'and') {
  if (parts.length <= 1) return parts.join('');
  const w = word === 'and' ? tr(lang, T('and')) : tr(lang, T('or'));
  return `${parts.slice(0, -1).join(', ')} ${w} ${parts[parts.length - 1]}`;
}

const templateRe = new Map<string, { re: RegExp; keys: string[] }>();
/**
 * Translates a finished English message: an exact entry, else the first template it matches
 * ("{name} replied on comment #{n}"), filled with the parts taken from the message. Unknown → as is.
 */
export function trMatch(lang: string | null | undefined, msg: string, templates: readonly string[]): string {
  if (!lang || lang === 'en' || !msg) return msg;
  if (dicts[lang]?.[msg]) return dicts[lang][msg];
  for (const t of templates) {
    let m = templateRe.get(t);
    if (!m) {
      const keys: string[] = [];
      const src = t.split(/(\{\w+\})/).map((p) => {
        const k = /^\{(\w+)\}$/.exec(p);
        if (k) { keys.push(k[1]); return '([\\s\\S]+?)'; }
        return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      }).join('');
      m = { re: new RegExp(`^${src}$`), keys };
      templateRe.set(t, m);
    }
    const hit = m.re.exec(msg);
    if (hit) return tr(lang, t, Object.fromEntries(m.keys.map((k, i) => [k, hit[i + 1]])));
  }
  return msg;
}

/** A creator's remembered time zone. */
export const creatorTz = (creatorId: number): string | null => one('SELECT tz FROM creators WHERE id = ?', creatorId)?.tz ?? null;
/** A reviewer's time zone, else their creator's. */
export function reviewerTz(reviewerId: number): string | null {
  const r = one('SELECT r.tz, c.tz ctz FROM reviewers r JOIN reviews v ON v.id = r.review_id JOIN creators c ON c.id = v.creator_id WHERE r.id = ?', reviewerId);
  return r?.tz || r?.ctz || null;
}
/** Language and time zone for whoever receives a message. */
export function recipientLocale(to: { kind: 'creator' | 'reviewer'; id: number }): { lang: Lang; tz: string | null } {
  return to.kind === 'creator'
    ? { lang: creatorLang(to.id), tz: creatorTz(to.id) }
    : { lang: reviewerLang(to.id), tz: reviewerTz(to.id) };
}
