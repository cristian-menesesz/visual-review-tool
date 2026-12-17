/**
 * MCP (external agent): access tokens, the creator's private history of agent actions, and the /mcp endpoint.
 * The agent works only for the token's creator and sees exactly what the creator sees (sent comments only).
 * What it writes appears as the creator's own; only the creator's view shows "via {token name}".
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { all, insert, now, one, run, token, tx } from './db.js';
import { LIMITS, paddedBox, storeUpload, StoredFile, UploadError } from './files.js';
import { insertVersion, QUOTA_BYTES, quotaError, storageUsed } from './service.js';
import {
  activeReviewers, creatorOf, currentRound, dateRequestPayload, deliverQuestion, getReview, itemApprovedBefore, itemTitleOf, latestDecision,
  liveItems, maybeComplete, notify, openQuestion, openRound, PUBLIC_URL, reviewerLink, roundItems,
} from './service.js';
import { reviewPayload } from './view.js';
import { annotate, AnnotMark, Marker, Region, renderPage } from './render.js';

const HOUR = 3600e3;
const OPENISH = ['open', 'not_yet', 'preferred_earlier', 'fix_list'];
/** Reviewer colors, the same palette as the web app (by reviewer position). */
const PALETTE = ['#e5484d', '#0d74ce', '#2f9e44', '#c2410c', '#8e4ec6', '#0f8b8d', '#d6409f', '#a18072'];
const colorFor = (position: number) => PALETTE[(Math.max(1, position) - 1) % PALETTE.length];

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const str = (v: unknown) => (typeof v === 'string' ? v : '');
/** Exact time with its time zone (UTC). */
const iso = (t: number | null | undefined) => (t == null ? null : new Date(Number(t)).toISOString());

class AgentError extends Error {}
const fail = (message: string): never => { throw new AgentError(message); };

type Ctx = { creator: any; tokenId: number; tokenName: string };

/* ======================= Creator side: tokens and history ======================= */

class HttpError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}

function creatorFrom(req: FastifyRequest) {
  const sid = req.cookies.sid;
  if (!sid) throw new HttpError(401, 'Sign in to continue');
  const s = one('SELECT * FROM sessions WHERE token = ? AND expires_at > ?', sid, now());
  if (!s) throw new HttpError(401, 'Your session ended. Sign in again');
  return one('SELECT * FROM creators WHERE id = ?', s.creator_id)!;
}

const tokenOut = (t: any) => ({
  id: t.id, name: t.name, createdAt: t.created_at, lastUsedAt: t.last_used_at, expiresAt: t.expires_at, revokedAt: t.revoked_at,
  active: !t.revoked_at && (!t.expires_at || t.expires_at > now()),
});

/** Resolves a bearer token to its creator; null when unknown, revoked or expired. */
function agentFrom(req: FastifyRequest): Ctx | null {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '');
  if (!m) return null;
  const t = one('SELECT * FROM agent_tokens WHERE token_hash = ?', hash(m[1].trim()));
  if (!t || t.revoked_at || (t.expires_at && t.expires_at <= now())) return null;
  const creator = one('SELECT * FROM creators WHERE id = ?', t.creator_id);
  if (!creator || creator.deleted_at) return null;
  run('UPDATE agent_tokens SET last_used_at = ? WHERE id = ?', now(), t.id);
  return { creator, tokenId: t.id, tokenName: t.name };
}

function logAction(ctx: Ctx, reviewId: number | null, tool: string, summary: string) {
  insert('INSERT INTO agent_actions (creator_id, token_id, review_id, tool, summary, at) VALUES (?,?,?,?,?,?)',
    ctx.creator.id, ctx.tokenId, reviewId, tool, summary.slice(0, 500), now());
}

export async function registerMcp(app: FastifyInstance) {
  app.get('/api/agent/tokens', async (req) => {
    const c = creatorFrom(req);
    return all('SELECT * FROM agent_tokens WHERE creator_id = ? ORDER BY id DESC', c.id).map(tokenOut);
  });

  app.post('/api/agent/tokens', async (req, reply) => {
    const c = creatorFrom(req);
    const { name, expiresAt } = (req.body ?? {}) as any;
    const n = str(name).trim().slice(0, 80);
    if (!n) return reply.code(400).send({ error: 'Give the token a name, like "Claude Code on my laptop"' });
    let exp: number | null = null;
    if (expiresAt != null && expiresAt !== '') {
      exp = Number(expiresAt);
      if (!Number.isFinite(exp) || exp <= now()) return reply.code(400).send({ error: 'The expiry date must be in the future' });
    }
    const plain = `rvw_${token(32)}`;
    const id = insert('INSERT INTO agent_tokens (creator_id, name, token_hash, created_at, expires_at) VALUES (?,?,?,?,?)', c.id, n, hash(plain), now(), exp);
    return { ...tokenOut(one('SELECT * FROM agent_tokens WHERE id = ?', id)), token: plain };
  });

  app.post('/api/agent/tokens/:id/revoke', async (req, reply) => {
    const c = creatorFrom(req);
    const t = one('SELECT * FROM agent_tokens WHERE id = ? AND creator_id = ?', Number((req.params as any).id), c.id);
    if (!t) return reply.code(404).send({ error: 'Token not found' });
    if (!t.revoked_at) run('UPDATE agent_tokens SET revoked_at = ? WHERE id = ?', now(), t.id);
    return { ok: true };
  });

  app.get('/api/agent/actions', async (req) => {
    const c = creatorFrom(req);
    const limit = Math.min(500, Math.max(1, Number((req.query as any).limit) || 200));
    return all(
      `SELECT a.*, t.name token_name, r.title review_title FROM agent_actions a JOIN agent_tokens t ON t.id = a.token_id
       LEFT JOIN reviews r ON r.id = a.review_id WHERE a.creator_id = ? ORDER BY a.id DESC LIMIT ?`, c.id, limit,
    ).map((a) => ({ id: a.id, at: a.at, tool: a.tool, summary: a.summary, tokenId: a.token_id, tokenName: a.token_name, reviewId: a.review_id, reviewTitle: a.review_title }));
  });

  /* ---------- The MCP endpoint (Streamable HTTP, stateless) ---------- */

  const unauthorized = (reply: any) =>
    reply.code(401).header('WWW-Authenticate', 'Bearer').send({
      jsonrpc: '2.0', error: { code: -32001, message: 'Missing, revoked or expired access token. Create one in Settings → Agent access.' }, id: null,
    });

  app.post('/mcp', { bodyLimit: 300 * 1024 * 1024 }, async (req, reply) => {
    const ctx = agentFrom(req);
    if (!ctx) return unauthorized(reply);
    const server = buildServer(ctx);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.hijack();
    reply.raw.on('close', () => { void transport.close(); void server.close(); });
    try {
      await server.connect(transport);
      await transport.handleRequest(req.raw, reply.raw, req.body);
    } catch (e) {
      console.error('[mcp]', e);
      if (!reply.raw.headersSent) {
        reply.raw.writeHead(500, { 'content-type': 'application/json' });
        reply.raw.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null }));
      }
    }
  });
  const notAllowed = async (req: FastifyRequest, reply: any) => {
    if (!agentFrom(req)) return unauthorized(reply);
    return reply.code(405).header('Allow', 'POST').send({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed (stateless server: use POST)' }, id: null });
  };
  app.get('/mcp', notAllowed);
  app.delete('/mcp', notAllowed);
}

/* ======================= Shared helpers ======================= */

function ownReview(ctx: Ctx, id: number) {
  const r = getReview(Number(id));
  if (!r || r.creator_id !== ctx.creator.id || r.state === 'deleted') fail(`Review ${id} not found`);
  return r!;
}

function ownItem(ctx: Ctx, id: number) {
  const item = one('SELECT * FROM items WHERE id = ? AND removed_at IS NULL', Number(id));
  if (!item) fail(`Item ${id} not found`);
  const review = ownReview(ctx, item!.review_id);
  return { item: item!, review };
}

/** A comment the creator can see: sent, on one of their reviews. */
function ownComment(ctx: Ctx, id: number) {
  const c = one('SELECT c.*, i.review_id FROM comments c JOIN items i ON i.id = c.item_id WHERE c.id = ?', Number(id));
  if (!c || c.state !== 'sent') fail(`Comment ${id} not found`);
  const review = ownReview(ctx, c!.review_id);
  return { c: c!, review };
}

function pickVersion(itemId: number, versionNumber?: number) {
  const v = versionNumber == null
    ? one('SELECT * FROM versions WHERE item_id = ? ORDER BY (round_number IS NULL), number DESC LIMIT 1', itemId)
    : one('SELECT * FROM versions WHERE item_id = ? AND number = ?', itemId, versionNumber);
  if (!v) fail(versionNumber == null ? 'This item has no file' : `Version ${versionNumber} not found for this item`);
  return v!;
}

function checkPage(v: any, page?: number) {
  const p = page ?? 1;
  if (!Number.isInteger(p) || p < 1 || p > v.page_count) fail(`Page must be between 1 and ${v.page_count}`);
  return p;
}

const text = (obj: unknown) => ({ type: 'text' as const, text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) });
const image = (png: Buffer) => ({ type: 'image' as const, data: png.toString('base64'), mimeType: 'image/png' });

function cols(table: string) {
  return (all(`PRAGMA table_info(${table})`) as { name: string }[]).map((c) => c.name);
}

/** Transcripts, wherever they are stored (comment columns or a per-clip table), when that exists. */
function transcriptsFor(c: any) {
  const out: any[] = [];
  for (const k of Object.keys(c)) if (/transcript/i.test(k) && c[k] != null) out.push({ field: k, value: c[k] });
  for (const t of all("SELECT name FROM sqlite_master WHERE type = 'table'") as { name: string }[]) {
    if (t.name === 'comments') continue;
    const cs = cols(t.name);
    if (!cs.includes('comment_id') || !cs.some((x) => /transcript/i.test(x))) continue;
    for (const row of all(`SELECT * FROM ${t.name} WHERE comment_id = ? ORDER BY ${cs.includes('position') ? 'position, ' : ''}id`, c.id)) {
      const clip: any = { source: t.name };
      for (const [k, v] of Object.entries(row)) if (/transcript|status|duration|state/i.test(k) && v != null) clip[k] = v;
      out.push(clip);
    }
  }
  return out;
}

function reviewerColor(reviewerId: number) {
  return colorFor(one('SELECT position FROM reviewers WHERE id = ?', reviewerId)?.position ?? 1);
}

const marksOf = (c: any): any[] => { try { return JSON.parse(c.marks_json || '[]'); } catch { return []; } };
const boxOf = (c: any) => (c.box_json ? JSON.parse(c.box_json) : null);

function markSummary(m: any) {
  const out: any = { tool: m.tool, box: m.box };
  if (m.tool === 'arrow') { out.start = m.start; out.end = m.end; }
  if (m.tool === 'pen') out.points = m.points?.length ?? 0;
  if (m.tool === 'highlight') {
    for (const k of ['text', 'before', 'after', 'page', 'range']) if (m[k] != null) out[k] = m[k];
  }
  return out;
}

const statusLabel = (c: any) => ({
  open: 'Open', done: 'Marked done, waiting for the reviewer to check', fixed: 'Fixed (confirmed)', not_yet: 'Not yet fixed (reviewer says)',
  preferred_earlier: 'Reviewer preferred the earlier version', skipped: 'Skipped by the Approver', closed_approved: 'Closed: item approved',
  fix_list: 'On the fix list (approved with small fixes)',
}[c.status as string] ?? c.status);

/* ======================= Write helpers (mirroring the creator's routes) ======================= */

function commentEventVia(commentId: number, actor: string, event: string, roundNumber: number | null, via: number) {
  insert('INSERT INTO comment_events (comment_id, at, actor, event, round_number, via_token_id) VALUES (?,?,?,?,?,?)', commentId, now(), actor, event, roundNumber, via);
}

/** Creator reply, as in index.ts addReply, recording the token. */
function addCreatorReply(ctx: Ctx, c: any, rawText: string, ask: { targetReviewerId: number } | null) {
  const review = getReview(c.review_id)!;
  if (['archived', 'completed', 'deleted'].includes(review.state)) fail("This review is closed. The reply wasn't sent.");
  const body = rawText.trim().slice(0, 10000);
  if (!body) fail('Write a reply');
  if (ask) {
    const r = one('SELECT id FROM reviewers WHERE id = ? AND review_id = ? AND removed_at IS NULL', ask.targetReviewerId, review.id);
    if (!r) fail('That person is not on this review');
  }
  return tx(() => {
    const t = now();
    const who = creatorOf(review.id).name;
    const id = insert('INSERT INTO replies (comment_id, author_kind, reviewer_id, text, created_at, via_token_id) VALUES (?,?,?,?,?,?)',
      c.id, 'creator', null, body, t, ctx.tokenId);
    const q = openQuestion(c.id);
    const item = itemTitleOf(c.id);
    // Whoever gets "answered your question" is not also told "replied on your comment".
    let answeredReviewer: number | null = null;
    if (q && q.target_kind === 'creator') {
      // A reply from the person who was asked clears the question.
      run('UPDATE questions SET cleared_at = ? WHERE id = ?', t, q.id);
      const askerTo = q.asker_kind === 'creator' ? { kind: 'creator' as const, id: review.creator_id } : { kind: 'reviewer' as const, id: q.asker_reviewer_id };
      if (askerTo.kind === 'reviewer') answeredReviewer = askerTo.id;
      notify({
        reviewId: review.id, to: askerTo, kind: 'answer', text: `${who} answered your question on comment #${c.number} (${item}).`, message: true,
        link: askerTo.kind === 'creator' ? `${PUBLIC_URL}/reviews/${review.id}` : reviewerLink(one('SELECT token FROM reviewers WHERE id = ?', askerTo.id)!.token),
      });
    } else if (q && ask) {
      run('UPDATE questions SET cleared_at = ? WHERE id = ?', t, q.id);
    }
    if (ask) {
      const qid = insert('INSERT INTO questions (comment_id, asker_kind, asker_reviewer_id, target_kind, target_reviewer_id, created_at) VALUES (?,?,?,?,?,?)',
        c.id, 'creator', null, 'reviewer', ask.targetReviewerId, t);
      deliverQuestion(qid);
    } else if (answeredReviewer !== c.reviewer_id) {
      notify({ reviewId: review.id, to: { kind: 'reviewer', id: c.reviewer_id }, kind: 'reply', text: `${who} replied on your comment #${c.number} (${item})` });
    }
    return id;
  });
}

/* Versions are stored with the shared insertVersion (service.ts): text recognition and tiles start like web uploads. */

function parseDue(raw: string) {
  const d = Date.parse(raw);
  if (!Number.isFinite(d)) fail('due_at must be an ISO 8601 date and time with a time zone, e.g. 2026-12-10T17:00:00+01:00');
  if (!/(Z|[+-]\d\d:?\d\d)$/i.test(raw.trim())) fail('due_at needs a time zone (Z or an offset like +01:00) so the time is exact');
  if (d < now() + HOUR - 60e3) fail('The feedback due date must be at least 1 hour from now');
  return d;
}

async function storeFiles(creatorId: number, files: { name: string; data_base64: string }[]) {
  const stored: StoredFile[] = [];
  const errors: string[] = [];
  // The storage quota applies exactly as for uploads in the app (index.ts readUploads).
  let used = storageUsed(creatorId);
  for (const f of files) {
    const name = str(f.name).trim() || 'file';
    let buf: Buffer;
    try { buf = Buffer.from(str(f.data_base64).replace(/^data:[^,]*,/, ''), 'base64'); } catch { errors.push(`${name}: not valid base64`); continue; }
    if (used + buf.length > QUOTA_BYTES) { errors.push(`${name}: ${quotaError(creatorId, 'en')}`); continue; }
    used += buf.length;
    try {
      stored.push(await storeUpload(name, buf));
    } catch (e: any) {
      errors.push(`${name}: ${e instanceof UploadError ? e.message : "this file couldn't be read"}`);
    }
  }
  if (errors.length) fail(`Nothing was sent. Fix these files and try again:\n- ${errors.join('\n- ')}`);
  return stored;
}

const fileSchema = z.object({
  name: z.string().describe('File name, e.g. "hero-v2.png". Used as the item title for new items.'),
  data_base64: z.string().describe('The file content, base64-encoded. PNG, JPEG, WebP or PDF.'),
});

/* ======================= Tools ======================= */

function buildServer(ctx: Ctx) {
  const server = new McpServer({ name: 'review', version: '1.0.0' }, {
    instructions:
      `You work for ${ctx.creator.name} (the creator) on their design reviews. You see exactly what they see: sent comments only. ` +
      'What you write appears as the creator\'s own words to reviewers. Times are ISO 8601 in UTC. ' +
      'Before start_follow_up_round or create_review, confirm the plan (files, item matches, due date, reviewers) with the creator.',
  });
  const errorResult = (e: any) => ({ isError: true, content: [text(e instanceof AgentError ? e.message : `Error: ${e?.message ?? e}`)] });
  const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, fn: (a: z.infer<z.ZodObject<S>>) => Promise<any>, annotations?: any) =>
    server.registerTool(name, { description, inputSchema: shape, annotations } as any, (async (a: any) => {
      try { return await fn(a); } catch (e) { if (!(e instanceof AgentError)) console.error(`[mcp:${name}]`, e); return errorResult(e); }
    }) as any);
  const RO = { readOnlyHint: true, openWorldHint: false };

  /* ---------- Read ---------- */

  tool('list_reviews', 'Lists the creator\'s reviews with state, current round, open comments, questions waiting for the creator, items awaiting a decision, and dates (feedback due, v2 expected, grace end, pending date requests) as exact ISO times.', {
    include_archived: z.boolean().optional().describe('Include archived and completed reviews (default true)'),
  }, async ({ include_archived }) => {
    const rows = all("SELECT * FROM reviews WHERE creator_id = ? AND state != 'deleted' ORDER BY updated_at DESC", ctx.creator.id)
      .filter((r) => include_archived !== false || !['archived', 'completed'].includes(r.state));
    const out = rows.map((r) => {
      const round = currentRound(r.id);
      const openComments = one(`SELECT COUNT(*) n FROM comments c JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND i.removed_at IS NULL AND c.state = 'sent' AND c.status IN ('open','not_yet','preferred_earlier','fix_list')`, r.id)!.n;
      const questionsForCreator = one(`SELECT COUNT(*) n FROM questions q JOIN comments c ON c.id = q.comment_id JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND q.cleared_at IS NULL AND q.target_kind = 'creator' AND c.state = 'sent'`, r.id)!.n;
      const awaiting = round?.state === 'open' ? roundItems(r.id, round.number).filter((i) => !latestDecision(i.id, round.number)).map((i) => ({ id: i.id, title: i.title })) : [];
      let pending: any[] = [];
      try { pending = dateRequestPayload(r.id).filter((d) => d.state === 'pending').map((d) => ({ id: d.id, kind: d.kind, requestedBy: d.requesterName, currentAt: iso(d.currentAt), proposedAt: iso(d.proposedAt), reason: d.reason, expiresAt: iso(d.expiresAt) })); } catch { /* no date requests yet */ }
      return {
        id: r.id, title: r.title, state: r.state,
        currentRound: round ? { number: round.number, state: round.state, feedbackDueAt: iso(round.due_at), openedAt: iso(round.opened_at), closedAt: iso(round.closed_at), graceEndsAt: round.state === 'open' ? iso(round.grace_until) : null } : null,
        nextVersionExpectedAt: iso(r.v_expected_at), draftDueAt: r.state === 'draft' ? iso(r.draft_due_at) : null,
        items: liveItems(r.id).length, openComments, questionsForCreator, itemsAwaitingDecision: awaiting, pendingDateRequests: pending,
        updatedAt: iso(r.updated_at),
      };
    });
    return { content: [text({ timeZone: 'UTC', now: iso(now()), reviews: out })] };
  }, RO);

  tool('get_review', 'One review: items (with decision, done, version), reviewers (name, role, status), dates and round records.', {
    review_id: z.number().int(),
  }, async ({ review_id }) => {
    const review = ownReview(ctx, review_id);
    const p = reviewPayload(review.id, { kind: 'creator', creatorId: ctx.creator.id });
    const round = currentRound(review.id);
    let pending: any[] = [];
    try { pending = dateRequestPayload(review.id).map((d) => ({ ...d, currentAt: iso(d.currentAt), proposedAt: iso(d.proposedAt), createdAt: iso(d.createdAt), answeredAt: iso(d.answeredAt), expiresAt: iso(d.expiresAt) })); } catch { /* none */ }
    return {
      content: [text({
        id: review.id, title: review.title, state: review.state, createdAt: iso(review.created_at),
        dates: {
          feedbackDueAt: iso(round?.due_at), graceEndsAt: round?.state === 'open' ? iso(round?.grace_until) : null,
          nextVersionExpectedAt: iso(review.v_expected_at), draftDueAt: review.state === 'draft' ? iso(review.draft_due_at) : null,
          dateRequests: pending,
        },
        currentRound: p.round ? { number: p.round.number, state: p.round.state } : null,
        items: p.items.map((i: any) => {
          const sentVersions = i.versions.filter((v: any) => v.roundNumber != null);
          const pendingV = i.versions.find((v: any) => v.roundNumber == null && v.number > 1);
          return {
            id: i.id, title: i.title, inCurrentRound: i.inRound, currentDecision: i.currentDecision, done: i.done,
            latestVersion: sentVersions.at(-1)?.number ?? null, pendingVersion: pendingV?.number ?? null,
            kind: i.versions.at(-1)?.kind, pages: i.versions.at(-1)?.pageCount,
            comments: i.comments.length, openComments: i.comments.filter((c: any) => OPENISH.includes(c.status)).length,
            decisions: i.decisions.map((d: any) => ({ round: d.round, decision: d.decision, by: d.by, reason: d.reason, at: iso(d.at) })),
            finalVersion: i.finalVersionNumber,
          };
        }),
        reviewers: p.reviewers.map((r: any) => ({ id: r.id, name: r.name, role: r.role, removed: r.removed, contact: r.contact, status: r.status, lastSentAt: iso(r.lastSentAt) })),
        rounds: p.rounds.map((r: any) => ({ number: r.number, state: r.state, feedbackDueAt: iso(r.dueAt), openedAt: iso(r.openedAt), closedAt: iso(r.closedAt), closeReason: r.closeReason, record: r.record })),
      })],
    };
  }, RO);

  tool('get_item', 'One item: its versions, file type, dimensions and page count.', {
    item_id: z.number().int(),
  }, async ({ item_id }) => {
    const { item, review } = ownItem(ctx, item_id);
    const versions = all('SELECT * FROM versions WHERE item_id = ? ORDER BY number', item.id).map((v) => ({
      number: v.number, kind: v.kind, originalName: v.original_name, mime: v.mime, bytes: v.size,
      width: v.width, height: v.height, units: v.kind === 'pdf' ? 'PDF points (page 1)' : 'pixels', pageCount: v.page_count,
      pages: v.pages_json ? JSON.parse(v.pages_json) : null, sentInRound: v.round_number, waitingToBeSent: v.round_number == null,
      isFinalFile: !!one('SELECT id FROM final_files WHERE version_id = ?', v.id), createdAt: iso(v.created_at),
    }));
    const counts = all("SELECT v.number, COUNT(c.id) n FROM comments c JOIN versions v ON v.id = c.version_id WHERE c.item_id = ? AND c.state = 'sent' GROUP BY v.number", item.id);
    return { content: [text({ id: item.id, reviewId: review.id, title: item.title, versions, sentCommentsByVersion: counts })] };
  }, RO);

  tool('get_item_image', 'The full item page as a PNG: clean, or annotated with every sent comment\'s marks drawn in the reviewer\'s color and numbered.', {
    item_id: z.number().int(),
    version: z.number().int().optional().describe('Version number (default: the latest)'),
    page: z.number().int().optional().describe('Page number for PDFs (default 1)'),
    annotated: z.boolean().optional().describe('Draw marks and comment numbers (default true)'),
    max_size: z.number().int().optional().describe('Longest side in pixels (default 2400, up to 6000)'),
  }, async ({ item_id, version, page, annotated, max_size }) => {
    const { item } = ownItem(ctx, item_id);
    const v = pickVersion(item.id, version);
    const p = checkPage(v, page);
    const maxSide = Math.min(6000, Math.max(200, max_size ?? 2400));
    let png = await renderPage(v, p, { maxSide, ...(v.kind === 'pdf' ? { scale: Math.min(4, maxSide / Math.max(...pageSize(v, p))) } : {}) });
    const comments = all("SELECT * FROM comments WHERE item_id = ? AND version_id = ? AND page = ? AND state = 'sent' ORDER BY number", item.id, v.id, p);
    const legend = comments.map((c) => ({
      number: c.number, commentId: c.id, by: one('SELECT name FROM reviewers WHERE id = ?', c.reviewer_id)?.name,
      general: !!c.general, marks: marksOf(c).map((m) => m.tool), status: c.status, text: c.text.slice(0, 140),
    }));
    if (annotated !== false) {
      const marks: AnnotMark[] = [];
      const markers: Marker[] = [];
      for (const c of comments) {
        const color = reviewerColor(c.reviewer_id);
        const ms = marksOf(c);
        for (const m of ms) marks.push({ ...m, color });
        const b = c.general ? null : (ms[0]?.box ?? boxOf(c));
        if (b) markers.push({ n: c.number, x: b.x, y: b.y, color });
      }
      png = await annotate(png, marks, markers);
    }
    return {
      content: [
        text({ item: item.title, version: v.number, page: p, pageCount: v.page_count, annotated: annotated !== false, comments: legend, note: 'General (whole-item) comments have no marks on the image.' }),
        image(png),
      ],
    };
  }, RO);

  tool('list_comments', 'Comment summaries in a review (sent comments only), filterable by item, version, status or open question.', {
    review_id: z.number().int(),
    item_id: z.number().int().optional(),
    version: z.number().int().optional().describe('Only comments made on this version number'),
    status: z.string().optional().describe('open (still to do: open, not_yet, preferred_earlier, fix_list), or one exact status: open | done | fixed | not_yet | preferred_earlier | skipped | closed_approved | fix_list'),
    open_question: z.boolean().optional().describe('true: only comments with an open "needs an answer" question'),
    reviewer: z.string().optional().describe('Only comments by this reviewer (name, case-insensitive)'),
  }, async ({ review_id, item_id, version, status, open_question, reviewer }) => {
    const review = ownReview(ctx, review_id);
    const p = reviewPayload(review.id, { kind: 'creator', creatorId: ctx.creator.id });
    const out: any[] = [];
    for (const item of p.items as any[]) {
      if (item_id != null && item.id !== item_id) continue;
      const vnum = new Map(item.versions.map((v: any) => [v.id, v.number]));
      for (const c of item.comments) {
        if (version != null && vnum.get(c.versionId) !== version) continue;
        if (status === 'open' ? !OPENISH.includes(c.status) : status && c.status !== status) continue;
        if (open_question != null && !!c.question !== open_question) continue;
        if (reviewer && c.author.toLowerCase() !== reviewer.toLowerCase()) continue;
        out.push({
          id: c.id, number: c.number, itemId: item.id, item: item.title, version: vnum.get(c.versionId), page: c.page, round: c.round,
          by: c.author, status: c.status, statusLabel: statusLabel(c), general: c.general, marks: c.marks.map((m: any) => m.tool),
          text: c.text.length > 240 ? c.text.slice(0, 240) + '…' : c.text, replies: c.replies.length,
          question: c.question ? (c.question.targetKind === 'creator' ? 'Question for you' : `Waiting for ${c.question.targetName}'s answer`) : null,
          sentAt: iso(c.sentAt),
        });
      }
    }
    return { content: [text({ review: review.title, count: out.length, comments: out })] };
  }, RO);

  tool('get_comment', 'Full detail of one comment: reviewer, version, page, the padded crop (image, marks drawn), region, marks (arrow start/end), highlighted text with surrounding words, original words and transcript, thread, status history and flags.', {
    comment_id: z.number().int(),
    include_crop: z.boolean().optional().describe('Include the crop image (default true)'),
  }, async ({ comment_id, include_crop }) => {
    const { c, review } = ownComment(ctx, comment_id);
    const p = reviewPayload(review.id, { kind: 'creator', creatorId: ctx.creator.id });
    const item = (p.items as any[]).find((i) => i.id === c.item_id);
    const co = item?.comments.find((x: any) => x.id === c.id);
    if (!co) fail(`Comment ${comment_id} not found`);
    const v = one('SELECT * FROM versions WHERE id = ?', c.version_id)!;
    const marks = marksOf(c);
    const box = boxOf(c) ?? { x: 0, y: 0, w: 1, h: 1 };
    const region: Region = c.general || !marks.length ? { x: 0, y: 0, w: 1, h: 1 } : paddedBox(box);
    const highlights = marks.filter((m) => m.tool === 'highlight').map((m) => ({
      text: m.text ?? null, before: m.before ?? null, after: m.after ?? null, page: m.page ?? c.page,
      // Highlights store their character range as `range: [start, end]` (index.ts cleanMarks).
      position: Array.isArray(m.range) && m.range.length === 2 ? { start: m.range[0], end: m.range[1] } : null,
    }));
    const detail = {
      id: c.id, number: c.number, review: { id: review.id, title: review.title }, item: { id: c.item_id, title: item.title },
      by: co.author, version: v.number, versionKind: v.kind, page: c.page, round: c.round_number,
      words: c.text, transcripts: transcriptsFor(c),
      general: !!c.general, region: c.general ? 'whole item' : box, cropRegion: region,
      marks: marks.map(markSummary), highlightedText: highlights,
      status: c.status, statusLabel: statusLabel(c), doneNote: c.done_note, skippedBy: co.skippedBy,
      flags: {
        question: co.question ? { askedBy: co.question.askerKind === 'creator' ? 'creator' : one('SELECT name FROM reviewers WHERE id = ?', co.question.askerReviewerId)?.name, waitingFor: co.question.targetKind === 'creator' ? 'creator (you)' : co.question.targetName, since: iso(co.question.at) } : null,
        edited: co.edited, historyNote: co.historyNote,
        carriedOver: co.events.some((e: any) => e.event === 'carried over'),
      },
      sentAt: iso(c.sent_at), createdAt: iso(c.created_at),
      thread: co.replies.map((r: any) => ({ by: r.authorKind === 'creator' ? `${ctx.creator.name} (creator)` : r.author, text: r.text, at: iso(r.at), via: r.via ?? null })),
      history: co.events.map((e: any) => ({ at: iso(e.at), by: e.actor, event: e.event, round: e.round_number, via: e.via ?? null })),
    };
    const content: any[] = [text(detail)];
    if (include_crop !== false) {
      const png = await renderPage(v, c.page, { region, maxSide: region.w === 1 && region.h === 1 ? 2400 : 4000 });
      content.push(image(await annotate(png, marks.map((m) => ({ ...m, color: reviewerColor(c.reviewer_id) })), [], { region })));
    }
    return { content };
  }, RO);

  tool('view_region', 'Any area of an item page at full resolution, as a PNG. Use when a crop seems cut off or you need fine detail.', {
    item_id: z.number().int(),
    version: z.number().int().optional().describe('Version number (default: the latest)'),
    page: z.number().int().optional().describe('Page number (default 1)'),
    x: z.number().min(0).max(1).describe('Left edge, fraction of the page width (0–1)'),
    y: z.number().min(0).max(1).describe('Top edge, fraction of the page height (0–1)'),
    w: z.number().min(0).max(1).describe('Width, fraction of the page width'),
    h: z.number().min(0).max(1).describe('Height, fraction of the page height'),
    annotated: z.boolean().optional().describe('Draw sent comments\' marks over it (default false)'),
  }, async ({ item_id, version, page, x, y, w, h, annotated }) => {
    const { item } = ownItem(ctx, item_id);
    const v = pickVersion(item.id, version);
    const p = checkPage(v, page);
    const region = { x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) };
    if (region.w <= 0 || region.h <= 0) fail('The area is empty: give w and h above 0, inside the page');
    let png = await renderPage(v, p, { region, maxSide: 6000 });
    if (annotated) {
      const comments = all("SELECT * FROM comments WHERE item_id = ? AND version_id = ? AND page = ? AND state = 'sent'", item.id, v.id, p);
      const marks: AnnotMark[] = [];
      const markers: Marker[] = [];
      for (const c of comments) {
        const color = reviewerColor(c.reviewer_id);
        const ms = marksOf(c);
        for (const m of ms) marks.push({ ...m, color });
        if (!c.general && ms[0]?.box) markers.push({ n: c.number, x: ms[0].box.x, y: ms[0].box.y, color });
      }
      png = await annotate(png, marks, markers, { region });
    }
    return { content: [text({ item: item.title, version: v.number, page: p, region }), image(png)] };
  }, RO);

  /* ---------- Write ---------- */

  tool('reply_to_comment', 'Replies in a comment\'s thread as the creator (reviewers see it as the creator\'s own reply). Optionally asks someone to answer, which sends them a message.', {
    comment_id: z.number().int(),
    text: z.string().describe('The reply'),
    ask_to_answer: z.boolean().optional().describe('Ask someone to answer (default false). Without ask_reviewer_id, the comment\'s author is asked.'),
    ask_reviewer_id: z.number().int().optional().describe('Reviewer id to ask instead of the author (anyone on the review, e.g. the Approver)'),
  }, async ({ comment_id, text: body, ask_to_answer, ask_reviewer_id }) => {
    const { c, review } = ownComment(ctx, comment_id);
    const ask = ask_to_answer || ask_reviewer_id != null ? { targetReviewerId: ask_reviewer_id ?? c.reviewer_id } : null;
    const id = addCreatorReply(ctx, c, body, ask);
    const target = ask ? one('SELECT name FROM reviewers WHERE id = ?', ask.targetReviewerId)?.name : null;
    logAction(ctx, review.id, 'reply_to_comment', `Replied on #${c.number}${target ? ` and asked ${target} to answer` : ''}: "${body.trim().slice(0, 120)}"`);
    return { content: [text({ ok: true, replyId: id, askedToAnswer: target ?? null })] };
  });

  tool('mark_addressed', 'Marks a comment done (addressed in the next version), with an optional note posted as the creator\'s reply. The reviewer checks it in the next round.', {
    comment_id: z.number().int(),
    note: z.string().optional().describe('Optional note, posted as a reply in the thread'),
  }, async ({ comment_id, note }) => {
    const { c, review } = ownComment(ctx, comment_id);
    if (!OPENISH.includes(c.status)) fail(`This comment is already closed (${statusLabel(c)})`);
    const round = currentRound(review.id)!;
    const n = str(note).trim().slice(0, 10000);
    tx(() => {
      run("UPDATE comments SET status = 'done', done_note = ? WHERE id = ?", n || null, c.id);
      commentEventVia(c.id, ctx.creator.name, `marked done${c.status === 'fix_list' ? ' (fix list)' : ''}`, round.number, ctx.tokenId);
      if (n) insert('INSERT INTO replies (comment_id, author_kind, text, created_at, via_token_id) VALUES (?,?,?,?,?)', c.id, 'creator', n, now(), ctx.tokenId);
    });
    maybeComplete(review.id);
    logAction(ctx, review.id, 'mark_addressed', `Marked #${c.number} done${n ? `: "${n.slice(0, 120)}"` : ''}`);
    return { content: [text({ ok: true, status: 'done' })] };
  });

  tool('start_follow_up_round', 'Sends new versions and opens the next feedback round (after the previous round closed). Each file replaces an item (item_id) or is a new item (new_item: true). If you cannot tell which file replaces which item, ask the creator first. Requires a feedback due date at least 1 hour ahead. Confirm the plan with the creator before calling.', {
    review_id: z.number().int(),
    due_at: z.string().describe('Feedback due date, ISO 8601 with time zone, at least 1 hour from now'),
    files: z.array(fileSchema.extend({
      item_id: z.number().int().nullable().optional().describe('The item this file replaces; null for a new item'),
      new_item: z.boolean().optional().describe('true: add as a new item (required when item_id is null and the review already has items)'),
    })).describe('New versions and new items'),
  }, async ({ review_id, due_at, files }) => {
    const review = ownReview(ctx, review_id);
    const round = currentRound(review.id);
    if (!round) fail('This review has not been sent yet');
    if (round!.state === 'open') fail('The current round is still open for feedback. A new version can be sent once it closes.');
    // A completed review can still get a new version that adds items, which makes it active again.
    if (['archived', 'deleted'].includes(review.state)) fail(`This review is ${review.state}`);
    const due = parseDue(due_at);
    const next = round!.number + 1;
    const items = liveItems(review.id);
    const seen = new Set<number>();
    for (const f of files) {
      if (f.item_id != null) {
        const it = items.find((i) => i.id === f.item_id);
        if (!it) fail(`${f.name}: item ${f.item_id} is not in this review`);
        if (seen.has(it!.id)) fail(`Two files replace "${it!.title}". Ask the creator which one to send.`);
        seen.add(it!.id);
        if (itemApprovedBefore(it!.id, next)) fail(`"${it!.title}" is approved. Final files are uploaded by the creator in the app.`);
      } else if (!f.new_item && items.length) {
        fail(`Which item does "${f.name}" replace? Ask the creator, then call again with item_id, or with new_item: true if it is a new item. Items: ${items.map((i) => `${i.id} "${i.title}"`).join(', ')}`);
      }
    }
    const pendingAlready = one('SELECT COUNT(*) n FROM versions v JOIN items i ON i.id = v.item_id WHERE i.review_id = ? AND i.removed_at IS NULL AND v.round_number IS NULL', review.id)!.n;
    if (!files.length && !pendingAlready) fail('Add at least one file: a new version of an item, or a new item');
    const newCount = files.filter((f) => f.item_id == null).length;
    if (items.length + newCount > LIMITS.itemsPerReview) fail(`A review can have up to ${LIMITS.itemsPerReview} items`);
    const stored = await storeFiles(ctx.creator.id, files);

    // What the reviewers will find (the same summary as the creator's send modal).
    const counts = (statuses: string) => one(`SELECT COUNT(*) n FROM comments c JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND i.removed_at IS NULL AND c.state = 'sent' AND c.status IN ${statuses}`, review.id)!.n;
    const r = tx(() => {
      // Files must be applied first so roundItems sees new items.
      files.forEach((f, idx) => {
        if (f.item_id != null) {
          run('DELETE FROM versions WHERE item_id = ? AND round_number IS NULL', f.item_id);
          insertVersion(f.item_id, stored[idx], null);
        } else {
          const pos = (one('SELECT MAX(position) n FROM items WHERE review_id = ?', review.id)!.n ?? 0) + 1;
          const itemId = insert('INSERT INTO items (review_id, title, position, created_at) VALUES (?,?,?,?)', review.id, f.name.replace(/\.[^.]+$/, '') || 'Item', pos, now());
          insertVersion(itemId, stored[idx], null);
        }
      });
      if (!roundItems(review.id, next).length) fail('Every item is approved. Add an item to start a new round');
      const summary = {
        done: counts("('done')"), open: counts("('open','not_yet','preferred_earlier','fix_list')"),
        waitingOnAnswer: one(`SELECT COUNT(*) n FROM questions q JOIN comments c ON c.id = q.comment_id JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND q.cleared_at IS NULL`, review.id)!.n,
      };
      openRound(review.id, due);
      for (const c of all("SELECT c.id FROM comments c JOIN items i ON i.id = c.item_id WHERE i.review_id = ? AND c.state = 'sent' AND c.status IN ('open','not_yet','preferred_earlier','done')", review.id))
        insert('INSERT INTO comment_events (comment_id, at, actor, event, round_number) VALUES (?,?,?,?,?)', c.id, now(), 'system', 'carried over', next);
      return summary;
    });
    const late = review.v_expected_at ? now() > review.v_expected_at : false;
    const replaced = files.filter((f) => f.item_id != null).length;
    logAction(ctx, review.id, 'start_follow_up_round',
      `Sent v${next}: ${replaced} new version${replaced === 1 ? '' : 's'}${newCount ? `, ${newCount} new item${newCount === 1 ? '' : 's'}` : ''}; feedback due ${iso(due)}`);
    return {
      content: [text({
        ok: true, round: next, feedbackDueAt: iso(due), newVersions: replaced, newItems: newCount, late,
        summary: `${r.done} done, ${r.open} open, ${r.waitingOnAnswer} waiting on an answer`,
        told: activeReviewers(review.id).map((x) => x.name),
      })],
    };
  });

  tool('create_review', 'Creates and sends a new review: files, reviewers (name, contact, role) and a required feedback due date. Exactly one reviewer is the Approver (the first one if none is marked). Each reviewer gets their personal link by message right away. Confirm with the creator before calling.', {
    title: z.string(),
    due_at: z.string().describe('Feedback due date, ISO 8601 with time zone, at least 1 hour from now'),
    files: z.array(fileSchema).min(1),
    reviewers: z.array(z.object({
      name: z.string(),
      contact: z.string().describe('Email address or phone number'),
      role: z.enum(['approver', 'reviewer']).optional(),
      backup_email: z.string().optional().describe('Required when the contact is a phone number (WhatsApp): used if WhatsApp fails'),
    })).min(1),
  }, async ({ title, due_at, files, reviewers }) => {
    const t0 = str(title).trim();
    if (!t0) fail('Give the review a title');
    const due = parseDue(due_at);
    if (files.length > LIMITS.itemsPerReview) fail(`A review can have up to ${LIMITS.itemsPerReview} items`);
    if (reviewers.length > LIMITS.reviewersPerReview) fail(`A review can have up to ${LIMITS.reviewersPerReview} reviewers`);
    for (const r of reviewers) {
      if (!r.name.trim()) fail('Every reviewer needs a name');
      if (!r.contact.trim() || !(/@/.test(r.contact) || /^\+?[\d\s()-]{7,}$/.test(r.contact))) fail(`${r.name}: add an email address or a phone number`);
      if (r.contact.trim().toLowerCase() === String(ctx.creator.email).toLowerCase()) fail('The creator can\'t be a reviewer of their own review');
      // Every WhatsApp reviewer also has an email backup, which takes over automatically.
      if (!/@/.test(r.contact) && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(r.backup_email ?? '').trim()))
        fail(`${r.name}: a phone number (WhatsApp) needs a backup_email, used if WhatsApp fails`);
    }
    const approvers = reviewers.filter((r) => r.role === 'approver');
    if (approvers.length > 1) fail('There is exactly one Approver per review. Ask the creator who decides.');
    const approverIdx = approvers.length ? reviewers.indexOf(approvers[0]) : 0;
    const stored = await storeFiles(ctx.creator.id, files);
    const id = tx(() => {
      const t = now();
      const reviewId = insert('INSERT INTO reviews (creator_id, title, state, draft_due_at, created_at, updated_at) VALUES (?,?,?,?,?,?)',
        ctx.creator.id, t0.slice(0, 200), 'draft', due, t, t);
      files.forEach((f, idx) => {
        const itemId = insert('INSERT INTO items (review_id, title, position, created_at) VALUES (?,?,?,?)', reviewId, f.name.replace(/\.[^.]+$/, '') || `Item ${idx + 1}`, idx + 1, t);
        insertVersion(itemId, stored[idx], null);
      });
      reviewers.forEach((r, idx) => {
        const rid = insert('INSERT INTO reviewers (review_id, name, contact, role, token, position, created_at) VALUES (?,?,?,?,?,?,?)',
          reviewId, r.name.trim().slice(0, 120), r.contact.trim().slice(0, 200), idx === approverIdx ? 'approver' : 'reviewer', token(), idx + 1, t);
        if (r.backup_email?.trim()) run('UPDATE reviewers SET backup_email = ? WHERE id = ?', r.backup_email.trim(), rid);
      });
      openRound(reviewId, due);
      return reviewId;
    });
    logAction(ctx, id, 'create_review', `Created and sent "${t0}": ${files.length} item${files.length === 1 ? '' : 's'}, ${reviewers.length} reviewer${reviewers.length === 1 ? '' : 's'} (Approver: ${reviewers[approverIdx].name}); feedback due ${iso(due)}`);
    return {
      content: [text({
        ok: true, reviewId: id, title: t0, feedbackDueAt: iso(due),
        items: liveItems(id).map((i) => ({ id: i.id, title: i.title })),
        reviewers: activeReviewers(id).map((r) => ({ id: r.id, name: r.name, role: r.role })),
        url: `${PUBLIC_URL}/reviews/${id}`,
      })],
    };
  });

  return server;
}

function pageSize(v: any, page: number): [number, number] {
  if (v.pages_json) {
    const p = JSON.parse(v.pages_json)[page - 1];
    if (p) return [p[0], p[1]];
  }
  return [v.width, v.height];
}
