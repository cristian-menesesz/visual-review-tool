import type { FastifyRequest } from 'fastify';
import { StoredFile, UploadError, storeUpload } from '../files.js';
import { tr } from '../i18n.js';
import { QUOTA_BYTES, quotaError, storageUsed } from '../service.js';
import { reqLang, trError } from './errors.js';

/* ---------- Items and files ---------- */

/** Reads uploaded files; each error is already in the viewer's language. */
export async function readUploads(req: FastifyRequest, creatorId: number) {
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
