// Demo seed: creates a creator, a review with 2 fictitious posters and 2 reviewers, and sends it.
// Usage: node scripts/seed-demo.mjs [apiBase]   (the API must be running in development mode)
// All data is fictitious. Prints the reviewer links.
import sharp from 'sharp';

const API = process.argv[2] ?? 'http://localhost:3001';
const EMAIL = 'demo.creator@example.test';

async function call(path, { method = 'GET', body, cookie, form } = {}) {
  const res = await fetch(API + path, {
    method, redirect: 'manual',
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: form ?? (body ? JSON.stringify(body) : undefined),
  });
  return res;
}
async function json(path, opts) {
  const r = await call(path, opts);
  if (!r.ok) throw new Error(`${opts?.method ?? 'GET'} ${path} -> ${r.status} ${await r.text()}`);
  return r.json();
}

const poster = (title, sub, bg) => sharp(Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><rect width="1200" height="1600" fill="${bg}"/>
   <text x="100" y="400" font-size="120" font-family="Arial" font-weight="700" fill="#fff">${title}</text>
   <text x="100" y="520" font-size="56" font-family="Arial" fill="#fff">${sub}</text>
   <rect x="100" y="1200" width="500" height="120" rx="16" fill="#fff"/>
   <text x="140" y="1280" font-size="52" font-family="Arial" fill="#222">Reserve your seat</text></svg>`)).png().toBuffer();

const { devLink } = await json('/api/auth/request', { method: 'POST', body: { email: EMAIL, name: 'Demo Creator' } });
if (!devLink) throw new Error('The API is not in development mode (no devLink returned).');
const verify = await call(devLink.replace(/^https?:\/\/[^/]+/, ''));
const cookie = (verify.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
if (!cookie) throw new Error('Sign-in did not return a session cookie.');

const { id } = await json('/api/reviews', { method: 'POST', cookie, body: { title: 'Café Altura launch (demo)' } });
const form = new FormData();
form.append('files', new Blob([await poster('Café Altura', 'Grand opening · Saturday', '#7a3b1d')], { type: 'image/png' }), 'Launch poster.png');
form.append('files', new Blob([await poster('Altura Cold Brew', 'New on the menu', '#1d4f7a')], { type: 'image/png' }), 'Menu card.png');
console.log('items:', JSON.stringify(await json(`/api/reviews/${id}/items`, { method: 'POST', cookie, form })));
await json(`/api/reviews/${id}/reviewers`, { method: 'POST', cookie, body: { name: 'Luis Ortega', contact: 'luis@example.test' } });
await json(`/api/reviews/${id}/reviewers`, { method: 'POST', cookie, body: { name: 'Pedro Rojas', contact: 'pedro@example.test' } });
await json(`/api/reviews/${id}/send`, { method: 'POST', cookie, body: { dueAt: Date.now() + 3 * 24 * 3600 * 1000 } });
const review = await json(`/api/reviews/${id}`, { cookie });
console.log('review id:', id);
for (const r of review.reviewers ?? []) console.log(`${r.name} (${r.role}):`, r.link ?? r.token ?? JSON.stringify(r));
console.log('creator dev sign-in link:', devLink);
