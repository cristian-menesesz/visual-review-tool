import type { FastifyInstance } from 'fastify';
import { enqueueEmail } from '../delivery.js';
import { tr } from '../i18n.js';
import { PUBLIC_URL } from '../service.js';
import { DEV } from '../config.js';
import { fail } from '../errors.js';
import { reqLang } from '../http/errors.js';
import { str } from '../http/input.js';
import { requestLogin, SESSION_MS, signInWithToken, signOut } from '../services/accounts.js';

export function registerAuth(app: FastifyInstance) {
  app.post('/api/auth/request', async (req) => {
    const { email, name } = req.body as { email?: string; name?: string };
    if (typeof email !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, 'Enter a valid email address');
    const t = requestLogin(email!, str(name).trim());
    const link = `${PUBLIC_URL}/api/auth/verify?token=${t}`;
    const lang = reqLang(req);
    enqueueEmail(email!, tr(lang, 'Your sign-in link'), tr(lang, 'Use this link to sign in:'), link, lang);
    if (DEV) console.log(`[dev] sign-in link for ${email}: ${link}`);
    return { ok: true, devLink: DEV ? link : undefined };
  });

  app.get('/api/auth/verify', async (req, reply) => {
    const sid = signInWithToken((req.query as any).token);
    if (!sid) return reply.redirect('/login?expired=1');
    reply.setCookie('sid', sid, { path: '/', httpOnly: true, sameSite: 'lax', secure: !DEV, maxAge: SESSION_MS / 1000 });
    return reply.redirect('/');
  });

  app.post('/api/auth/logout', async (req, reply) => {
    if (req.cookies.sid) signOut(req.cookies.sid);
    reply.clearCookie('sid', { path: '/' });
    return { ok: true };
  });
}
