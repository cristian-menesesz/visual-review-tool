import { getLang, t, tn } from './i18n';

/** Whole calendar days from `now` to `at` in the viewer's zone (1 = the next calendar day). */
function calendarDays(at: number, now: number) {
  const a = new Date(at), b = new Date(now);
  const da = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const db = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((da - db) / 86400e3);
}

/** "in 3 hours", "tomorrow", "in 2 days": hours below a day, then calendar days in the viewer's zone. */
export function relative(at: number, now = Date.now()) {
  const rtf = new Intl.RelativeTimeFormat(getLang(), { numeric: 'auto' });
  const diff = at - now;
  const abs = Math.abs(diff);
  const m = 60e3, h = 60 * m, d = 24 * h;
  if (abs < m) return diff >= 0 ? t('in under a minute') : t('just now');
  if (abs < h) return rtf.format(Math.round(diff / m), 'minute');
  if (abs < d) return rtf.format(Math.round(diff / h), 'hour');
  return rtf.format(calendarDays(at, now), 'day');
}

let creatorTz: string | null = null;
const viewerTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return null; } };

/**
 * The creator's time zone, from the review payload (`data.creatorTz`). Dates then show the viewer's
 * short zone name ("GMT-5") only when it differs from the creator's (blueprint "Time").
 */
export function setCreatorTz(tz: string | null | undefined) { creatorTz = tz || null; }

/** True when the viewer is in another time zone than the creator (at that moment: offsets can differ by date). */
export function zoneDiffers(at = Date.now()) {
  const mine = viewerTz();
  if (!creatorTz || !mine || creatorTz === mine) return false;
  try {
    const off = (tz: string) => new Date(at).toLocaleString('en-US', { timeZone: tz, hour12: false });
    return off(creatorTz) !== off(mine);
  } catch { return false; }
}

/** " GMT-5": the viewer's short zone name, or '' when it matches the creator's. */
export function zoneSuffix(at: number) {
  if (!zoneDiffers(at)) return '';
  try {
    const z = new Intl.DateTimeFormat(getLang(), { timeZoneName: 'short' }).formatToParts(new Date(at)).find((p) => p.type === 'timeZoneName')?.value;
    return z ? ` ${z}` : '';
  } catch { return ''; }
}

/**
 * "Today" / "Tomorrow" / "Yesterday" for those days, else null. `standalone` capitalises the word for use on
 * its own (a label, the start of a line); inside a sentence ("Due {when}") it is lowercase.
 */
function nearDay(at: number, standalone: boolean) {
  const n = calendarDays(at, Date.now());
  if (n === 0) return standalone ? t('Today') : t('today');
  if (n === 1) return standalone ? t('Tomorrow') : t('tomorrow');
  if (n === -1) return standalone ? t('Yesterday') : t('yesterday');
  return null;
}

/**
 * "Fri 18 Dec 18:00 · in 2 days", in the viewer's local time and the interface language's clock (plus the zone
 * when it differs from the creator's). Near days read "today 17:32"; pass `{ standalone: true }` where the
 * text stands alone rather than inside a sentence.
 */
export function when(at: number, opts: { standalone?: boolean } = {}) {
  const d = new Date(at);
  const lang = getLang();
  const day = nearDay(at, !!opts.standalone) ?? d.toLocaleDateString(lang, { weekday: 'short', day: 'numeric', month: 'short' });
  const time = d.toLocaleTimeString(lang, { hour: 'numeric', minute: '2-digit' });
  return `${day} ${time}${zoneSuffix(at)} · ${relative(at)}`;
}

/** "Today 17:32", "Yesterday 09:10", "Mon 14:05": a short time stamp (lowercase near days with `{ standalone: false }`). */
export const shortTime = (at: number, opts: { standalone?: boolean } = {}) => {
  const near = nearDay(at, opts.standalone !== false);
  return (near ? `${near} ${clockTime(at)}` : new Date(at).toLocaleString(getLang(), { weekday: 'short', hour: 'numeric', minute: '2-digit' })) + zoneSuffix(at);
};

/** A clock time in the interface language ("18:00", "6:00 PM"). */
export const clockTime = (at: number) => new Date(at).toLocaleTimeString(getLang(), { hour: 'numeric', minute: '2-digit' });

/** "Ana, Luis and Marta" in the interface language. */
export const nameList = (names: string[]) => {
  try { return new Intl.ListFormat(getLang(), { type: 'conjunction' }).format(names); } catch { return names.join(', '); }
};

export function toLocalInput(at: number) {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export const fromLocalInput = (s: string) => new Date(s).getTime();

/** Reviewer colors (provisional palette: an open decision). */
export const PALETTE = ['#e5484d', '#0d74ce', '#2f9e44', '#c2410c', '#8e4ec6', '#0f8b8d', '#d6409f', '#a18072'];
export const colorFor = (position: number) => PALETTE[(position - 1) % PALETTE.length];

/**
 * "3 comments", translated. The dictionaries hold the forms "{n} comment" / "{n} comments";
 * the language's plural rules pick one.
 */
export const plural = (n: number, one: string, many = one + 's') => tn(n, `{n} ${one}`, `{n} ${many}`);

/** Item decision labels in the current language (read at use, so they follow a language switch). */
export const DECISION_LABEL: Record<string, string> = Object.defineProperties({} as Record<string, string>, {
  approve: { enumerable: true, get: () => t('Approved') },
  small_fixes: { enumerable: true, get: () => t('Approved: small fixes pending') },
  changes: { enumerable: true, get: () => t('Changes requested') },
  none: { enumerable: true, get: () => t('No decision: moves to next round') },
});

/** The label for an item decision; "No decision" when there is none. */
export const decisionLabel = (d: string | null | undefined) => (d && DECISION_LABEL[d]) || t('No decision');

/** One status label per comment (blueprint "Labels users see"). */
export function commentLabel(c: any, view: 'creator' | 'reviewer', ctx: { approverName?: string; creatorName?: string; meId?: number; itemDecision?: string | null }) {
  if (c.question) {
    const forMe = view === 'creator' ? c.question.targetKind === 'creator' : c.question.targetReviewerId === ctx.meId && c.question.targetKind === 'reviewer';
    return { text: forMe ? t('Question for you') : t('Waiting for {name}', { name: c.question.targetName === 'creator' ? ctx.creatorName : c.question.targetName }), tone: 'question' };
  }
  if (c.state === 'draft') return { text: t('Draft'), tone: 'muted' };
  if (c.state === 'saved') return { text: t('Not sent yet'), tone: 'unsent' };
  if (view === 'reviewer' && c.status === 'open' && ctx.itemDecision === 'approve') return { text: t('Closed: item approved'), tone: 'closed' };
  if (view === 'reviewer' && c.status === 'open' && ctx.itemDecision === 'small_fixes') return { text: t('To fix before the final file'), tone: 'todo' };
  const carried = c.events?.some((e: any) => e.event === 'carried over');
  const skippedBy = { name: c.skippedBy ?? ctx.approverName };
  const map: Record<string, [string, string, string]> = {
    open: [carried ? t('Still open') : t('Sent'), carried ? t('Still open') : t('To do'), carried ? 'todo' : 'sent'],
    done: [t("{name} says it's fixed. Check it", { name: ctx.creatorName }), t('Done ✓'), 'done'],
    fixed: [t('Fixed ✓'), t('Confirmed fixed'), 'fixed'],
    not_yet: [t('Not yet'), t('Reopened: not what they meant'), 'todo'],
    preferred_earlier: [t('I preferred the earlier version'), t('Prefers the earlier version'), 'todo'],
    skipped: [t('Skipped by {name}', skippedBy), t('Skipped by {name}', skippedBy), 'closed'],
    closed_approved: [t('Closed: item approved'), t('Closed: item approved'), 'closed'],
    fix_list: [t('To fix before the final file'), t('Fix before the final file'), 'todo'],
  };
  const m = map[c.status] ?? [c.status, c.status, 'muted'];
  return { text: view === 'creator' ? m[1] : m[0], tone: m[2] };
}

/**
 * A comment's history note in the interface language. The server stores these once, in English, for all
 * viewers ("sent when Ana closed the round"), so known patterns are translated here, keeping the names.
 */
export function historyNoteText(note: string | null | undefined): string | null {
  if (!note) return null;
  if (note === 'sent automatically at the deadline') return t('sent automatically at the deadline');
  if (note === 'edited') return t('edited');
  let m = /^sent when (.+) closed the round$/.exec(note);
  if (m) return m[1] === 'the Approver' ? t('sent when the Approver closed the round') : t('sent when {name} closed the round', { name: m[1] });
  m = /^kept when (.+) was removed$/.exec(note);
  if (m) return t('kept when {name} was removed', { name: m[1] });
  return note;
}

/** A comment's text for display: the stored "Reopened: {reason}" of a reopened item reads in the interface language. */
export function commentText(text: string | null | undefined): string {
  if (!text) return '';
  if (text.startsWith('Reopened: ')) return t('Reopened: {reason}', { reason: text.slice('Reopened: '.length) });
  return text;
}

/**
 * An item's fix list once the Approver chose "Approve with small fixes": its open comments (done ones count,
 * ticked). Shown from the moment of the decision, not only after the round closes.
 */
export function fixListOf(item: any): any[] {
  if (item?.currentDecision !== 'small_fixes') return [];
  return (item.comments ?? []).filter((c: any) => c.state === 'sent' && ['open', 'not_yet', 'preferred_earlier', 'done', 'fix_list'].includes(c.status));
}
