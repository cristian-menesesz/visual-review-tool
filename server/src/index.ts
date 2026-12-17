import Fastify, { FastifyReply, FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fstatic from '@fastify/static';
import path from 'node:path';
import { existsSync, rmSync } from 'node:fs';
import { all, FILES_DIR, insert, now, one, run, token, tx } from './db.js';
import { LIMITS, storeUpload, StoredFile, UploadError } from './files.js';
import { cutCrop, ensureCrops } from './crops.js';
import {
  activeReviewers, approverOf, closeRound, commentEvent, creatorOf, currentRound, Decision, getReview, hasContent,
  deleteComment, deliverQuestion, itemApprovedBefore, itemTitleOf, latestDecision, liveItems, maybeComplete, nextNumber, notify, openQuestion, openRound,
  PUBLIC_URL, reviewerLink, roundItems, sendReviewerComments, tick,
  activeGrace, dateRequestPayload, Fmt, giveGrace, maybeEndGrace, RECOVERY_MS, reopenedInfo, roundAccess, undecided,
  insertVersion, itemNames, QUOTA_BYTES, quotaError, storageByReview, storageUsed, unionBox,
} from './service.js';
import { signoffPdf } from './signoff.js';
import { runTextJobs, runTileJobs } from './textjobs.js';
import { clipOut, expireAudio, MAX_CLIP_MS, purgeDetachedClips, runTranscriptions, storeClip } from './voice.js';
import { deliveryStatus, enqueueEmail, getCreatorChannels, setCreatorChannels, startDelivery, testChannel, unsubscribeConfirm, unsubscribePage } from './delivery.js';
import { homePayload, reviewPayload } from './view.js';
import { registerMcp } from './mcp.js';
import { joinList, Lang, langOr, T, tr, trMatch, trn, Vars } from './i18n.js';

const DEV = process.env.NODE_ENV !== 'production';
const app = Fastify({ logger: { level: 'warn' }, bodyLimit: 2 * 1024 * 1024 });
await app.register(cookie);
await app.register(multipart, { limits: { fileSize: LIMITS.pdfBytes + 1, files: 50 }, throwFileSizeLimit: false });
await app.register(fstatic, { root: FILES_DIR, prefix: '/files/', decorateReply: false, maxAge: '365d', immutable: true });
const WEB_DIST = path.resolve(import.meta.dirname, '..', '..', 'web', 'dist');
if (existsSync(WEB_DIST)) {
  await app.register(fstatic, { root: WEB_DIST, prefix: '/', wildcard: false });
  app.setNotFoundHandler((req, reply) =>
    req.url.startsWith('/api') ? reply.code(404).send({ error: tr(reqLang(req), 'Not found') }) : reply.sendFile('index.html', WEB_DIST),
  );
}

/** The viewer's interface language: the x-lang header, else the browser's language. */
function reqLang(req: FastifyRequest): Lang {
  const h = req.headers['x-lang'];
  return langOr(typeof h === 'string' && h ? h : String(req.headers['accept-language'] ?? '').split(',')[0]);
}

/** `message` is English, with {placeholders} filled from `vars`; it is translated for the viewer when sent. */
class HttpError extends Error {
  constructor(public status: number, message: string, public vars?: Vars, public extra?: any) { super(message); }
}
const fail = (status: number, message: string, vars?: Vars, extra?: any): never => { throw new HttpError(status, message, vars, extra); };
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
const trError = (lang: Lang, message: string, vars?: Vars) =>
  MACHINE_CODES.has(message) ? message : vars ? tr(lang, message, vars) : trMatch(lang, message, ERROR_TEMPLATES);
app.setErrorHandler((err: any, req, reply) => {
  const lang = reqLang(req);
  if (err instanceof HttpError) return reply.code(err.status).send({ error: trError(lang, err.message, err.vars), ...err.extra });
  if (err.statusCode && err.statusCode < 500)
    return reply.code(err.statusCode).send({ error: String(err.code ?? '').startsWith('FST_') ? tr(lang, "The request couldn't be read. Reload the page and try again") : err.message });
  console.error(err);
  reply.code(500).send({ error: tr(lang, 'Something went wrong on our side. Your work is saved; try again in a moment.') });
});

const HOUR = 3600e3;
/** The browser's time zone (x-tz header) is remembered so messages show local times. */
function rememberTz(req: FastifyRequest, table: 'creators' | 'reviewers', row: any) {
  const tz = req.headers['x-tz'];
  if (typeof tz !== 'string' || tz === row.tz || tz.length > 64) return;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { return; }
  run(`UPDATE ${table} SET tz = ? WHERE id = ?`, tz, row.id);
}
const LANGS = ['en', 'es', 'pt', 'fr', 'de', 'it'];
const MAX_TEXT = 10_000;
/** Coerces untrusted input to a string ("" for anything else) so bad bodies give 400s, not 500s. */
const str = (v: unknown) => (typeof v === 'string' ? v : '');
// A request with no body is treated as an empty object.
app.addHook('preHandler', async (req) => { if (req.body == null && !req.isMultipart()) (req as any).body = {}; });
const device = (ua = '') => (/iPad|Tablet/i.test(ua) ? 'tablet' : /Mobi|Android|iPhone/i.test(ua) ? 'phone' : 'desktop');
const num = (v: any) => {
  const n = Number(v);
  if (!Number.isInteger(n)) fail(400, 'Invalid id');
  return n;
};

/* ======================= Creator auth ======================= */

function creatorFrom(req: FastifyRequest) {
  const sid = req.cookies.sid;
  if (!sid) fail(401, 'Sign in to continue');
  const s = one('SELECT * FROM sessions WHERE token = ? AND expires_at > ?', sid, now());
  if (!s) fail(401, 'Your session ended. Sign in again');
  const c = one('SELECT * FROM creators WHERE id = ?', s!.creator_id)!;
  rememberTz(req, 'creators', c);
  return c;
}

app.post('/api/auth/request', async (req) => {
  const { email, name } = req.body as { email?: string; name?: string };
  if (typeof email !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, 'Enter a valid email address');
  const t = token();
  run('INSERT INTO login_tokens (token, email, expires_at) VALUES (?,?,?)', t, email!.toLowerCase(), now() + HOUR);
  if (str(name).trim() && !one('SELECT id FROM creators WHERE email = ?', email!.toLowerCase()))
    insert('INSERT INTO creators (email, name, created_at) VALUES (?,?,?)', email!.toLowerCase(), str(name).trim(), now());
  const link = `${PUBLIC_URL}/api/auth/verify?token=${t}`;
  const lang = reqLang(req);
  enqueueEmail(email!, tr(lang, 'Your sign-in link'), tr(lang, 'Use this link to sign in:'), link, lang);
  if (DEV) console.log(`[dev] sign-in link for ${email}: ${link}`);
  return { ok: true, devLink: DEV ? link : undefined };
});

app.get('/api/auth/verify', async (req, reply) => {
  const t = (req.query as any).token;
  const row = one('SELECT * FROM login_tokens WHERE token = ? AND used = 0 AND expires_at > ?', t, now());
  if (!row) return reply.redirect('/login?expired=1');
  run('UPDATE login_tokens SET used = 1 WHERE token = ?', t);
  let c = one('SELECT * FROM creators WHERE email = ?', row.email);
  if (!c) {
    const id = insert('INSERT INTO creators (email, name, created_at) VALUES (?,?,?)', row.email, row.email.split('@')[0], now());
    c = one('SELECT * FROM creators WHERE id = ?', id);
  }
  if (c!.deleted_at) {
    // Signing in during the recovery period cancels the account deletion.
    for (const r of all("SELECT * FROM reviews WHERE creator_id = ? AND state = 'deleted' AND purged_at IS NULL AND deleted_at >= ?", c!.id, c!.deleted_at))
      run('UPDATE reviews SET state = COALESCE(prev_state, ?), deleted_at = NULL WHERE id = ?', 'active', r.id);
    run('UPDATE creators SET deleted_at = NULL WHERE id = ?', c!.id);
  }
  const sid = token();
  run('INSERT INTO sessions (token, creator_id, expires_at) VALUES (?,?,?)', sid, c!.id, now() + 30 * 24 * HOUR);
  reply.setCookie('sid', sid, { path: '/', httpOnly: true, sameSite: 'lax', secure: !DEV, maxAge: 30 * 24 * 3600 });
  return reply.redirect('/');
});

app.post('/api/auth/logout', async (req, reply) => {
  if (req.cookies.sid) run('DELETE FROM sessions WHERE token = ?', req.cookies.sid);
  reply.clearCookie('sid', { path: '/' });
  return { ok: true };
});

app.get('/api/me', async (req) => {
  const c = creatorFrom(req);
  return { id: c.id, name: c.name, email: c.email, lang: getCreatorChannels(c.id).lang ?? null, tz: c.tz ?? null };
});

app.patch('/api/me', async (req) => {
  const c = creatorFrom(req);
  const { name } = req.body as any;
  if (str(name).trim()) run('UPDATE creators SET name = ? WHERE id = ?', str(name).trim(), c.id);
  return { ok: true };
});

app.post('/api/me/delete', async (req, reply) => {
  const c = creatorFrom(req);
  if (str((req.body as any).confirm).trim().toLowerCase() !== c.email.toLowerCase()) fail(400, 'Type your email address to confirm');
  const t = now();
  tx(() => {
    for (const r of all("SELECT * FROM reviews WHERE creator_id = ? AND state != 'deleted'", c.id))
      run("UPDATE reviews SET prev_state = state, state = 'deleted', deleted_at = ? WHERE id = ?", t, r.id);
    run('UPDATE creators SET deleted_at = ? WHERE id = ?', t, c.id);
    run('DELETE FROM sessions WHERE creator_id = ?', c.id);
  });
  reply.clearCookie('sid', { path: '/' });
  return { ok: true, purgeAt: t + RECOVERY_MS };
});

/* ---------- Notification channels ---------- */

app.get('/api/me/channels', async (req) => {
  const c = creatorFrom(req);
  return { ...getCreatorChannels(c.id), email: c.email };
});
app.patch('/api/me/channels', async (req) => {
  const c = creatorFrom(req);
  try { return setCreatorChannels(c.id, req.body as any); } catch (e: any) { return fail(400, e.message); }
});
app.post('/api/me/channels/test', async (req) => {
  const c = creatorFrom(req);
  const r = await testChannel(c.id, (req.body as any).channel);
  if (!r.ok) fail(400, r.error);
  return r;
});

/* Unsubscribe from a review's messages: a confirmation page, so link scanners can't unsubscribe anyone. */
app.get('/u/:token', async (req, reply) => { const r = unsubscribePage((req.params as any).token, reqLang(req)); return reply.code(r.status).type('text/html').send(r.html); });
app.post('/u/:token', async (req, reply) => { const r = unsubscribeConfirm((req.params as any).token, reqLang(req)); return reply.code(r.status).type('text/html').send(r.html); });

/* ---------- Storage quota ---------- */

// Quota helpers live in service.ts (shared with the agent's uploads).

app.get('/api/me/storage', async (req) => {
  const c = creatorFrom(req);
  return { used: storageUsed(c.id), quota: QUOTA_BYTES, reviews: storageByReview(c.id).slice(0, 10) };
});

/* ======================= Creator: reviews ======================= */

function ownReview(req: FastifyRequest, id: any) {
  const c = creatorFrom(req);
  const r = getReview(num(id));
  if (!r || r.creator_id !== c.id || r.state === 'deleted') fail(404, 'Review not found');
  return { creator: c, review: r! };
}

app.get('/api/reviews', async (req) => homePayload(creatorFrom(req).id));

app.post('/api/reviews', async (req) => {
  const c = creatorFrom(req);
  const { title } = req.body as any;
  if (!str(title).trim()) fail(400, 'Give the review a title');
  if (str(title).trim().length > 200) fail(400, 'Keep the title under 200 characters');
  const t = now();
  const id = insert('INSERT INTO reviews (creator_id, title, state, draft_due_at, created_at, updated_at) VALUES (?,?,?,?,?,?)',
    c.id, str(title).trim(), 'draft', t + 3 * 24 * HOUR, t, t);
  return { id };
});

app.get('/api/reviews/:id', async (req) => {
  const { review, creator } = ownReview(req, (req.params as any).id);
  const payload = reviewPayload(review.id, { kind: 'creator', creatorId: creator.id });
  const notifications = all("SELECT * FROM notifications WHERE review_id = ? AND recipient_kind = 'creator' ORDER BY id DESC LIMIT 100", review.id);
  const round = currentRound(review.id);
  const grace = round ? activeGrace(round.id) : null;
  const graces = round ? all('SELECT * FROM graces WHERE round_id = ? ORDER BY id', round.id).map((g) => ({ givenAt: g.given_at, until: g.until, endedAt: g.ended_at, endReason: g.end_reason })) : [];
  return {
    ...payload, notifications, creator: { name: creator.name }, dateRequests: dateRequestPayload(review.id), graces,
    graceUntil: grace?.until ?? null,
    canGiveMoreTime: review.state === 'active' && round?.state === 'closed' && round.close_reason === 'lock',
  };
});

app.patch('/api/reviews/:id', async (req) => {
  const { review } = ownReview(req, (req.params as any).id);
  const { title, dueAt, vExpectedAt } = req.body as any;
  if (title !== undefined) {
    if (!str(title).trim()) fail(400, 'Give the review a title');
    if (str(title).trim().length > 200) fail(400, 'Keep the title under 200 characters');
    run('UPDATE reviews SET title = ?, updated_at = ? WHERE id = ?', str(title).trim(), now(), review.id);
  }
  if (dueAt !== undefined) {
    if (review.state !== 'draft') fail(409, 'The feedback due date is fixed once the round opens. Ask to move it instead.');
    run('UPDATE reviews SET draft_due_at = ? WHERE id = ?', validDue(dueAt), review.id);
  }
  if (vExpectedAt !== undefined) {
    const round = currentRound(review.id);
    if (round?.state !== 'closed') fail(409, 'The creator sets "v2 expected" once the round is closed');
    if (review.v_expected_at) fail(409, '"v2 expected" is already set');
    if (!(Number.isFinite(Number(vExpectedAt)) && Number(vExpectedAt) > now())) fail(400, 'Pick a date in the future');
    run('UPDATE reviews SET v_expected_at = ? WHERE id = ?', Number(vExpectedAt), review.id);
  }
  return { ok: true };
});

app.post('/api/reviews/:id/archive', async (req) => {
  const { review } = ownReview(req, (req.params as any).id);
  if (review.state === 'draft') fail(409, 'A draft has nothing to archive. Delete it instead');
  if (review.state === 'archived') return { ok: true };
  // No message is sent: links become read-only and show "Closed by {creator}".
  run("UPDATE reviews SET prev_state = state, state = 'archived', updated_at = ? WHERE id = ?", now(), review.id);
  return { ok: true };
});

app.post('/api/reviews/:id/unarchive', async (req) => {
  const { review } = ownReview(req, (req.params as any).id);
  if (review.state !== 'archived') fail(409, 'This review is not archived');
  run('UPDATE reviews SET state = COALESCE(prev_state, ?), prev_state = NULL, updated_at = ? WHERE id = ?', 'active', now(), review.id);
  maybeComplete(review.id);
  return { ok: true };
});

app.post('/api/reviews/:id/delete', async (req) => {
  const { review } = ownReview(req, (req.params as any).id);
  if (str((req.body as any).confirm).trim().toLowerCase() !== review.title.trim().toLowerCase()) fail(400, 'Type the review title exactly to confirm');
  run("UPDATE reviews SET prev_state = state, state = 'deleted', deleted_at = ?, updated_at = ? WHERE id = ?", now(), now(), review.id);
  return { ok: true, purgeAt: now() + RECOVERY_MS };
});

app.get('/api/reviews-deleted', async (req) => {
  const c = creatorFrom(req);
  return all("SELECT id, title, deleted_at FROM reviews WHERE creator_id = ? AND state = 'deleted' AND purged_at IS NULL ORDER BY deleted_at DESC", c.id)
    .map((r) => ({ id: r.id, title: r.title, deletedAt: r.deleted_at, purgeAt: r.deleted_at + RECOVERY_MS }));
});

app.post('/api/reviews/:id/restore', async (req) => {
  const c = creatorFrom(req);
  const r = one("SELECT * FROM reviews WHERE id = ? AND creator_id = ? AND state = 'deleted' AND purged_at IS NULL", num((req.params as any).id), c.id);
  if (!r) fail(404, 'This review can no longer be restored');
  run('UPDATE reviews SET state = COALESCE(prev_state, ?), prev_state = NULL, deleted_at = NULL, updated_at = ? WHERE id = ?', 'draft', now(), r!.id);
  return { ok: true };
});

/* ---------- More time (grace) ---------- */

app.post('/api/reviews/:id/grace', async (req) => {
  const { review } = ownReview(req, (req.params as any).id);
  const round = currentRound(review.id);
  if (review.state !== 'active' || !round) fail(409, 'More time can be given only on an active review');
  if (round!.state === 'open') round!.grace_until ? fail(409, "Extra time is already running. It can't be cut short") : fail(409, 'The round is still open');
  if (round!.close_reason !== 'lock') fail(409, 'More time is only for rounds that locked at the due date, not rounds the Approver closed');
  const ms = Number((req.body as any).ms);
  if (!Number.isFinite(ms) || ms < 3600e3 || ms > 7 * 24 * 3600e3) fail(400, 'Choose between 1 hour and 7 days');
  // More time is for people who still owe work: with everyone in and every item decided there is nothing to reopen.
  const owes = activeReviewers(review.id).some((r) => !one('SELECT 1 x FROM reviewer_sends WHERE reviewer_id = ? AND round_id = ? AND automatic = 0', r.id, round!.id));
  const undecidedLeft = roundItems(review.id, round!.number).some((i) => undecided(i.id, round!.number));
  if (!owes && !undecidedLeft) fail(409, 'Everyone has sent and every item has a decision: there is nothing to give more time for');
  const res = giveGrace(review.id, ms);
  return { ok: true, ...res };
});

/* ---------- Asking to move a date ---------- */

type Who = { kind: 'creator' } | { kind: 'reviewer'; reviewer: any };

function createDateRequest(review: any, who: Who, body: any) {
  const round = currentRound(review.id);
  if (!round || review.state !== 'active') fail(409, 'Dates can be moved only on an active review');
  const kind = body.kind === 'v_expected' ? 'v_expected' : body.kind === 'due' ? 'due' : fail(400, 'Which date?');
  const at = Number(body.at);
  const reason = str(body.reason).trim().slice(0, 2000);
  if (!reason) fail(400, 'Say why the date should move');
  let current: number;
  if (kind === 'due') {
    if (round!.state !== 'open' || round!.grace_until) fail(409, 'The feedback due date can be moved only while the round is open');
    current = round!.due_at;
    if (!(at >= now() + HOUR - 60e3)) fail(400, 'The new due date must be at least 1 hour from now');
  } else {
    if (!review.v_expected_at) fail(409, 'There is no "v2 expected" date to move');
    if (who.kind === 'reviewer' && round!.state === 'open') fail(409, 'You can still change "v2 expected" directly until the round closes');
    current = review.v_expected_at;
    if (!(at > now())) fail(400, 'Pick a date in the future');
  }
  if (current! <= now()) fail(409, 'That date has already arrived');
  if (at === current!) fail(400, 'Pick a different date');
  if (one("SELECT id FROM date_requests WHERE review_id = ? AND kind = ? AND state = 'pending'", review.id, kind))
    fail(409, 'There is already a pending request for this date');
  const id = insert(
    'INSERT INTO date_requests (review_id, round_id, kind, requester_kind, requester_reviewer_id, current_at, proposed_at, reason, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    review.id, round!.id, kind, who.kind, who.kind === 'reviewer' ? who.reviewer.id : null, current!, at, reason, now(),
  );
  const asks = (name: string) => (lang: Lang, fmt: Fmt) => {
    const vars = { name, v: round!.number + 1, from: fmt(current!), to: fmt(at), reason };
    return kind === 'due'
      ? tr(lang, '{name} asks to move the feedback due date from {from} to {to}: "{reason}"', vars)
      : tr(lang, '{name} asks to move "v{v} expected" from {from} to {to}: "{reason}"', vars);
  };
  if (who.kind === 'creator') {
    const approver = approverOf(review.id);
    if (approver) notify({ reviewId: review.id, to: { kind: 'reviewer', id: approver.id }, kind: 'date_request', text: asks(creatorOf(review.id).name), link: reviewerLink(approver.token), message: true });
  } else {
    notify({ reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'date_request', text: asks(who.reviewer.name), link: `${PUBLIC_URL}/reviews/${review.id}`, message: true });
  }
  return id;
}

function answerDateRequest(review: any, who: Who, id: number, body: any) {
  const d = one('SELECT * FROM date_requests WHERE id = ? AND review_id = ?', id, review.id);
  if (!d) fail(404, 'Request not found');
  if (d!.state !== 'pending') {
    const already: Record<string, string> = {
      accepted: T('This request was already accepted'), declined: T('This request was already declined'),
      withdrawn: T('This request was already withdrawn'), expired: T('This request was already expired'),
    };
    fail(409, already[d!.state] ?? T('This request was already {state}'), { state: d!.state });
  }
  const mine = who.kind === d!.requester_kind;
  const t = now();
  const requesterTo = d!.requester_kind === 'creator' ? { kind: 'creator' as const, id: review.creator_id } : { kind: 'reviewer' as const, id: d!.requester_reviewer_id };
  const whoName = who.kind === 'creator' ? creatorOf(review.id).name : who.reviewer.name;
  if (body.withdraw) {
    if (!mine) fail(403, 'Only the person who asked can withdraw it');
    run("UPDATE date_requests SET state = 'withdrawn', answered_at = ? WHERE id = ?", t, d!.id);
    return;
  }
  if (mine) fail(403, 'The other side answers this request');
  if (body.accept) {
    if (d!.kind === 'due') {
      const round = one('SELECT * FROM rounds WHERE id = ?', d!.round_id)!;
      if (round.state !== 'open') fail(409, 'The round has already closed');
      if (d!.proposed_at < t + 60e3) fail(409, 'The proposed date has already passed');
      run('UPDATE rounds SET due_at = ?, reminded = 0 WHERE id = ?', d!.proposed_at, round.id);
    } else run('UPDATE reviews SET v_expected_at = ? WHERE id = ?', d!.proposed_at, review.id);
    run("UPDATE date_requests SET state = 'accepted', answer_reason = ?, answered_at = ? WHERE id = ?", str(body.reason).trim() || null, t, d!.id);
    notify({
      reviewId: review.id, to: requesterTo, message: true, kind: 'date_request_accepted',
      text: (lang, fmt) => d!.kind === 'due'
        ? tr(lang, '{name} accepted: the feedback due date is now {date}.', { name: whoName, date: fmt(d!.proposed_at) })
        : tr(lang, '{name} accepted: "v2 expected" is now {date}.', { name: whoName, date: fmt(d!.proposed_at) }),
    });
  } else {
    run("UPDATE date_requests SET state = 'declined', answer_reason = ?, answered_at = ? WHERE id = ?", str(body.reason).trim() || null, t, d!.id);
    const why = str(body.reason).trim();
    notify({
      reviewId: review.id, to: requesterTo, message: true, kind: 'date_request_declined',
      text: (lang, fmt) => {
        const vars = { name: whoName, reason: why, date: fmt(d!.current_at) };
        if (d!.kind === 'due') return why
          ? tr(lang, '{name} declined moving the feedback due date: "{reason}". The date stays {date}.', vars)
          : tr(lang, '{name} declined moving the feedback due date. The date stays {date}.', vars);
        return why
          ? tr(lang, '{name} declined moving "v2 expected": "{reason}". The date stays {date}.', vars)
          : tr(lang, '{name} declined moving "v2 expected". The date stays {date}.', vars);
      },
    });
  }
}

app.post('/api/reviews/:id/date-requests', async (req) => {
  const { review } = ownReview(req, (req.params as any).id);
  return { id: createDateRequest(review, { kind: 'creator' }, req.body) };
});
app.post('/api/reviews/:id/date-requests/:rid', async (req) => {
  const { review } = ownReview(req, (req.params as any).id);
  answerDateRequest(review, { kind: 'creator' }, num((req.params as any).rid), req.body);
  return { ok: true };
});

/* ---------- Sign-off record ---------- */

app.get('/api/reviews/:id/signoff.pdf', async (req, reply) => {
  const { review } = ownReview(req, (req.params as any).id);
  const pdf = await signoffPdf(review.id);
  const name = `${review.title.replace(/[^\w\- ]+/g, '').trim() || 'review'} - sign-off.pdf`;
  reply.header('content-type', 'application/pdf').header('content-disposition', `attachment; filename="${name}"`);
  return reply.send(pdf);
});

/* ---------- Items and files ---------- */

/** Reads uploaded files; each error is already in the viewer's language. */
async function readUploads(req: FastifyRequest, creatorId: number) {
  const lang = reqLang(req);
  const results: { name: string; stored?: StoredFile; error?: string }[] = [];
  let used = storageUsed(creatorId);
  for await (const part of req.files()) {
    try {
      const buf = await part.toBuffer();
      if (used + buf.length > QUOTA_BYTES) { results.push({ name: part.filename, error: quotaError(creatorId, lang) }); continue; }
      used += buf.length;
      if (part.file.truncated) {
        results.push({ name: part.filename, error: /\.pdf$/i.test(part.filename) ? tr(lang, 'Too large: the limit for PDFs is 100 MB') : tr(lang, 'Too large: the limit for images is 50 MB') });
        continue;
      }
      results.push({ name: part.filename, stored: await storeUpload(part.filename, buf) });
    } catch (e: any) {
      const msg = e instanceof UploadError ? trError(lang, e.message) : e?.code === 'FST_REQ_FILE_TOO_LARGE' ? tr(lang, 'Too large: the limit is 100 MB for PDFs, 50 MB for images') : tr(lang, "This file couldn't be read");
      results.push({ name: part.filename, error: msg });
    }
  }
  return results;
}

app.post('/api/reviews/:id/items', async (req) => {
  const { review } = ownReview(req, (req.params as any).id);
  if (['archived', 'deleted'].includes(review.state)) fail(409, 'This review is archived');
  const uploads = await readUploads(req, review.creator_id);
  const counted = one('SELECT COUNT(*) n FROM items WHERE review_id = ? AND removed_at IS NULL', review.id)!.n;
  const round = currentRound(review.id);
  // In an open round, new items join it now; between rounds they go out with the next version.
  const roundNumber = round?.state === 'open' ? round.number : null;
  let used = counted;
  const out = uploads.map((u) => {
    if (!u.stored) return { name: u.name, error: u.error };
    if (used >= LIMITS.itemsPerReview) return { name: u.name, error: tr(reqLang(req), 'A review can have up to {n} items', { n: LIMITS.itemsPerReview }) };
    used++;
    const pos = (one('SELECT MAX(position) n FROM items WHERE review_id = ?', review.id)!.n ?? 0) + 1;
    const itemId = insert('INSERT INTO items (review_id, title, position, created_at) VALUES (?,?,?,?)', review.id, u.name.replace(/\.[^.]+$/, ''), pos, now());
    insertVersion(itemId, u.stored, roundNumber);
    return { name: u.name, itemId };
  });
  run('UPDATE reviews SET updated_at = ? WHERE id = ?', now(), review.id);
  return { results: out };
});

function ownItem(req: FastifyRequest, itemId: any) {
  const item = one('SELECT * FROM items WHERE id = ? AND removed_at IS NULL', num(itemId));
  if (!item) fail(404, 'Item not found');
  const { review, creator } = ownReview(req, item!.review_id);
  return { item: item!, review, creator };
}

const commentsOnItem = (itemId: number) => one('SELECT COUNT(*) n FROM comments WHERE item_id = ?', itemId)!.n;

app.patch('/api/items/:id', async (req) => {
  const { item } = ownItem(req, (req.params as any).id);
  const { title } = req.body as any;
  if (str(title).trim()) run('UPDATE items SET title = ? WHERE id = ?', str(title).trim(), item.id);
  return { ok: true };
});

app.delete('/api/items/:id', async (req) => {
  const { item, review } = ownItem(req, (req.params as any).id);
  if (review.state !== 'draft' && commentsOnItem(item.id) > 0)
    fail(409, one("SELECT COUNT(*) n FROM comments WHERE item_id = ? AND state != 'draft'", item.id)!.n
      ? T('This item has comments, so it changes only through a new version')
      : T('Someone is commenting on this item'));
  run('UPDATE items SET removed_at = ? WHERE id = ?', now(), item.id);
  return { ok: true };
});

/** Replace the file of an item: while nobody has commented (any state), or as the next version between rounds. */
app.post('/api/items/:id/versions', async (req) => {
  const { item, review } = ownItem(req, (req.params as any).id);
  const [u] = await readUploads(req, review.creator_id);
  if (!u) fail(400, 'Choose a file');
  if (!u.stored) fail(400, u.error!);
  const round = currentRound(review.id);
  if (review.state === 'draft' || (round?.state === 'open' && commentsOnItem(item.id) === 0)) {
    // Replace in place: same version number, new file.
    const v = one('SELECT * FROM versions WHERE item_id = ? ORDER BY number DESC LIMIT 1', item.id)!;
    // Reviewers who already opened the replaced file are told (item opens are reported by the reviewer page).
    const openedBy = new Set(all('SELECT reviewer_id FROM item_views WHERE item_id = ? AND version_id = ?', item.id, v.id).map((w) => w.reviewer_id));
    run('DELETE FROM versions WHERE id = ?', v.id);
    const id = insertVersion(item.id, u.stored!, v.round_number);
    run('UPDATE versions SET number = ? WHERE id = ?', v.number, id);
    if (review.state !== 'draft')
      for (const r of activeReviewers(review.id))
        if (openedBy.has(r.id))
          notify({ reviewId: review.id, to: { kind: 'reviewer', id: r.id }, kind: 'replaced', text: (lang) => tr(lang, '{creator} replaced the file "{title}"', { creator: creatorOf(review.id).name, title: item.title }) });
    return { ok: true, replaced: true };
  }
  if (round?.state === 'open')
    fail(409, one("SELECT COUNT(*) n FROM comments WHERE item_id = ? AND state != 'draft'", item.id)!.n
      ? T('Someone has commented on this item, so it changes only through a new version')
      : T('Someone is commenting on this item'));
  if (itemApprovedBefore(item.id, (round?.number ?? 0) + 1)) fail(409, 'This item is approved. Use "Upload final file" for small fixes');
  // Next version, waiting to be sent.
  run('DELETE FROM versions WHERE item_id = ? AND round_number IS NULL', item.id);
  insertVersion(item.id, u.stored!, null);
  return { ok: true, pending: true };
});

app.delete('/api/items/:id/pending-version', async (req) => {
  const { item } = ownItem(req, (req.params as any).id);
  run('DELETE FROM versions WHERE item_id = ? AND round_number IS NULL AND number > 1', item.id);
  return { ok: true };
});

app.post('/api/items/:id/final', async (req) => {
  const { item, review } = ownItem(req, (req.params as any).id);
  if (review.state === 'archived') fail(409, 'This review is archived');
  const d = latestDecision(item.id);
  if (d?.decision !== 'small_fixes' || currentRound(review.id)?.state !== 'closed' && d.round_number === currentRound(review.id)?.number)
    fail(409, 'A final file is for items approved with small fixes, after the round closes');
  const [u] = await readUploads(req, review.creator_id);
  if (!u?.stored) fail(400, u?.error ?? T('Choose a file'));
  const vid = insertVersion(item.id, u.stored!, currentRound(review.id)!.number);
  insert('INSERT INTO final_files (item_id, version_id, created_at) VALUES (?,?,?)', item.id, vid, now());
  const approver = approverOf(review.id);
  if (approver) notify({ reviewId: review.id, to: { kind: 'reviewer', id: approver.id }, kind: 'final_file', text: (lang) => tr(lang, 'Final file ready for "{title}". Compare it with the earlier version.', { title: item.title }) });
  maybeComplete(review.id);
  return { ok: true };
});

/* ---------- Reviewers ---------- */

app.post('/api/reviews/:id/reviewers', async (req) => {
  const { review } = ownReview(req, (req.params as any).id);
  const { name, contact, backupEmail, lang } = req.body as any;
  if (!str(name).trim()) fail(400, 'Add a name');
  if (str(backupEmail).trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(str(backupEmail).trim())) fail(400, 'The backup email address looks wrong');
  if (!str(contact).trim() || !(/@/.test(contact) || /^\+?[\d\s()-]{7,}$/.test(contact))) fail(400, 'Add an email address or a phone number');
  if (str(name).trim().length > 120 || str(contact).trim().length > 200) fail(400, 'That name or contact is too long');
  // Every WhatsApp reviewer also has an email backup, which takes over automatically.
  if (!/@/.test(contact) && !str(backupEmail).trim()) fail(400, "Add a backup email: it's used if WhatsApp fails");
  notCreator(review, contact);
  if (['archived', 'completed'].includes(review.state)) fail(409, 'This review is closed');
  const active = activeReviewers(review.id);
  // One personal link per person: the same contact can't be added twice.
  if (active.some((r) => String(r.contact).trim().toLowerCase() === str(contact).trim().toLowerCase())) fail(409, 'That contact is already a reviewer on this review');
  if (active.length >= LIMITS.reviewersPerReview) fail(409, 'A review can have up to {n} reviewers', { n: LIMITS.reviewersPerReview });
  const role = active.some((r) => r.role === 'approver') ? 'reviewer' : 'approver';
  const pos = (one('SELECT MAX(position) n FROM reviewers WHERE review_id = ?', review.id)!.n ?? 0) + 1;
  const id = insert('INSERT INTO reviewers (review_id, name, contact, role, token, position, created_at) VALUES (?,?,?,?,?,?,?)',
    review.id, str(name).trim(), str(contact).trim(), role, token(), pos, now());
  run('UPDATE reviewers SET backup_email = ?, lang = ? WHERE id = ?', str(backupEmail).trim() || null, LANGS.includes(lang) ? lang : null, id);
  if (review.state === 'active') {
    const r = one('SELECT * FROM reviewers WHERE id = ?', id)!;
    notify({ reviewId: review.id, to: { kind: 'reviewer', id }, kind: 'added', text: (lang) => tr(lang, '{creator} added you to this review.', { creator: creatorOf(review.id).name }), link: reviewerLink(r.token), message: true });
  }
  return { id };
});

/** The creator can never be a reviewer of their own review. */
function notCreator(review: any, contact: unknown) {
  if (str(contact).trim().toLowerCase() === String(creatorOf(review.id).email ?? '').toLowerCase())
    fail(400, "That's your own email address: you can't be a reviewer of your own review");
}

/** Role changes are recorded in the creator's activity (in-app). */
function noteApproverChange(review: any, from: string | null | undefined, to: string) {
  notify({
    reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'role_change',
    text: (lang) => from ? tr(lang, 'Approver changed: {from} → {to}', { from, to }) : tr(lang, '{name} is now the Approver', { name: to }),
  });
}

function ownReviewer(req: FastifyRequest, id: any) {
  const r = one('SELECT * FROM reviewers WHERE id = ?', num(id));
  if (!r) fail(404, 'Reviewer not found');
  const { review, creator } = ownReview(req, r!.review_id);
  return { reviewer: r!, review, creator };
}

app.patch('/api/reviewers/:id', async (req) => {
  const { reviewer, review, creator } = ownReviewer(req, (req.params as any).id);
  const { name, contact, role, backupEmail, lang } = req.body as any;
  if (str(name).trim()) run('UPDATE reviewers SET name = ? WHERE id = ?', str(name).trim(), reviewer.id);
  if (backupEmail !== undefined) {
    if (str(backupEmail).trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(str(backupEmail).trim())) fail(400, 'The backup email address looks wrong');
    run('UPDATE reviewers SET backup_email = ? WHERE id = ?', str(backupEmail).trim() || null, reviewer.id);
  }
  if (lang !== undefined && lang !== null && lang !== '' && !LANGS.includes(lang)) fail(400, 'Unknown language');
  if (lang !== undefined) run('UPDATE reviewers SET lang = ? WHERE id = ?', LANGS.includes(lang) ? lang : null, reviewer.id);
  if (str(contact).trim()) {
    notCreator(review, contact);
    if (str(contact).trim().length > 200) fail(400, 'That name or contact is too long');
    const backup = backupEmail !== undefined ? str(backupEmail).trim() : reviewer.backup_email;
    if (!/@/.test(contact) && !backup) fail(400, "Add a backup email: it's used if WhatsApp fails");
    run('UPDATE reviewers SET contact = ? WHERE id = ?', str(contact).trim(), reviewer.id);
  }
  if (role === 'approver' && reviewer.role !== 'approver') {
    if (reviewer.removed_at) fail(409, '{name} was removed from this review', { name: reviewer.name });
    const old = approverOf(review.id);
    tx(() => {
      run("UPDATE reviewers SET role = 'reviewer' WHERE review_id = ? AND role = 'approver'", review.id);
      run("UPDATE reviewers SET role = 'approver' WHERE id = ?", reviewer.id);
    });
    if (review.state !== 'draft') {
      notify({ reviewId: review.id, to: { kind: 'reviewer', id: reviewer.id }, kind: 'made_approver', text: (lang) => tr(lang, '{creator} made you the Approver. You decide on each item.', { creator: creator.name }), link: reviewerLink(reviewer.token), message: true });
      if (old) notify({ reviewId: review.id, to: { kind: 'reviewer', id: old.id }, kind: 'approver_changed', text: (lang) => tr(lang, '{creator} made {name} the Approver. Your earlier decisions stay recorded.', { creator: creator.name, name: reviewer.name }) });
      noteApproverChange(review, old?.name, reviewer.name);
    }
  }
  return { ok: true };
});

app.delete('/api/reviewers/:id', async (req) => {
  const { reviewer, review } = ownReviewer(req, (req.params as any).id);
  const { keepUnsent = true, newApproverId } = (req.body ?? {}) as any;
  if (reviewer.role === 'approver' && review.state !== 'draft') {
    const next = one('SELECT * FROM reviewers WHERE id = ? AND review_id = ? AND removed_at IS NULL', Number(newApproverId), review.id);
    if (!next || next.id === reviewer.id) fail(400, 'Pick a new Approver first');
    run("UPDATE reviewers SET role = 'approver' WHERE id = ?", next!.id);
    notify({ reviewId: review.id, to: { kind: 'reviewer', id: next!.id }, kind: 'made_approver', text: (lang) => tr(lang, 'You are now the Approver. You decide on each item.'), link: reviewerLink(next!.token), message: true });
    noteApproverChange(review, reviewer.name, next!.name);
  }
  tx(() => {
    if (review.state === 'draft') {
      run('DELETE FROM reviewers WHERE id = ?', reviewer.id);
      const first = activeReviewers(review.id)[0];
      if (first && !approverOf(review.id)) run("UPDATE reviewers SET role = 'approver' WHERE id = ?", first.id);
      return;
    }
    if (keepUnsent && currentRound(review.id)?.state === 'open')
      sendReviewerComments(reviewer.id, { automatic: true, note: `kept when ${reviewer.name} was removed` });
    for (const c of all("SELECT id FROM comments WHERE reviewer_id = ? AND state != 'sent'", reviewer.id)) deleteComment(c.id);
    run("UPDATE reviewers SET removed_at = ?, role = 'reviewer' WHERE id = ?", now(), reviewer.id);
  });
  return { ok: true };
});

app.post('/api/reviewers/:id/new-link', async (req) => {
  const { reviewer, review, creator } = ownReviewer(req, (req.params as any).id);
  if (reviewer.removed_at) fail(409, '{name} was removed from this review', { name: reviewer.name });
  if (['archived', 'completed'].includes(review.state)) fail(409, 'This review is closed');
  const t = token();
  run('INSERT OR IGNORE INTO old_tokens (token, reviewer_id, replaced_at) VALUES (?,?,?)', reviewer.token, reviewer.id, now());
  run('UPDATE reviewers SET token = ? WHERE id = ?', t, reviewer.id);
  if (review.state !== 'draft')
    notify({ reviewId: review.id, to: { kind: 'reviewer', id: reviewer.id }, kind: 'new_link', text: (lang) => tr(lang, '{creator} sent you a new personal link. The old one no longer works.', { creator: creator.name }), link: reviewerLink(t), message: true });
  return { link: `/r/${t}` };
});

/* ---------- Send a review / a new version ---------- */

function validDue(dueAt: any) {
  const d = Number(dueAt);
  if (!d || d < now() + HOUR - 60e3) fail(400, 'The feedback due date must be at least 1 hour from now');
  return d;
}

app.post('/api/reviews/:id/send', async (req) => {
  const { review } = ownReview(req, (req.params as any).id);
  if (review.state !== 'draft') fail(409, 'This review was already sent');
  const due = validDue((req.body as any).dueAt);
  if (!liveItems(review.id).length) fail(400, 'Add at least one item');
  if (!activeReviewers(review.id).length) fail(400, 'Add at least one reviewer');
  if (!approverOf(review.id)) fail(400, 'Choose an Approver');
  openRound(review.id, due);
  return { ok: true };
});

app.post('/api/reviews/:id/rounds', async (req) => {
  const { review } = ownReview(req, (req.params as any).id);
  const round = currentRound(review.id);
  if (!round) fail(409, 'Send the review first');
  if (round!.state === 'open') fail(409, 'The current round is still open for feedback');
  if (review.state === 'archived') fail(409, 'This review is archived');
  const due = validDue((req.body as any).dueAt);
  const next = round!.number + 1;
  if (!roundItems(review.id, next).length) fail(409, 'Every item is approved. Add an item to start a new round');
  const t = now();
  const expected = review.v_expected_at;
  tx(() => {
    openRound(review.id, due);
    for (const c of all("SELECT c.id FROM comments c JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND c.state = 'sent' AND c.status IN ('open','not_yet','preferred_earlier','done')", review.id))
      commentEvent(c.id, 'system', 'carried over', next);
  });
  return { ok: true, late: expected ? t > expected : false };
});

/* ---------- Threads (creator) ---------- */

function commentWithReview(id: any) {
  const c = one('SELECT c.*, i.review_id FROM comments c JOIN items i ON i.id = c.item_id WHERE c.id = ?', num(id));
  if (!c) fail(404, 'Comment not found');
  return c!;
}

type Ask = { targetKind: 'creator' | 'reviewer'; targetReviewerId?: number };

/** Validates an "ask to answer" target: the creator, or an active reviewer of this same review. */
function parseAsk(raw: any, reviewId: number, author: { kind: 'creator' } | { kind: 'reviewer'; reviewer: any }): Ask | null {
  if (raw == null || raw === false) return null;
  if (typeof raw !== 'object') fail(400, 'Invalid question target');
  if (raw.targetKind === 'creator') {
    if (author.kind === 'creator') fail(400, "You can't ask yourself");
    return { targetKind: 'creator' };
  }
  if (raw.targetKind === 'reviewer') {
    const r = one('SELECT id FROM reviewers WHERE id = ? AND review_id = ? AND removed_at IS NULL', Number(raw.targetReviewerId), reviewId);
    if (!r) fail(400, 'That person is not on this review');
    if (author.kind === 'reviewer' && r!.id === author.reviewer.id) fail(400, "You can't ask yourself");
    return { targetKind: 'reviewer', targetReviewerId: r!.id };
  }
  return fail(400, 'Invalid question target');
}

function addReply(c: any, author: { kind: 'creator' } | { kind: 'reviewer'; reviewer: any }, rawText: unknown, rawAsk?: unknown) {
  const review = getReview(c.review_id)!;
  if (['archived', 'completed', 'deleted'].includes(review.state)) fail(409, "This review is closed. Your reply wasn't sent.");
  const text = str(rawText).trim().slice(0, 10000);
  if (!text) fail(400, 'Write a reply');
  const ask = parseAsk(rawAsk, review.id, author);
  return tx(() => {
    const t = now();
    const reviewerId = author.kind === 'reviewer' ? author.reviewer.id : null;
    const who = author.kind === 'creator' ? creatorOf(review.id).name : author.reviewer.name;
    const id = insert('INSERT INTO replies (comment_id, author_kind, reviewer_id, text, created_at) VALUES (?,?,?,?,?)', c.id, author.kind, reviewerId, text, t);
    // A reply from the person who was asked clears the question.
    const q = openQuestion(c.id);
    const item = itemTitleOf(c.id);
    // Whoever gets "answered your question" is not also told "replied on your comment".
    let answered: { kind: 'creator' | 'reviewer'; id: number } | null = null;
    if (q && ((q.target_kind === 'creator' && author.kind === 'creator') || (q.target_kind === 'reviewer' && q.target_reviewer_id === reviewerId))) {
      run('UPDATE questions SET cleared_at = ? WHERE id = ?', t, q.id);
      const askerTo = q.asker_kind === 'creator' ? { kind: 'creator' as const, id: review.creator_id } : { kind: 'reviewer' as const, id: q.asker_reviewer_id };
      answered = askerTo;
      notify({ reviewId: review.id, to: askerTo, kind: 'answer', text: (lang) => tr(lang, '{who} answered your question on comment #{n} ({item}).', { who, n: c.number, item }), message: true,
        link: askerTo.kind === 'creator' ? `${PUBLIC_URL}/reviews/${review.id}` : reviewerLink(one('SELECT token FROM reviewers WHERE id = ?', askerTo.id)!.token) });
    } else if (q && ask) {
      // A new question replaces the open one.
      run('UPDATE questions SET cleared_at = ? WHERE id = ?', t, q.id);
    }
    if (ask) {
      const qid = insert('INSERT INTO questions (comment_id, asker_kind, asker_reviewer_id, target_kind, target_reviewer_id, created_at) VALUES (?,?,?,?,?,?)',
        c.id, author.kind, reviewerId, ask.targetKind, ask.targetReviewerId ?? null, t);
      // A question to the creator on an unsent comment is held until the comment is sent.
      if (!(ask.targetKind === 'creator' && c.state !== 'sent')) deliverQuestion(qid);
    } else if (author.kind === 'reviewer') {
      // Ordinary replies are in-app only.
      if (c.state === 'sent' && answered?.kind !== 'creator') notify({ reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'reply', text: (lang) => tr(lang, '{who} replied on comment #{n} ({item})', { who, n: c.number, item }) });
    } else if (c.state === 'sent' && !(answered?.kind === 'reviewer' && answered.id === c.reviewer_id)) {
      notify({ reviewId: review.id, to: { kind: 'reviewer', id: c.reviewer_id }, kind: 'reply', text: (lang) => tr(lang, '{who} replied on your comment #{n} ({item})', { who, n: c.number, item }) });
    }
    return id;
  });
}

app.post('/api/comments/:id/replies', async (req) => {
  const c = commentWithReview((req.params as any).id);
  ownReview(req, c.review_id);
  if (c.state !== 'sent') fail(404, 'Comment not found');
  const { text, ask } = req.body as any;
  const id = addReply(c, { kind: 'creator' }, text, ask);
  return { id };
});

app.post('/api/comments/:id/clear-question', async (req) => {
  const c = commentWithReview((req.params as any).id);
  ownReview(req, c.review_id);
  const q = openQuestion(c.id);
  if (q?.asker_kind === 'creator') run('UPDATE questions SET cleared_at = ? WHERE id = ?', now(), q.id);
  return { ok: true };
});

app.post('/api/comments/:id/done', async (req) => {
  const c = commentWithReview((req.params as any).id);
  const { review, creator } = ownReview(req, c.review_id);
  if (c.state !== 'sent') fail(404, 'Comment not found');
  if (['archived', 'deleted'].includes(review.state)) fail(409, 'This review is archived');
  const { done, note } = req.body as any;
  const round = currentRound(review.id)!;
  if (done) {
    if (!['open', 'not_yet', 'preferred_earlier', 'fix_list'].includes(c.status)) fail(409, 'This comment is already closed');
    run("UPDATE comments SET status = 'done', done_note = ? WHERE id = ?", str(note).trim() || null, c.id);
    commentEvent(c.id, creator.name, `marked done${c.status === 'fix_list' ? ' (fix list)' : ''}`, round.number);
    if (str(note).trim()) insert('INSERT INTO replies (comment_id, author_kind, text, created_at) VALUES (?,?,?,?)', c.id, 'creator', str(note).trim(), now());
  } else {
    if (c.status !== 'done') fail(409, 'This comment is not marked done');
    const last = one("SELECT event, round_number FROM comment_events WHERE comment_id = ? AND event LIKE 'marked done%' ORDER BY id DESC LIMIT 1", c.id);
    // Undo is possible until the next version is sent: the mark and the undo must be in the same round.
    if (last && last.round_number != null && last.round_number !== round.number) fail(409, 'A new version was sent since; the done mark is final');
    const back = last?.event.includes('fix list') ? 'fix_list' : 'open';
    run('UPDATE comments SET status = ?, done_note = NULL WHERE id = ?', back, c.id);
    commentEvent(c.id, creator.name, 'undid done', round.number);
  }
  maybeComplete(review.id);
  return { ok: true };
});

/* ---------- Notifications ---------- */

app.post('/api/reviews/:id/notifications/read', async (req) => {
  const { review } = ownReview(req, (req.params as any).id);
  run("UPDATE notifications SET read_at = ? WHERE review_id = ? AND recipient_kind = 'creator' AND read_at IS NULL", now(), review.id);
  return { ok: true };
});

/* ======================= Reviewer (personal link) ======================= */

function reviewerFrom(req: FastifyRequest) {
  const t = (req.params as any).token;
  const r = one('SELECT * FROM reviewers WHERE token = ?', t);
  // Pages for a link that no longer works still say which review it was and who sent it.
  const about = (reviewId: number) => ({ reviewTitle: getReview(reviewId)?.title, creatorName: creatorOf(reviewId).name });
  if (!r) {
    const old = one('SELECT r.review_id FROM old_tokens o JOIN reviewers r ON r.id = o.reviewer_id WHERE o.token = ?', t);
    if (old) fail(410, 'link_replaced', undefined, about(old.review_id));
    fail(404, 'link_unknown');
  }
  if (r!.removed_at) fail(410, 'removed', undefined, about(r!.review_id));
  rememberTz(req, 'reviewers', r);
  const review = getReview(r!.review_id)!;
  if (review.state === 'deleted') fail(410, 'deleted', undefined, about(review.id));
  return { reviewer: r!, review };
}

/** Writing (comments, marks, decisions) needs an open round; threads stay open while the review is active. */
function requireOpenRound(review: any, reviewer?: any, need: 'comment' | 'decide' = 'comment') {
  if (review.state !== 'active') review.state === 'archived' ? fail(409, 'Closed by {name}', { name: creatorOf(review.id).name }) : fail(409, 'This review is complete');
  const round = currentRound(review.id);
  if (round?.state !== 'open') fail(409, 'Feedback is closed for this round. You can still reply in threads.');
  // During extra time, only the people it was given to can work.
  if (reviewer && round!.grace_until) {
    const access = roundAccess(reviewer, round);
    if (!access[need]) fail(409, 'Feedback is closed for this round. You can still reply in threads.');
  }
  return round!;
}

app.get('/api/r/:token', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  if (review.state === 'draft') fail(409, 'not_sent', undefined, { reviewTitle: review.title, creatorName: creatorOf(review.id).name });
  // A new open is recorded on another device type, or after 30 minutes on the same one.
  const last = one('SELECT at, device FROM link_opens WHERE reviewer_id = ? ORDER BY id DESC LIMIT 1', reviewer.id);
  const dev = device(req.headers['user-agent']);
  if (!last || last.device !== dev || now() - last.at > 30 * 60e3) insert('INSERT INTO link_opens (reviewer_id, at, device) VALUES (?,?,?)', reviewer.id, now(), dev);
  const payload = reviewPayload(review.id, { kind: 'reviewer', reviewer });
  const notifications = all("SELECT * FROM notifications WHERE recipient_kind = 'reviewer' AND recipient_id = ? ORDER BY id DESC LIMIT 50", reviewer.id);
  const access = roundAccess(reviewer, currentRound(review.id));
  return { ...payload, notifications, access, dateRequests: reviewer.role === 'approver' ? dateRequestPayload(review.id) : [] };
});

const MARK_TOOLS = new Set(['pen', 'box', 'arrow', 'highlight']);
const clamp01 = (n: any) => Math.min(1, Math.max(0, Number(n) || 0));

function cleanMarks(marks: any[]): any[] {
  if (!Array.isArray(marks)) return [];
  return marks.slice(0, 50).filter((m) => MARK_TOOLS.has(m?.tool)).map((m): any => {
    const points = Array.isArray(m.points) ? m.points.slice(0, 5000).filter((p: any) => Array.isArray(p)).map((p: any[]) => [clamp01(p[0]), clamp01(p[1]), clamp01(p[2] ?? 0.5)]) : [];
    let box: { x: number; y: number; w: number; h: number };
    if (points.length) {
      const xs = points.map((p: number[]) => p[0]);
      const ys = points.map((p: number[]) => p[1]);
      box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    } else box = { x: clamp01(m.box?.x), y: clamp01(m.box?.y), w: clamp01(m.box?.w), h: clamp01(m.box?.h) };
    const out: any = { tool: m.tool, box };
    if (m.tool === 'pen') out.points = points;
    if (m.tool === 'arrow') { out.start = [clamp01(m.start?.[0]), clamp01(m.start?.[1])]; out.end = [clamp01(m.end?.[0]), clamp01(m.end?.[1])]; }
    if (m.tool === 'highlight') {
      const rects = Array.isArray(m.rects) ? m.rects.slice(0, 300).map((r: any) => ({ x: clamp01(r?.x), y: clamp01(r?.y), w: clamp01(r?.w), h: clamp01(r?.h) })) : [];
      if (!rects.length) return null;
      Object.assign(out, {
        page: Math.max(1, Math.floor(Number(m.page)) || 1), rects,
        range: Array.isArray(m.range) ? [Math.max(0, Math.floor(Number(m.range[0])) || 0), Math.max(0, Math.floor(Number(m.range[1])) || 0)] : null,
        text: str(m.text).slice(0, 5000), before: str(m.before).slice(0, 500), after: str(m.after).slice(0, 500),
      });
    }
    return out;
  }).filter(Boolean);
}

function ownComment(reviewer: any, id: any) {
  const c = one('SELECT * FROM comments WHERE id = ? AND reviewer_id = ?', num(id), reviewer.id);
  if (!c) fail(404, 'Comment not found');
  return c!;
}

/** Where a new comment may go: an item of this review, in this round, not approved, under the comment limit. */
function draftTarget(review: any, round: any, itemId: unknown, page: unknown) {
  const item = one('SELECT * FROM items WHERE id = ? AND review_id = ? AND removed_at IS NULL', num(itemId), review.id);
  if (!item) fail(404, 'Item not found');
  if (itemApprovedBefore(item!.id, round.number)) fail(409, 'This item is approved');
  const v = one('SELECT * FROM versions WHERE item_id = ? AND round_number IS NOT NULL ORDER BY number DESC LIMIT 1', item!.id);
  if (!v) fail(409, 'This item is not in this round yet');
  const count = one('SELECT COUNT(*) n FROM comments WHERE item_id = ? AND round_number = ?', item!.id, round.number)!.n;
  if (count >= LIMITS.commentsPerItemPerRound) fail(409, 'This item has reached 500 comments in this round');
  return { item: item!, v: v!, page: Math.max(1, Math.min(Math.floor(Number(page)) || 1, v!.page_count)) };
}

/** Autosaved draft of the open comment. */
app.put('/api/r/:token/comments/draft', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  const round = requireOpenRound(review, reviewer);
  const { id, itemId, page = 1, text = '', marks = [], general = false } = req.body as any;
  // Nothing a person wrote is silently cut: too long is refused so they can shorten it themselves.
  if (str(text).length > MAX_TEXT) fail(400, 'Keep the comment under {n} characters', { n: MAX_TEXT });
  const marksClean = cleanMarks(marks);
  const t = now();
  if (id) {
    const c = ownComment(reviewer, id);
    if (c.state === 'sent') fail(409, 'Sent comments can\'t be changed');
    const newText = str(text).slice(0, 10000);
    const newMarks = JSON.stringify(marksClean);
    const changed = newText !== c.text || newMarks !== c.marks_json || (general ? 1 : 0) !== c.general;
    if (!changed) return { id: c.id };
    // "edited" only when the content changed after co-reviewers could see it.
    const visible = c.state === 'saved' && c.visible_since;
    run('UPDATE comments SET text = ?, marks_json = ?, general = ?, updated_at = ?, edited = ? WHERE id = ?',
      newText, newMarks, general ? 1 : 0, t, visible ? 1 : c.edited, c.id);
    return { id: c.id };
  }
  const target = draftTarget(review, round, itemId, page);
  const newId = insert(
    'INSERT INTO comments (item_id, reviewer_id, version_id, page, round_number, text, marks_json, general, state, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    target.item.id, reviewer.id, target.v.id, target.page, round.number, str(text).slice(0, 10000),
    JSON.stringify(marksClean), general ? 1 : 0, 'draft', t, t,
  );
  return { id: newId };
});

/** Save: the comment gets its permanent number and its crop, and becomes visible to co-reviewers. */
app.post('/api/r/:token/comments/:id/save', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  requireOpenRound(review, reviewer);
  const c = ownComment(reviewer, (req.params as any).id);
  if (c.state === 'sent') fail(409, 'Already sent');
  if (!hasContent(c)) fail(400, 'Add a mark or some words first');
  const marks = JSON.parse(c.marks_json);
  const box = c.general || !marks.length ? { x: 0, y: 0, w: 1, h: 1 } : unionBox(marks)!;
  const v = one('SELECT * FROM versions WHERE id = ?', c.version_id)!;
  let crop: string | null = c.crop_file;
  // Images and PDFs both get a crop (PDF: the padded box rendered from the page, see crops.ts).
  if (!c.general && marks.length && (c.box_json !== JSON.stringify(box) || !crop)) {
    try { crop = await cutCrop(v, c.page, box); } catch (e) { console.error('crop failed', e); }
  }
  const number = c.number ?? nextNumber(c.item_id);
  run("UPDATE comments SET state = 'saved', number = ?, box_json = ?, general = ?, crop_file = ?, visible_since = COALESCE(visible_since, ?), updated_at = ? WHERE id = ?",
    number, JSON.stringify(box), c.general || !marks.length ? 1 : 0, crop, now(), now(), c.id);
  return { id: c.id, number };
});

app.delete('/api/r/:token/comments/:id', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  if (review.state !== 'active') fail(409, 'This review is closed');
  const c = ownComment(reviewer, (req.params as any).id);
  if (c.state === 'sent') fail(409, "Sent comments can't be deleted");
  const other = one('SELECT r.name FROM replies p LEFT JOIN reviewers r ON r.id = p.reviewer_id WHERE p.comment_id = ? AND (p.reviewer_id IS NULL OR p.reviewer_id != ?) LIMIT 1', c.id, reviewer.id);
  if (other) other.name ? fail(409, "Can't delete: {name} replied. You can still edit it.", { name: other.name }) : fail(409, "Can't delete: someone replied. You can still edit it.");
  tx(() => deleteComment(c.id, { keepClips: true }));
  return { ok: true };
});

/** Restore a discarded comment (the 5-second Undo). */
app.post('/api/r/:token/comments/restore', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  const round = requireOpenRound(review, reviewer);
  const c = req.body as any;
  const target = draftTarget(review, round, c.itemId, c.page);
  const t = now();
  const id = insert(
    'INSERT INTO comments (item_id, reviewer_id, version_id, page, round_number, text, marks_json, general, state, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    target.item.id, reviewer.id, target.v.id, target.page, round.number, str(c.text).slice(0, 10000), JSON.stringify(cleanMarks(c.marks)), c.general ? 1 : 0, 'draft', t, t,
  );
  // Recordings come back with the comment.
  for (const kid of Array.isArray(c.clipIds) ? c.clipIds.slice(0, 50) : [])
    run('UPDATE clips SET comment_id = ? WHERE id = ? AND reviewer_id = ? AND comment_id IS NULL', id, Number(kid), reviewer.id);
  return { id };
});

/* ---------- Voice clips ---------- */

app.post('/api/r/:token/comments/:id/clips', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  if (review.state !== 'active') fail(409, 'This review is closed');
  const c = ownComment(reviewer, (req.params as any).id);
  const fields: Record<string, string> = {};
  let buf: Buffer | null = null;
  for await (const part of req.parts()) {
    if (part.type === 'file') buf = await part.toBuffer();
    else fields[part.fieldname] = String(part.value);
  }
  if (!buf) fail(400, 'No recording received');
  const clientId = str(fields.clientId).slice(0, 80) || null;
  if (clientId) {
    const existing = one('SELECT * FROM clips WHERE reviewer_id = ? AND client_id = ?', reviewer.id, clientId);
    if (existing) return clipOut(existing); // already uploaded: the device can forget it
  }
  const recordedAt = Number(fields.recordedAt) || now();
  // A clip recorded before its comment was sent (or locked) may still arrive afterwards: it follows.
  if (c.state === 'sent' && !(c.sent_at && recordedAt <= c.sent_at + 60e3)) fail(409, "Sent comments can't be changed");
  if (c.state !== 'sent') requireOpenRound(review, reviewer);
  const duration = Math.min(MAX_CLIP_MS, Math.max(0, Number(fields.durationMs) || 0));
  let file: string;
  try { file = storeClip(buf!); } catch (e: any) { return fail(400, e.message); }
  const id = insert('INSERT INTO clips (comment_id, reviewer_id, client_id, file, size, duration_ms, created_at) VALUES (?,?,?,?,?,?,?)',
    c.id, reviewer.id, clientId, file, buf!.length, duration, recordedAt);
  runTranscriptions().catch((e) => console.error('[transcribe]', e));
  return clipOut(one('SELECT * FROM clips WHERE id = ?', id));
});

function ownClip(reviewer: any, id: any) {
  const k = one('SELECT k.*, c.state comment_state FROM clips k JOIN comments c ON c.id = k.comment_id WHERE k.id = ? AND k.reviewer_id = ?', num(id), reviewer.id);
  if (!k) fail(404, 'Recording not found');
  if (k!.comment_state === 'sent') fail(409, 'Sent recordings are locked. To remove data, ask the creator');
  return k!;
}

app.patch('/api/r/:token/clips/:id', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  if (review.state !== 'active') fail(409, 'This review is closed');
  const k = ownClip(reviewer, (req.params as any).id);
  run("UPDATE clips SET transcript = ?, transcript_state = 'done' WHERE id = ?", str((req.body as any).transcript).slice(0, 20000), k.id);
  return { ok: true };
});

app.delete('/api/r/:token/clips/:id', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  if (review.state !== 'active') fail(409, 'This review is closed');
  const k = ownClip(reviewer, (req.params as any).id);
  try { rmSync(path.join(FILES_DIR, k.file), { force: true }); } catch { /* gone */ }
  run('DELETE FROM clips WHERE id = ?', k.id);
  return { ok: true };
});

app.post('/api/r/:token/send', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  const round = requireOpenRound(review, reviewer);
  const sentBefore = one('SELECT COUNT(*) n FROM reviewer_sends WHERE reviewer_id = ? AND round_id = ?', reviewer.id, round.id)!.n > 0;
  const titles = all(
    "SELECT i.title FROM items i WHERE i.id IN (SELECT item_id FROM comments WHERE reviewer_id = ? AND state = 'saved') ORDER BY i.position, i.id", reviewer.id,
  ).map((i) => i.title as string);
  const n = sendReviewerComments(reviewer.id);
  const everyone = activeReviewers(review.id).every((r) => one('SELECT COUNT(*) n FROM reviewer_sends WHERE reviewer_id = ? AND round_id = ?', r.id, round.id)!.n > 0);
  const name = reviewer.name;
  notify({
    reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'sent',
    text: (lang) => {
      // Blueprint, "Notifications": who, which items, how many comments ("Marta sent 3 comments on Logo, Poster").
      const items = itemNames(lang, titles);
      const text = sentBefore
        ? trn(lang, n, '{name} sent {n} more comment on {items}', '{name} sent {n} more comments on {items}', { name, items })
        : n === 0
          ? tr(lang, '{name} sent "No changes from me"', { name })
          : trn(lang, n, '{name} sent {n} comment on {items}', '{name} sent {n} comments on {items}', { name, items });
      return everyone && !sentBefore ? `${text}. ${tr(lang, 'All reviewers sent, waiting on Approver decisions.')}` : text;
    },
    link: `${PUBLIC_URL}/reviews/${review.id}`, message: true,
  });
  run('UPDATE reviews SET updated_at = ? WHERE id = ?', now(), review.id);
  maybeEndGrace(review.id);
  return { sent: n, at: now() };
});

app.post('/api/r/:token/comments/:id/replies', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  const c = commentWithReview((req.params as any).id);
  if (c.review_id !== review.id) fail(404, 'Comment not found');
  if (c.state === 'draft') fail(404, 'Comment not found');
  const { text, ask } = req.body as any;
  const id = addReply(c, { kind: 'reviewer', reviewer }, text, ask);
  return { id };
});

app.post('/api/r/:token/comments/:id/clear-question', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  const c = commentWithReview((req.params as any).id);
  if (c.review_id !== review.id || c.state === 'draft') fail(404, 'Comment not found');
  const q = openQuestion(c.id);
  if (!q) return { ok: true };
  if (!(q.asker_kind === 'reviewer' && q.asker_reviewer_id === reviewer.id)) fail(403, 'Only the person who asked can clear the question');
  run('UPDATE questions SET cleared_at = ? WHERE id = ?', now(), q.id);
  return { ok: true };
});

/** Response to a comment the creator marked done: Fixed / Not yet / I preferred the earlier version. */
app.post('/api/r/:token/comments/:id/check', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  const round = requireOpenRound(review);
  const c = commentWithReview((req.params as any).id);
  if (c.review_id !== review.id || c.state !== 'sent') fail(404, 'Comment not found');
  // The author responds; the Approver can respond for a removed author and override any response.
  if (c.reviewer_id !== reviewer.id && reviewer.role !== 'approver') fail(403, 'Only the comment author or the Approver can respond');
  const { result } = req.body as any;
  const map: Record<string, string> = { fixed: 'fixed', not_yet: 'not_yet', preferred_earlier: 'preferred_earlier' };
  if (!map[result]) fail(400, 'Invalid response');
  if (!['done', 'fixed', 'not_yet', 'preferred_earlier'].includes(c.status)) fail(409, 'This comment is not waiting for a check');
  run('UPDATE comments SET status = ? WHERE id = ?', map[result], c.id);
  commentEvent(c.id, reviewer.name, { fixed: 'confirmed fixed', not_yet: 'not yet', preferred_earlier: 'preferred the earlier version' }[result as string]!, round.number);
  return { ok: true };
});

app.post('/api/r/:token/comments/:id/skip', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  if (reviewer.role !== 'approver') fail(403, 'Only the Approver can skip a change');
  const c = commentWithReview((req.params as any).id);
  if (c.review_id !== review.id || c.state === 'draft') fail(404, 'Comment not found');
  if (c.state !== 'sent') fail(409, 'Only sent comments can be skipped');
  if (review.state !== 'active') fail(409, 'This review is closed');
  const { undo } = req.body as any;
  const round = currentRound(review.id)!;
  if (undo) {
    if (c.status !== 'skipped') fail(409, 'Not skipped');
    // Undo is possible until the next version is sent: the skip and the undo must be in the same round.
    const skippedIn = one("SELECT round_number FROM comment_events WHERE comment_id = ? AND event LIKE 'Skipped%' ORDER BY id DESC LIMIT 1", c.id);
    if (skippedIn && skippedIn.round_number !== round.number) fail(409, 'A new version was sent since; the skip is final');
    run('UPDATE comments SET status = COALESCE(prev_status, ?), prev_status = NULL WHERE id = ?', 'open', c.id);
    commentEvent(c.id, reviewer.name, 'undid skip', round.number);
  } else {
    if (!['open', 'not_yet', 'preferred_earlier', 'fix_list'].includes(c.status)) fail(409, 'This comment is already closed');
    run("UPDATE comments SET status = 'skipped', prev_status = ? WHERE id = ?", c.status, c.id);
    commentEvent(c.id, reviewer.name, `Skipped by ${reviewer.name}`, round.number);
    notify({ reviewId: review.id, to: { kind: 'reviewer', id: c.reviewer_id }, kind: 'skipped', text: (lang) => tr(lang, '{name} skipped your comment #{n} ({item}). You can reply in its thread.', { name: reviewer.name, n: c.number, item: itemTitleOf(c.id) }) });
  }
  return { ok: true };
});

app.post('/api/r/:token/items/:itemId/decision', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  if (reviewer.role !== 'approver') fail(403, 'Only the Approver decides');
  const round = requireOpenRound(review, reviewer, 'decide');
  const item = one('SELECT * FROM items WHERE id = ? AND review_id = ? AND removed_at IS NULL', num((req.params as any).itemId), review.id);
  if (!item) fail(404, 'Item not found');
  if (itemApprovedBefore(item!.id, round.number)) fail(409, 'This item is already approved');
  const { decision } = req.body as { decision: Decision };
  if (!['approve', 'small_fixes', 'changes'].includes(decision)) fail(400, 'Invalid decision');
  if (decision !== 'approve') {
    const open = one(
      `SELECT COUNT(*) n FROM comments WHERE item_id = ? AND ((state = 'sent' AND status IN ('open','not_yet','preferred_earlier','done')) OR (reviewer_id = ? AND state = 'saved'))`,
      item!.id, reviewer.id,
    )!.n;
    if (!open) fail(409, 'needs_comment', undefined, { needsComment: true });
  }
  insert('INSERT INTO decisions (item_id, round_number, reviewer_id, decision, created_at) VALUES (?,?,?,?,?)', item!.id, round.number, reviewer.id, decision, now());
  let sent = 0;
  if (decision !== 'approve' && !round.grace_until) sent = sendReviewerComments(reviewer.id, { itemId: item!.id });
  const decisionLabel = { approve: T('Approve'), small_fixes: T('Approve with small fixes'), changes: T('Request changes') }[decision];
  notify({
    reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'decision',
    text: (lang) => tr(lang, '{name}: "{title}" — {decision}', { name: reviewer.name, title: item!.title, decision: tr(lang, decisionLabel) })
      + (sent ? ` (${trn(lang, sent, 'with {n} comment', 'with {n} comments')})` : ''),
  });
  maybeEndGrace(review.id);
  return { ok: true, sent };
});

app.post('/api/r/:token/approve-all', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  if (reviewer.role !== 'approver') fail(403, 'Only the Approver decides');
  const round = requireOpenRound(review, reviewer, 'decide');
  const approved: string[] = [];
  for (const item of roundItems(review.id, round.number)) {
    if (!undecided(item.id, round.number)) continue;
    const open = one("SELECT COUNT(*) n FROM comments WHERE item_id = ? AND state IN ('saved','sent') AND status IN ('open','not_yet','preferred_earlier','done','fix_list')", item.id)!.n;
    if (open) continue;
    insert('INSERT INTO decisions (item_id, round_number, reviewer_id, decision, created_at) VALUES (?,?,?,?,?)', item.id, round.number, reviewer.id, 'approve', now());
    approved.push(item.title);
  }
  if (approved.length)
    notify({
      reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'decision',
      text: (lang) => trn(lang, approved.length, '{name} approved {n} item: {titles}', '{name} approved {n} items: {titles}', { name: reviewer.name, titles: joinList(lang, approved) }),
    });
  maybeEndGrace(review.id);
  return { approved };
});

app.post('/api/r/:token/close', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  if (reviewer.role !== 'approver') fail(403, 'Only the Approver closes the round');
  const round = requireOpenRound(review);
  if (round.grace_until) fail(409, 'The round closes by itself once everyone has sent and every item has a decision');
  const left = roundItems(review.id, round.number).filter((i) => undecided(i.id, round.number));
  if (left.length) fail(409, 'Decide every item first ({n} left)', { n: left.length });
  const { vExpectedAt } = (req.body ?? {}) as any;
  if (vExpectedAt) {
    if (Number(vExpectedAt) <= now()) fail(400, '"v2 expected" must be in the future');
    run('UPDATE reviews SET v_expected_at = ? WHERE id = ?', Number(vExpectedAt), review.id);
  }
  sendReviewerComments(reviewer.id, {});
  closeRound(review.id, 'approver');
  return { ok: true };
});

app.post('/api/r/:token/v-expected', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  if (reviewer.role !== 'approver') fail(403, 'Only the Approver sets this date');
  requireOpenRound(review);
  const { at } = req.body as any;
  if (at !== null && at !== undefined && !(Number.isFinite(Number(at)) && Number(at) > currentRound(review.id)!.due_at))
    fail(400, 'Pick a date after feedback closes');
  run('UPDATE reviews SET v_expected_at = ? WHERE id = ?', at == null ? null : Number(at), review.id);
  return { ok: true };
});

/**
 * The reviewer page reports each item it shows (once per reviewer, item and version), so the creator's
 * replace/remove confirmation can say who already opened it (blueprint, "Heavy actions").
 */
app.post('/api/r/:token/items/:itemId/viewed', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  const item = one('SELECT * FROM items WHERE id = ? AND review_id = ? AND removed_at IS NULL', num((req.params as any).itemId), review.id);
  if (!item) fail(404, 'Item not found');
  const asked = Number((req.body as any)?.versionId);
  const v = Number.isInteger(asked) && asked > 0
    ? one('SELECT id FROM versions WHERE id = ? AND item_id = ? AND round_number IS NOT NULL', asked, item!.id)
    : one('SELECT id FROM versions WHERE item_id = ? AND round_number IS NOT NULL ORDER BY number DESC, id DESC LIMIT 1', item!.id);
  if (!v) fail(404, 'Item not found');
  run('INSERT OR IGNORE INTO item_views (reviewer_id, item_id, version_id, at) VALUES (?,?,?,?)', reviewer.id, item!.id, v!.id, now());
  return { ok: true };
});

/** Reopen an approved item (Approver only, with a reason). */
app.post('/api/r/:token/items/:itemId/reopen', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  if (reviewer.role !== 'approver') fail(403, 'Only the Approver can reopen an item');
  if (!['active', 'completed'].includes(review.state)) fail(409, 'This review is closed');
  const item = one('SELECT * FROM items WHERE id = ? AND review_id = ? AND removed_at IS NULL', num((req.params as any).itemId), review.id);
  if (!item) fail(404, 'Item not found');
  const reason = str((req.body as any).reason).trim().slice(0, 5000);
  if (!reason) fail(400, 'Give a reason for reopening');
  const round = currentRound(review.id)!;
  const last = latestDecision(item!.id);
  if (!last || !['approve', 'small_fixes'].includes(last.decision)) fail(409, 'This item is not approved');
  const t = now();
  tx(() => {
    insert('INSERT INTO decisions (item_id, round_number, reviewer_id, decision, reason, created_at) VALUES (?,?,?,?,?,?)', item!.id, round.number, reviewer.id, 'reopened', reason, t);
    // Comments return to their earlier states.
    for (const c of all("SELECT * FROM comments WHERE item_id = ? AND state = 'sent' AND status IN ('closed_approved','fix_list')", item!.id)) {
      run('UPDATE comments SET status = COALESCE(prev_status, ?), prev_status = NULL WHERE id = ?', 'open', c.id);
      commentEvent(c.id, reviewer.name, `reopened by ${reviewer.name}`, round.number);
    }
    if (round.state !== 'open') {
      // Between rounds the item joins the next round, with the reason posted as a general comment.
      const v = one('SELECT * FROM versions WHERE item_id = ? AND round_number IS NOT NULL ORDER BY number DESC LIMIT 1', item!.id)!;
      const cid = insert(
        `INSERT INTO comments (item_id, reviewer_id, version_id, page, round_number, number, text, marks_json, box_json, general, state, status, created_at, updated_at, sent_at, visible_since)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        item!.id, reviewer.id, v.id, 1, round.number, nextNumber(item!.id), `Reopened: ${reason}`, '[]', JSON.stringify({ x: 0, y: 0, w: 1, h: 1 }), 1, 'sent', 'open', t, t, t, t,
      );
      commentEvent(cid, reviewer.name, `reopened the item`, round.number);
    }
    if (review.state === 'completed') run("UPDATE reviews SET state = 'active', updated_at = ? WHERE id = ?", t, review.id);
  });
  notify({ reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'reopened', text: (lang) => tr(lang, '{name} reopened "{title}": "{reason}"', { name: reviewer.name, title: item!.title, reason }), link: `${PUBLIC_URL}/reviews/${review.id}`, message: true });
  return { ok: true };
});

/** "Not you?": tells the creator in-app; undo withdraws the notice. */
app.post('/api/r/:token/not-me', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  if ((req.body as any).undo) {
    const n = one('SELECT * FROM not_me WHERE reviewer_id = ? AND undone_at IS NULL ORDER BY id DESC LIMIT 1', reviewer.id);
    if (n) {
      run('UPDATE not_me SET undone_at = ? WHERE id = ?', now(), n.id);
      if (n.notification_id) run('DELETE FROM notifications WHERE id = ?', n.notification_id);
    }
    return { ok: true };
  }
  const nid = notify({ reviewId: review.id, to: { kind: 'creator', id: review.creator_id }, kind: 'not_me', text: (lang) => tr(lang, "Someone opening {name}'s link says they aren't {name}. You may want to send {name} a new link.", { name: reviewer.name }) });
  insert('INSERT INTO not_me (reviewer_id, notification_id, created_at) VALUES (?,?,?)', reviewer.id, nid, now());
  return { ok: true };
});

app.post('/api/r/:token/date-requests', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  if (reviewer.role !== 'approver') fail(403, 'Only the Approver can ask to move a date');
  return { id: createDateRequest(review, { kind: 'reviewer', reviewer }, req.body) };
});
app.post('/api/r/:token/date-requests/:rid', async (req) => {
  const { reviewer, review } = reviewerFrom(req);
  if (reviewer.role !== 'approver') fail(403, 'Only the Approver can answer');
  answerDateRequest(review, { kind: 'reviewer', reviewer }, num((req.params as any).rid), req.body);
  return { ok: true };
});

app.post('/api/r/:token/notifications/read', async (req) => {
  const { reviewer } = reviewerFrom(req);
  run("UPDATE notifications SET read_at = ? WHERE recipient_kind = 'reviewer' AND recipient_id = ? AND read_at IS NULL", now(), reviewer.id);
  return { ok: true };
});

await registerMcp(app);

/* ======================= Start ======================= */

/** In tests the app is driven with app.inject(): no background jobs, no listening socket. */
const TESTING = !!process.env.VITEST;
if (!TESTING) {
  setInterval(() => {
    try { tick(); expireAudio(); purgeDetachedClips(); } catch (e) { console.error('[tick]', e); }
    ensureCrops().catch((e) => console.error('[crops]', e));
    runTranscriptions().catch((e) => console.error('[transcribe]', e));
    runTextJobs().catch((e) => console.error('[text]', e));
    runTileJobs().catch((e) => console.error('[tiles]', e));
  }, 15_000);
  startDelivery();
  const port = Number(process.env.PORT ?? 3001);
  await app.listen({ port, host: '0.0.0.0' });
  console.log(`API on http://localhost:${port}`);
} else {
  await app.ready();
}

export { app };
