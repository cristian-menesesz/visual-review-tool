import { useSyncExternalStore } from 'react';

/**
 * Interface languages. Strings are written in English in the code and wrapped in t('…'); each language
 * has dictionaries under ./locales/<lang>/<area>.ts mapping the English text to the translation.
 * Placeholders use {name}. A missing translation falls back to English.
 */
export const LANGS = ['en', 'es', 'pt', 'fr', 'de', 'it'] as const;
export type Lang = (typeof LANGS)[number];
/** Languages by their own names, as the switcher shows them. */
export const LANG_NAMES: Record<Lang, string> = { en: 'English', es: 'Español', pt: 'Português', fr: 'Français', de: 'Deutsch', it: 'Italiano' };

type Dict = Record<string, string>;
const dicts: Partial<Record<Lang, Dict>> = {};
const modules = import.meta.glob<{ default: Dict }>('./locales/*/*.ts', { eager: true });
for (const [p, mod] of Object.entries(modules)) {
  const lang = p.split('/')[2] as Lang;
  dicts[lang] = Object.assign(dicts[lang] ?? {}, mod.default);
}

export const isLang = (l: unknown): l is Lang => typeof l === 'string' && (LANGS as readonly string[]).includes(l);

export function browserLang(): Lang {
  for (const l of navigator.languages ?? [navigator.language]) {
    const short = l.toLowerCase().slice(0, 2);
    if (isLang(short)) return short;
  }
  return 'en';
}

let current: Lang = browserLang();
const listeners = new Set<() => void>();
document.documentElement.lang = current;

export const getLang = () => current;
export function setLang(l: Lang) {
  if (l === current) return;
  current = l;
  document.documentElement.lang = l;
  listeners.forEach((f) => f());
}
/** Re-renders the caller when the language changes. */
export function useLang() {
  return useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, getLang);
}

const fill = (s: string, vars?: Record<string, string | number | null | undefined>) =>
  vars ? s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : String(vars[k]))) : s;

/** Translate an English interface string. */
export function t(s: string, vars?: Record<string, string | number | null | undefined>): string {
  return fill(dicts[current]?.[s] ?? s, vars);
}

/** Translate with a count: picks the one/many form by the language's plural rules. {n} is the count. */
export function tn(n: number, one: string, many: string, vars?: Record<string, string | number | null | undefined>): string {
  const form = new Intl.PluralRules(current).select(n) === 'one' ? one : many;
  return t(form, { n, ...vars });
}

/** The viewer's time zone, sent to the server so messages show local times. */
export const timeZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return 'UTC'; } };
