import type { FastifyInstance } from 'fastify';
import { all, insert, now, one, run, token } from '../db.js';
import { enqueueEmail } from '../delivery.js';
import { tr } from '../i18n.js';
import { PUBLIC_URL } from '../service.js';
import { DEV } from '../config.js';
import { fail } from '../errors.js';
import { reqLang } from '../http/errors.js';
import { HOUR, str } from '../http/input.js';

export function registerAuth(app: FastifyInstance) {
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
}
