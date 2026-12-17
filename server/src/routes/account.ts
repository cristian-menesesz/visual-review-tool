import type { FastifyInstance } from 'fastify';
import { all, now, run, token, tx } from '../db.js';
import { getCreatorChannels, setCreatorChannels, testChannel, unsubscribeConfirm, unsubscribePage } from '../delivery.js';
import { QUOTA_BYTES, RECOVERY_MS, storageByReview, storageUsed } from '../service.js';
import { fail } from '../errors.js';
import { reqLang } from '../http/errors.js';
import { creatorFrom } from '../http/guards.js';
import { str } from '../http/input.js';

export function registerAccount(app: FastifyInstance) {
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
}
