import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fstatic from '@fastify/static';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { FILES_DIR } from './db.js';
import { LIMITS } from './files.js';
import { tr } from './i18n.js';
import { registerErrors, reqLang } from './http/errors.js';
import { registerRoutes } from './routes/index.js';
import { registerMcp } from './mcp.js';

/** Ensambla el servidor: plugins, manejo de errores, rutas y archivos estáticos. No abre puertos. */
/** `onRoute` permite a las pruebas listar las rutas propias de la aplicación (sin archivos estáticos). */
export async function buildApp(opts: { onRoute?: (method: string, url: string) => void } = {}) {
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
  if (opts.onRoute) app.addHook('onRoute', (r) => { for (const m of [r.method].flat()) opts.onRoute!(String(m), r.url); });
  registerErrors(app);
  // A request with no body is treated as an empty object.
  app.addHook('preHandler', async (req) => { if (req.body == null && !req.isMultipart()) (req as any).body = {}; });
  registerRoutes(app);
  await registerMcp(app);
  return app;
}
