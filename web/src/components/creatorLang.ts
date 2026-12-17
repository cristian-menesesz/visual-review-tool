import { useEffect } from 'react';
import { api } from '../api';
import { browserLang, getLang, isLang, setLang, t, timeZone } from '../i18n';

/** The creator's interface language: the one chosen in Settings, else the browser's. */
export function applyCreatorLang(lang: unknown) {
  setLang(isLang(lang) ? lang : browserLang());
}

/** For creator pages that don't load /api/me themselves. */
export function useCreatorLang() {
  useEffect(() => { api.get('/api/me').then((m) => applyCreatorLang(m?.lang)).catch(() => {}); }, []);
}

const city = (tz: string) => tz.split('/').pop()!.replace(/_/g, ' ');
const fmt = (at: number, tz: string) =>
  new Date(at).toLocaleString(getLang(), { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: tz });

/** "= Fri 17:00 for Marta (Lima)" for each reviewer whose clock shows a different time than the creator's picker. */
export function tzEquivalents(at: number, reviewers: { name: string; tz?: string | null; removed?: boolean }[]): string[] {
  if (!Number.isFinite(at)) return [];
  const mine = timeZone();
  let here: string;
  try { here = fmt(at, mine); } catch { return []; }
  const out: string[] = [];
  for (const r of reviewers) {
    if (r.removed || !r.tz || r.tz === mine) continue;
    let there: string;
    try { there = fmt(at, r.tz); } catch { continue; }
    if (there !== here) out.push(t('= {time} for {name} ({place})', { time: there, name: r.name, place: city(r.tz) }));
  }
  return out;
}
