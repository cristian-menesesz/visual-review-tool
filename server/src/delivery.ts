/**
 * Message delivery: outbox queue, channel adapters (email / WhatsApp / Slack / Discord),
 * main + backup channel per person, retries, monthly email cap, unsubscribe links and delivery status.
 *
 * Wiring: notify() calls enqueue(); index.ts calls startDelivery() once at boot.
 * No paid APIs: email goes through any SMTP server configured by env (or .eml files in dev),
 * WhatsApp through the self-hosted Baileys library (opt-in), Slack/Discord through the creator's own webhooks.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import nodemailer, { type Transporter } from 'nodemailer';
import { DATA_DIR, all, db, insert, now, one, run } from './db.js';
import { creatorLang, joinList, Lang, langOr, reviewerLang, T, tr } from './i18n.js';

// Each queued message remembers the language it was written in (for the template words around it).
if (!(db.prepare('PRAGMA table_info(outbox)').all() as { name: string }[]).some((c) => c.name === 'lang'))
  db.exec('ALTER TABLE outbox ADD COLUMN lang TEXT');

/* ---------- Types ---------- */

export type Channel = 'email' | 'whatsapp' | 'slack' | 'discord';
export const CHANNELS: Channel[] = ['email', 'whatsapp', 'slack', 'discord'];
export const CHANNEL_LABEL: Record<Channel, string> = { email: 'email', whatsapp: 'WhatsApp', slack: 'Slack', discord: 'Discord' };
/** A channel's name in a language ("email" is translated; product names are not). */
const channelName = (c: string | null | undefined, lang: string | null | undefined) =>
  c === 'email' || !c ? tr(lang, T('email')) : CHANNEL_LABEL[c as Channel] ?? c;

export type OutMessage = {
  to: string;             // email address, phone digits, or webhook URL
  subject: string;
  text: string;           // full plain text, link and unsubscribe footer included
  link?: string;
  unsubscribeUrl?: string;
  bodyText: string;       // message text without link/footer (for HTML rendering)
  lang?: Lang;            // language of the words around the message (button, footer)
};
export type SendResult = { ok: true; info?: string } | { ok: false; error: string; transient?: boolean };
export interface ChannelAdapter { send(msg: OutMessage): Promise<SendResult> }

export type Recipient = { kind: 'creator' | 'reviewer'; id: number };

/* ---------- Config ---------- */

const MAX_ATTEMPTS = 5;
const BACKOFF_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000];
const publicUrl = () => (process.env.PUBLIC_URL ?? 'http://localhost:5173').replace(/\/+$/, '');
export const emailMonthlyCap = () => {
  const n = Number(process.env.EMAIL_MONTHLY_CAP);
  return Number.isFinite(n) && n >= 0 && process.env.EMAIL_MONTHLY_CAP !== '' && process.env.EMAIL_MONTHLY_CAP !== undefined ? n : 3000;
};
const MAIL_DIR = path.join(DATA_DIR, 'mail');
const WA_DIR = path.join(DATA_DIR, 'whatsapp');

/* ---------- Secret + unsubscribe tokens ---------- */

let secretCache: string | null = null;
function secret(): string {
  if (secretCache) return secretCache;
  if (process.env.APP_SECRET) return (secretCache = process.env.APP_SECRET);
  const file = path.join(DATA_DIR, 'secret');
  if (existsSync(file)) {
    const s = readFileSync(file, 'utf8').trim();
    if (s) return (secretCache = s);
  }
  const s = randomBytes(32).toString('base64url');
  writeFileSync(file, s, { mode: 0o600 });
  return (secretCache = s);
}
const sign = (data: string) => createHmac('sha256', secret()).update(data).digest('base64url').slice(0, 27);

/** Signed, non-expiring token identifying one reviewer row (one reviewer in one review). */
export function unsubscribeToken(reviewerId: number): string {
  return `${reviewerId}.${sign(`unsub:${reviewerId}`)}`;
}
export function verifyUnsubscribe(tokenStr: string): number | null {
  const m = /^(\d+)\.([A-Za-z0-9_-]+)$/.exec(String(tokenStr ?? ''));
  if (!m) return null;
  const id = Number(m[1]);
  const want = Buffer.from(sign(`unsub:${id}`));
  const got = Buffer.from(m[2]);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  return one('SELECT id FROM reviewers WHERE id = ?', id) ? id : null;
}
export const unsubscribeUrl = (reviewerId: number) => `${publicUrl()}/u/${unsubscribeToken(reviewerId)}`;

/** Turn messages off for a reviewer: pending messages to them are dropped; in-app keeps working. */
export function unsubscribe(reviewerId: number) {
  run('UPDATE reviewers SET unsubscribed_at = COALESCE(unsubscribed_at, ?) WHERE id = ?', now(), reviewerId);
  run(`UPDATE outbox SET status = 'skipped', error = 'unsubscribed' WHERE recipient_kind = 'reviewer' AND recipient_id = ? AND status IN ('pending','waiting_cap')`, reviewerId);
}
export function resubscribe(reviewerId: number) {
  run('UPDATE reviewers SET unsubscribed_at = NULL WHERE id = ?', reviewerId);
}

/* ---------- Phone helpers ---------- */

/** Digits only, international form ("+34 600-11 22 33" / "0034600112233" → "34600112233"). */
export function normalizePhone(s: string): string {
  let d = String(s ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  return d;
}
export const isPhone = (contact: string) => !String(contact).includes('@') && normalizePhone(contact).length >= 7;
const isEmail = (s: string | null | undefined) => !!s && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);

/* ---------- Email adapter ---------- */

type Mailer = { transport: Transporter; dev: boolean; from: string };
let mailer: Mailer | null = null;
function getMailer(): Mailer {
  if (mailer) return mailer;
  const from = process.env.MAIL_FROM;
  const url = process.env.SMTP_URL;
  const host = process.env.SMTP_HOST;
  if (from && (url || host)) {
    const port = Number(process.env.SMTP_PORT ?? 587);
    const transport = url
      ? nodemailer.createTransport(url)
      : nodemailer.createTransport({
          host, port, secure: port === 465,
          auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? '' } : undefined,
        });
    return (mailer = { transport, dev: false, from });
  }
  mkdirSync(MAIL_DIR, { recursive: true });
  return (mailer = {
    transport: nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' }),
    dev: true,
    from: from ?? 'Review <no-reply@localhost>',
  });
}
/** For tests / config reloads. */
export function resetMailer() { mailer = null; }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function renderEmailHtml(msg: Pick<OutMessage, 'bodyText' | 'link' | 'unsubscribeUrl' | 'lang'>): string {
  const lang = msg.lang ?? 'en';
  const paras = msg.bodyText.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  const button = msg.link
    ? `<p style="margin:22px 0"><a href="${esc(msg.link)}" style="display:inline-block;background:#1f2937;color:#ffffff;text-decoration:none;padding:11px 20px;border-radius:6px;font-weight:600">${esc(tr(lang, 'Open'))}</a></p>
<p style="margin:0 0 14px;font-size:12px;color:#6b7280">${esc(tr(lang, 'Or paste this link: {link}', { link: msg.link }))}</p>`
    : '';
  const footer = msg.unsubscribeUrl
    ? `<p style="margin:28px 0 0;font-size:12px;color:#9ca3af"><a href="${esc(msg.unsubscribeUrl)}" style="color:#9ca3af">${esc(tr(lang, 'Stop these messages'))}</a></p>`
    : '';
  return `<!doctype html><html lang="${lang}"><body style="margin:0;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#111827"><div style="max-width:560px">${paras}${button}${footer}</div></body></html>`;
}

const emailAdapter: ChannelAdapter = {
  async send(msg) {
    if (!isEmail(msg.to)) return { ok: false, error: T('No valid email address') };
    const m = getMailer();
    try {
      const info: any = await m.transport.sendMail({
        from: m.from, to: msg.to, subject: msg.subject, text: msg.text, html: renderEmailHtml(msg),
        headers: msg.unsubscribeUrl ? { 'List-Unsubscribe': `<${msg.unsubscribeUrl}>` } : undefined,
      });
      if (m.dev) {
        const safe = msg.to.replace(/[^a-z0-9@._-]/gi, '_');
        const file = path.join(MAIL_DIR, `${Date.now()}-${randomBytes(3).toString('hex')}-${safe}.eml`);
        writeFileSync(file, info.message as Buffer);
        return { ok: true, info: 'saved to data/mail (no SMTP configured)' };
      }
      return { ok: true, info: info.messageId ? `smtp ${info.messageId}` : 'smtp' };
    } catch (e: any) {
      const code = Number(e?.responseCode);
      // SMTP 5xx = permanent (bad address, rejected); 4xx and connection problems = try again later.
      const transient = !(code >= 500 && code < 600);
      return { ok: false, error: `Email failed: ${e?.response ?? e?.message ?? e}`, transient };
    }
  },
};

/* ---------- Webhook adapters (Slack / Discord) ---------- */

async function postJson(url: string, body: unknown, label: string): Promise<SendResult> {
  if (!/^https?:\/\//i.test(url ?? '')) return { ok: false, error: `${label} is not connected` };
  try {
    const res = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { ok: true, info: `${label} ${res.status}` };
    const txt = (await res.text().catch(() => '')).slice(0, 200);
    return { ok: false, error: `${label} webhook returned ${res.status}${txt ? `: ${txt}` : ''}`, transient: res.status === 429 || res.status >= 500 };
  } catch (e: any) {
    return { ok: false, error: `${label} webhook unreachable: ${e?.cause?.code ?? e?.message ?? e}`, transient: true };
  }
}
const slackAdapter: ChannelAdapter = {
  send: (msg) => postJson(msg.to, { text: msg.text }, 'Slack'),
};
const discordAdapter: ChannelAdapter = {
  send: (msg) => postJson(msg.to, { content: msg.text.slice(0, 1990), allowed_mentions: { parse: [] } }, 'Discord'),
};

/* ---------- WhatsApp adapter (Baileys, opt-in) ---------- */

export type WhatsAppState = 'disabled' | 'starting' | 'qr' | 'connected' | 'disconnected' | 'logged_out' | 'error';
const wa: { state: WhatsAppState; sock: any; qr: string | null; error: string | null; starting: boolean } = {
  state: 'disabled', sock: null, qr: null, error: null, starting: false,
};
export const whatsappStatus = () => ({ state: wa.state, qr: wa.qr, error: wa.error });
const whatsappEnabled = () => process.env.WHATSAPP_ENABLED === '1';

/** Connects the dedicated WhatsApp number. Prints a pairing QR to the console the first time. */
export async function startWhatsApp(): Promise<void> {
  if (!whatsappEnabled() || wa.starting || wa.state === 'connected') return;
  wa.starting = true;
  wa.state = 'starting';
  try {
    const modName = '@whiskeysockets/baileys';
    const B: any = await import(modName);
    const makeWASocket = B.makeWASocket ?? B.default;
    mkdirSync(WA_DIR, { recursive: true });
    const { state, saveCreds } = await B.useMultiFileAuthState(WA_DIR);
    let version: number[] | undefined;
    try { version = (await B.fetchLatestBaileysVersion()).version; } catch { /* use bundled default */ }
    let logger: any;
    try { logger = (await import('pino' as string)).default({ level: 'warn' }); } catch { /* baileys default */ }
    const sock = makeWASocket({ auth: state, version, logger, browser: ['Review', 'Server', '1.0'], markOnlineOnConnect: false, syncFullHistory: false });
    wa.sock = sock;
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', async (u: any) => {
      if (u.qr) {
        wa.qr = u.qr;
        wa.state = 'qr';
        console.log('[whatsapp] Scan this QR with the dedicated WhatsApp number (Linked devices → Link a device):');
        try {
          const qrt: any = (await import('qrcode-terminal' as string)).default;
          qrt.generate(u.qr, { small: true });
        } catch { console.log(u.qr); }
      }
      if (u.connection === 'open') {
        wa.state = 'connected'; wa.qr = null; wa.error = null;
        console.log('[whatsapp] connected');
      }
      if (u.connection === 'close') {
        const code = u.lastDisconnect?.error?.output?.statusCode;
        wa.sock = null;
        wa.starting = false;
        if (code === (B.DisconnectReason?.loggedOut ?? 401)) {
          wa.state = 'logged_out';
          wa.error = 'Logged out: delete data/whatsapp and pair again';
          console.warn('[whatsapp] logged out (number unlinked or banned). Messages fall back to email.');
        } else {
          wa.state = 'disconnected';
          wa.error = u.lastDisconnect?.error?.message ?? null;
          setTimeout(() => { startWhatsApp().catch(() => {}); }, 5_000).unref?.();
        }
      }
    });
  } catch (e: any) {
    wa.state = 'error';
    wa.error = `WhatsApp library failed to start: ${e?.message ?? e}`;
    console.error('[whatsapp]', wa.error);
  } finally {
    if ((wa.state as WhatsAppState) !== 'disconnected') wa.starting = false;
  }
}

const whatsappAdapter: ChannelAdapter = {
  async send(msg) {
    if (!whatsappEnabled() || wa.state !== 'connected' || !wa.sock) return { ok: false, error: 'WhatsApp is not connected' };
    const digits = normalizePhone(msg.to);
    if (digits.length < 7) return { ok: false, error: T('Not a valid phone number') };
    try {
      const [found] = (await wa.sock.onWhatsApp(digits)) ?? [];
      if (found && found.exists === false) return { ok: false, error: T('This number is not on WhatsApp') };
      const jid = found?.jid ?? `${digits}@s.whatsapp.net`;
      const r = await wa.sock.sendMessage(jid, { text: msg.text });
      return { ok: true, info: r?.key?.id ? `whatsapp ${r.key.id}` : 'whatsapp' };
    } catch (e: any) {
      return { ok: false, error: `WhatsApp failed: ${e?.message ?? e}`, transient: true };
    }
  },
};

export const adapters: Record<Channel, ChannelAdapter> = {
  email: emailAdapter, whatsapp: whatsappAdapter, slack: slackAdapter, discord: discordAdapter,
};

/* ---------- Creator channel settings ---------- */

export type CreatorChannels = {
  main: Channel; backup: Channel | null;
  slack_webhook: string | null; discord_webhook: string | null; whatsapp: string | null; lang: string | null;
};
const DEFAULT_CHANNELS: CreatorChannels = { main: 'email', backup: null, slack_webhook: null, discord_webhook: null, whatsapp: null, lang: null };

export function getCreatorChannels(creatorId: number): CreatorChannels {
  const r = one('SELECT * FROM creator_channels WHERE creator_id = ?', creatorId);
  if (!r) return { ...DEFAULT_CHANNELS };
  return {
    main: (CHANNELS.includes(r.main) ? r.main : 'email') as Channel,
    backup: CHANNELS.includes(r.backup) ? (r.backup as Channel) : null,
    slack_webhook: r.slack_webhook ?? null, discord_webhook: r.discord_webhook ?? null,
    whatsapp: r.whatsapp ?? null, lang: r.lang ?? null,
  };
}

/** Validates and saves. Throws Error with a user-facing message on bad input. */
export function setCreatorChannels(creatorId: number, patch: Partial<CreatorChannels>): CreatorChannels {
  const next: CreatorChannels = { ...getCreatorChannels(creatorId) };
  for (const k of Object.keys(patch) as (keyof CreatorChannels)[]) {
    if (!(k in DEFAULT_CHANNELS) || patch[k] === undefined) continue;
    (next as any)[k] = patch[k] === '' ? null : patch[k];
  }
  if (!CHANNELS.includes(next.main)) throw new Error(T('Unknown main channel'));
  if (next.backup !== null && !CHANNELS.includes(next.backup)) throw new Error(T('Unknown backup channel'));
  if (next.backup === next.main) next.backup = null;
  for (const k of ['slack_webhook', 'discord_webhook'] as const) {
    if (next[k] !== null && !/^https?:\/\/\S+$/i.test(String(next[k]))) throw new Error(k === 'slack_webhook' ? T('Slack webhook must be a URL') : T('Discord webhook must be a URL'));
  }
  if (next.whatsapp !== null) {
    next.whatsapp = normalizePhone(next.whatsapp);
    if (next.whatsapp.length < 7) throw new Error(T('Enter a valid phone number for WhatsApp'));
  }
  run(
    `INSERT INTO creator_channels (creator_id, main, backup, slack_webhook, discord_webhook, whatsapp, lang, updated_at) VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(creator_id) DO UPDATE SET main=excluded.main, backup=excluded.backup, slack_webhook=excluded.slack_webhook,
       discord_webhook=excluded.discord_webhook, whatsapp=excluded.whatsapp, lang=excluded.lang, updated_at=excluded.updated_at`,
    creatorId, next.main, next.backup, next.slack_webhook, next.discord_webhook, next.whatsapp, next.lang, now(),
  );
  return next;
}

/* ---------- Routing ---------- */

type Route = { channel: Channel; to: string | null };

function creatorRoutes(creatorId: number): Route[] {
  const c = one('SELECT email FROM creators WHERE id = ?', creatorId);
  const s = getCreatorChannels(creatorId);
  const addr = (ch: Channel): string | null =>
    ch === 'email' ? c?.email ?? null : ch === 'slack' ? s.slack_webhook : ch === 'discord' ? s.discord_webhook : s.whatsapp;
  // If the main channel is not email and no backup is set, email is the implicit backup.
  const backup = s.backup ?? (s.main !== 'email' ? 'email' : null);
  const routes: Route[] = [{ channel: s.main, to: addr(s.main) }];
  if (backup) routes.push({ channel: backup, to: addr(backup) });
  return routes;
}

function reviewerRoutes(r: Record<string, any>): Route[] {
  if (isPhone(r.contact)) {
    const routes: Route[] = [{ channel: 'whatsapp', to: normalizePhone(r.contact) }];
    if (isEmail(r.backup_email)) routes.push({ channel: 'email', to: r.backup_email });
    return routes;
  }
  return [{ channel: 'email', to: r.contact }];
}

function routesFor(row: Record<string, any>): Route[] {
  if (row.recipient_kind === 'creator') return creatorRoutes(row.recipient_id);
  if (row.recipient_kind === 'reviewer') {
    const r = one('SELECT * FROM reviewers WHERE id = ?', row.recipient_id);
    return r ? reviewerRoutes(r) : [];
  }
  return [{ channel: (row.channel as Channel) ?? 'email', to: row.to_addr }];
}

/** The channel a reviewer's messages go to first (for the add-reviewer UI). */
export const reviewerMainChannel = (contact: string): Channel => (isPhone(contact) ? 'whatsapp' : 'email');

/* ---------- Enqueue ---------- */

export type EnqueueResult = 'queued' | 'unsubscribed' | 'no_recipient';

/**
 * Queue a message. `body` is the message text (starting with the creator name and project), WITHOUT the link:
 * the link and, for reviewers, the unsubscribe link are appended at send time.
 * `subject` defaults to "{creator}: {review title}"; a custom subject is prefixed with that if it doesn't start with it.
 */
export function enqueue(opts: { reviewId: number | null; to: Recipient; subject?: string; body: string; link?: string | null }): EnqueueResult {
  const lang = opts.to.kind === 'reviewer' ? reviewerLang(opts.to.id) : creatorLang(opts.to.id);
  let prefix = '';
  if (opts.reviewId != null) {
    const rv = one('SELECT r.title, c.name FROM reviews r JOIN creators c ON c.id = r.creator_id WHERE r.id = ?', opts.reviewId);
    if (rv) prefix = `${rv.name}: ${rv.title}`;
  }
  let subject = opts.subject?.trim() || prefix || tr(lang, 'Review');
  if (prefix && !subject.startsWith(prefix)) subject = `${prefix} · ${subject}`;
  let routes: Route[];
  if (opts.to.kind === 'reviewer') {
    const r = one('SELECT * FROM reviewers WHERE id = ?', opts.to.id);
    if (!r) return 'no_recipient';
    if (r.unsubscribed_at) return 'unsubscribed';
    routes = reviewerRoutes(r);
  } else {
    if (!one('SELECT id FROM creators WHERE id = ?', opts.to.id)) return 'no_recipient';
    routes = creatorRoutes(opts.to.id);
  }
  const t = now();
  insert(
    `INSERT INTO outbox (channel, to_addr, subject, body, status, created_at, review_id, recipient_kind, recipient_id, link, main_channel, backup_channel, next_attempt_at, lang)
     VALUES (?,?,?,?, 'pending', ?,?,?,?,?,?,?,?,?)`,
    routes[0]?.channel ?? 'email', routes[0]?.to ?? '', subject, opts.body, t, opts.reviewId, opts.to.kind, opts.to.id,
    opts.link ?? null, routes[0]?.channel ?? null, routes[1]?.channel ?? null, t, lang,
  );
  kick();
  return 'queued';
}

/** Queue a plain email to a raw address (e.g. the sign-in link). Not tied to a review; still counts against the cap. `lang`: the language subject and body are written in. */
export function enqueueEmail(to: string, subject: string, body: string, link?: string, lang?: Lang) {
  const t = now();
  insert(
    `INSERT INTO outbox (channel, to_addr, subject, body, status, created_at, link, main_channel, next_attempt_at, lang) VALUES ('email',?,?,?, 'pending', ?,?, 'email', ?, ?)`,
    to, subject, body, t, link ?? null, t, lang ?? null,
  );
  kick();
}

/* ---------- Email cap ---------- */

const monthStart = (t = now()) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); };
export const emailsSentThisMonth = () =>
  one<{ n: number }>(`SELECT COUNT(*) AS n FROM outbox WHERE used_channel = 'email' AND delivered_at >= ?`, monthStart())!.n;
const capReached = () => emailsSentThisMonth() >= emailMonthlyCap();
const CAP_WARNING = T('Monthly email limit reached');

function warnCap(row: Record<string, any>) {
  let creatorId: number | null = null;
  if (row.recipient_kind === 'creator') creatorId = row.recipient_id;
  else if (row.review_id != null) creatorId = one('SELECT creator_id FROM reviews WHERE id = ?', row.review_id)?.creator_id ?? null;
  const targets = creatorId != null ? [creatorId] : all('SELECT id FROM creators').map((c) => c.id as number);
  for (const id of targets) {
    const lang = creatorLang(id);
    if (one(`SELECT id FROM notifications WHERE recipient_kind = 'creator' AND recipient_id = ? AND (text LIKE ? OR text LIKE ?) AND created_at >= ?`,
      id, `${CAP_WARNING}%`, `${tr(lang, CAP_WARNING)}%`, monthStart())) continue;
    insert(
      'INSERT INTO notifications (review_id, recipient_kind, recipient_id, text, link, sends_message, created_at, kind) VALUES (?,?,?,?,?,0,?,\'delivery\')',
      null, 'creator', id,
      tr(lang, 'Monthly email limit reached ({n}). Emails will wait until next month; WhatsApp, Slack and Discord keep working.', { n: emailMonthlyCap() }), null, now(),
    );
  }
}

/* ---------- Rendering ---------- */

/** The language a queued message was written in (rows queued before languages: the recipient's). */
function rowLang(row: Record<string, any>): Lang {
  if (row.lang) return langOr(row.lang);
  if (row.recipient_kind === 'reviewer') return reviewerLang(row.recipient_id);
  if (row.recipient_kind === 'creator') return creatorLang(row.recipient_id);
  return 'en';
}

function buildMessage(row: Record<string, any>, to: string): OutMessage {
  const lang = rowLang(row);
  const unsub = row.recipient_kind === 'reviewer' ? unsubscribeUrl(row.recipient_id) : undefined;
  let text = row.body as string;
  if (row.link) text += `\n\n${row.link}`;
  if (unsub) text += `\n\n${tr(lang, 'Stop these messages')}: ${unsub}`;
  return { to, subject: row.subject, text, link: row.link ?? undefined, unsubscribeUrl: unsub, bodyText: row.body, lang };
}

/* ---------- Processing ---------- */

let running: Promise<number> | null = null;

/** Sends due messages. Concurrent calls share one run; rows are claimed atomically. Returns rows handled. */
export function processOutbox(): Promise<number> {
  if (running) return running;
  running = (async () => {
    try { return await processDue(); } finally { running = null; }
  })();
  return running;
}

async function processDue(): Promise<number> {
  const t = now();
  // Rows held by the cap go back to the queue once there is room (new month or a raised cap).
  if (!capReached()) run(`UPDATE outbox SET status = 'pending', next_attempt_at = ? WHERE status = 'waiting_cap'`, t);
  const rows = all(`SELECT * FROM outbox WHERE status = 'pending' AND COALESCE(next_attempt_at, 0) <= ? ORDER BY id LIMIT 50`, t);
  let n = 0;
  for (const row of rows) {
    if (run(`UPDATE outbox SET status = 'sending', attempted_at = ? WHERE id = ? AND status = 'pending'`, now(), row.id).changes !== 1) continue;
    try {
      await deliver(row);
    } catch (e: any) {
      console.error('[delivery] row', row.id, e);
      run(`UPDATE outbox SET status = 'pending', error = ?, next_attempt_at = ? WHERE id = ?`, String(e?.message ?? e), now() + 60_000, row.id);
    }
    n++;
  }
  return n;
}

async function deliver(row: Record<string, any>) {
  if (row.recipient_kind === 'reviewer') {
    const r = one('SELECT unsubscribed_at FROM reviewers WHERE id = ?', row.recipient_id);
    if (!r || r.unsubscribed_at) {
      run(`UPDATE outbox SET status = 'skipped', error = 'unsubscribed' WHERE id = ?`, row.id);
      return;
    }
  }
  const routes = routesFor(row);
  const attempts = (row.attempts ?? 0) + 1;
  const errors: { channel: Channel; error: string; transient: boolean }[] = [];
  for (const route of routes) {
    if (route.channel === 'email' && capReached()) {
      // Email is capped: hold the message until next month (no point trying further routes in email order).
      warnCap(row);
      run(`UPDATE outbox SET status = 'waiting_cap', attempts = ?, main_error = ?, error = ? WHERE id = ?`,
        attempts, errors[0]?.error ?? null, 'Monthly email limit reached', row.id);
      return;
    }
    const res: SendResult = route.to
      ? await adapters[route.channel].send(buildMessage(row, route.to))
      : { ok: false, error: `${CHANNEL_LABEL[route.channel]} is not connected` };
    if (res.ok) {
      run(
        `UPDATE outbox SET status = 'delivered', used_channel = ?, to_addr = ?, delivered_at = ?, attempts = ?, main_error = ?, error = ? WHERE id = ?`,
        route.channel, route.to, now(), attempts, errors[0]?.error ?? null, res.info ?? null, row.id,
      );
      if (row.recipient_kind === null || row.recipient_kind === undefined || process.env.DELIVERY_LOG === '1')
        console.log(`[delivery:${route.channel}] → ${route.to} (${res.info ?? 'ok'})`);
      return;
    }
    errors.push({ channel: route.channel, error: res.error, transient: !!res.transient });
  }
  const anyTransient = errors.some((e) => e.transient);
  const errText = errors.map((e) => `${CHANNEL_LABEL[e.channel]}: ${e.error}`).join(' | ') || 'No channel available';
  if (anyTransient && attempts < MAX_ATTEMPTS) {
    run(`UPDATE outbox SET status = 'pending', attempts = ?, main_error = ?, error = ?, next_attempt_at = ? WHERE id = ?`,
      attempts, errors[0]?.error ?? null, errText, now() + BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)], row.id);
    return;
  }
  run(`UPDATE outbox SET status = 'failed', attempts = ?, main_error = ?, error = ? WHERE id = ?`, attempts, errors[0]?.error ?? null, errText, row.id);
  console.warn(`[delivery] outbox #${row.id} failed: ${errText}`);
  if (row.recipient_kind === 'reviewer') alertCreatorOfFailure(row, errors.map((e) => e.channel));
  else if (row.recipient_kind === 'creator') {
    const lang = creatorLang(row.recipient_id);
    insert(
      'INSERT INTO notifications (review_id, recipient_kind, recipient_id, text, link, sends_message, created_at, kind) VALUES (?,?,?,?,?,0,?,\'delivery\')',
      row.review_id ?? null, 'creator', row.recipient_id,
      tr(lang, "We couldn't reach you on {channels}. Check your notification settings.", { channels: joinList(lang, errors.map((e) => channelName(e.channel, lang)), 'or') }), null, now(),
    );
  }
}

function alertCreatorOfFailure(row: Record<string, any>, channels: Channel[]) {
  const rv = one(
    `SELECT rv.name AS reviewer, r.id AS review_id, r.title, c.id AS creator_id, c.name AS creator
     FROM reviewers rv JOIN reviews r ON r.id = rv.review_id JOIN creators c ON c.id = r.creator_id WHERE rv.id = ?`, row.recipient_id);
  if (!rv) return;
  const lang = creatorLang(rv.creator_id);
  const text = channels.length
    ? tr(lang, 'Messages to {name} failed on {channels}. Send them the link yourself.', { name: rv.reviewer, channels: joinList(lang, [...new Set(channels)].map((c) => channelName(c, lang)), 'and') })
    : tr(lang, 'Messages to {name} failed. Send them the link yourself.', { name: rv.reviewer });
  const link = `${publicUrl()}/reviews/${rv.review_id}`;
  // One alert per reviewer per 24 h, so a burst of failures doesn't flood the creator.
  if (one(`SELECT id FROM notifications WHERE recipient_kind = 'creator' AND recipient_id = ? AND text = ? AND created_at >= ?`,
    rv.creator_id, text, now() - 24 * 3600_000)) return;
  insert(
    'INSERT INTO notifications (review_id, recipient_kind, recipient_id, text, link, sends_message, created_at, kind) VALUES (?,?,?,?,?,1,?,\'delivery_failed\')',
    rv.review_id, 'creator', rv.creator_id, text, link, now(),
  );
  enqueue({ reviewId: rv.review_id, to: { kind: 'creator', id: rv.creator_id }, body: `${rv.creator} · '${rv.title}': ${text}`, link });
}

/* ---------- Delivery status (creator view) ---------- */

/** How the last message reached a reviewer, in the creator's language (only the creator sees it). */
export function deliveryStatus(reviewerId: number): { text: string; at: number } | null {
  const r = one('SELECT rv.unsubscribed_at, v.creator_id FROM reviewers rv JOIN reviews v ON v.id = rv.review_id WHERE rv.id = ?', reviewerId);
  if (!r) return null;
  const lang = creatorLang(r.creator_id);
  if (r.unsubscribed_at) return { text: tr(lang, 'Notifications off: send them the link yourself'), at: r.unsubscribed_at };
  const row = one(
    `SELECT * FROM outbox WHERE recipient_kind = 'reviewer' AND recipient_id = ? AND status IN ('pending','sending','delivered','failed','waiting_cap') ORDER BY id DESC LIMIT 1`,
    reviewerId,
  );
  if (!row) return null;
  const L = (c: string | null) => channelName(c, lang);
  const at = row.delivered_at ?? row.attempted_at ?? row.created_at;
  switch (row.status) {
    case 'delivered':
      return row.used_channel === row.main_channel
        ? { text: tr(lang, 'delivered by {channel}', { channel: L(row.used_channel) }), at }
        : { text: tr(lang, '{main} failed, sent by {used}', { main: L(row.main_channel), used: L(row.used_channel) }), at };
    case 'failed':
      return {
        text: row.backup_channel
          ? tr(lang, '{main} and {backup} failed', { main: L(row.main_channel), backup: L(row.backup_channel) })
          : tr(lang, '{main} failed', { main: L(row.main_channel) }),
        at,
      };
    case 'waiting_cap':
      return { text: tr(lang, 'email waiting: monthly email limit reached'), at };
    default:
      return { text: row.attempts > 0 ? tr(lang, '{main} failed, retrying', { main: L(row.main_channel) }) : tr(lang, 'sending'), at };
  }
}

/* ---------- Test message ---------- */

/** Sends "Connected" through one of the creator's channels right now (used when they connect it). Recorded in the outbox. */
export async function testChannel(creatorId: number, channel: Channel): Promise<SendResult> {
  if (!CHANNELS.includes(channel)) return { ok: false, error: T('Unknown channel') };
  const c = one('SELECT email, name FROM creators WHERE id = ?', creatorId);
  if (!c) return { ok: false, error: T('Unknown creator') };
  const s = getCreatorChannels(creatorId);
  const to = channel === 'email' ? c.email : channel === 'slack' ? s.slack_webhook : channel === 'discord' ? s.discord_webhook : s.whatsapp;
  const lang = creatorLang(creatorId);
  const body = tr(lang, "Connected: you'll get review messages here.");
  const subject = tr(lang, 'Connected');
  const t = now();
  const id = insert(
    `INSERT INTO outbox (channel, to_addr, subject, body, status, created_at, recipient_kind, recipient_id, main_channel, attempted_at, attempts, lang)
     VALUES (?,?,?,?, 'sending', ?, 'creator', ?, ?, ?, 1, ?)`,
    channel, to ?? '', subject, body, t, creatorId, channel, t, lang,
  );
  let res: SendResult;
  if (!to) res = { ok: false, error: `${CHANNEL_LABEL[channel]} is not connected` };
  else if (channel === 'email' && capReached()) res = { ok: false, error: 'Monthly email limit reached' };
  else res = await adapters[channel].send({ to, subject, text: body, bodyText: body, lang });
  if (res.ok) run(`UPDATE outbox SET status = 'delivered', used_channel = ?, delivered_at = ?, error = ? WHERE id = ?`, channel, now(), res.info ?? null, id);
  else run(`UPDATE outbox SET status = 'failed', error = ?, main_error = ? WHERE id = ?`, res.error, res.error, id);
  return res.ok ? res : { ok: false, error: res.error };
}

/* ---------- Worker ---------- */

let timer: ReturnType<typeof setInterval> | null = null;
let kickPending = false;
function kick() {
  if (!timer || kickPending) return;
  kickPending = true;
  setTimeout(() => { kickPending = false; processOutbox().catch((e) => console.error('[delivery]', e)); }, 200).unref?.();
}

/** Starts the outbox worker (every `intervalMs`, default 3 s) and WhatsApp if enabled. Idempotent. */
export function startDelivery(intervalMs = 3_000): () => void {
  if (!timer) {
    // Rows left in 'sending' by a crash go back to the queue.
    run(`UPDATE outbox SET status = 'pending' WHERE status = 'sending'`);
    timer = setInterval(() => { processOutbox().catch((e) => console.error('[delivery]', e)); }, intervalMs);
    timer.unref?.();
    if (whatsappEnabled()) startWhatsApp().catch((e) => console.error('[whatsapp]', e));
    const m = getMailer();
    console.log(m.dev ? '[delivery] email: no SMTP configured, saving .eml files to data/mail' : '[delivery] email: SMTP');
  }
  return stopDelivery;
}
export function stopDelivery() {
  if (timer) clearInterval(timer);
  timer = null;
}

/* ---------- Unsubscribe pages (optional helper for index.ts) ---------- */

function page(lang: Lang, title: string, inner: string) {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:480px;margin:12vh auto;padding:0 20px;color:#111827;line-height:1.5}
button{background:#1f2937;color:#fff;border:0;border-radius:6px;padding:11px 20px;font-size:15px;cursor:pointer}</style></head><body>${inner}</body></html>`;
}

/** Translated, HTML-escaped text (vars escaped too). */
const th = (lang: Lang, s: string, vars?: Record<string, string>) =>
  esc(tr(lang, s, vars && Object.fromEntries(Object.keys(vars).map((k) => [k, `\u0000${k}\u0000`]))))
    .replace(/\u0000(\w+)\u0000/g, (_, k) => esc(vars![k]));
const invalidPage = (lang: Lang) =>
  ({ status: 404, html: page(lang, th(lang, 'Link not valid'), `<h1>${th(lang, 'Link not valid')}</h1><p>${th(lang, 'This unsubscribe link is not valid.')}</p>`) });

/**
 * HTML for GET /u/:token (confirmation page; GET never unsubscribes, so link scanners can't trigger it).
 * Written in the reviewer's message language; `fallback` (the browser's) only when the link is not valid.
 */
export function unsubscribePage(tokenStr: string, fallback: Lang = 'en'): { status: number; html: string } {
  const id = verifyUnsubscribe(tokenStr);
  if (!id) return invalidPage(fallback);
  const lang = reviewerLang(id);
  const r = one(`SELECT rv.unsubscribed_at, r.title, c.name FROM reviewers rv JOIN reviews r ON r.id = rv.review_id JOIN creators c ON c.id = r.creator_id WHERE rv.id = ?`, id)!;
  const vars = { name: r.name, title: r.title };
  if (r.unsubscribed_at)
    return { status: 200, html: page(lang, th(lang, 'Messages off'), `<h1>${th(lang, 'Messages are off')}</h1><p>${th(lang, "You won't get messages about {name}'s '{title}'. Your review link keeps working.", vars)}</p>`) };
  return {
    status: 200,
    html: page(lang, th(lang, 'Stop messages'), `<h1>${th(lang, 'Stop messages?')}</h1><p>${th(lang, "You'll stop getting messages about {name}'s '{title}'. Your review link and history keep working; updates stay inside the review.", vars)}</p>
<form method="post"><button type="submit">${th(lang, 'Stop messages')}</button></form>`),
  };
}
/** Handles POST /u/:token (also RFC 8058 one-click). */
export function unsubscribeConfirm(tokenStr: string, fallback: Lang = 'en'): { status: number; html: string } {
  const id = verifyUnsubscribe(tokenStr);
  if (!id) return invalidPage(fallback);
  unsubscribe(id);
  const lang = reviewerLang(id);
  return { status: 200, html: page(lang, th(lang, 'Messages off'), `<h1>${th(lang, 'Messages are off')}</h1><p>${th(lang, "You won't get more messages for this review. Your review link keeps working.")}</p>`) };
}
