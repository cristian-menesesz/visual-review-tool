/**
 * Text recognition after upload. Recognized words (with positions) are written next to the original as
 * `<file>.words.json`: { pages: { "1": [{ text, box, line }] } }. PDFs with a real text layer need nothing;
 * only pages without text (scans) are recognized. A failure never blocks sending: the item works without
 * highlightable text and the creator sees a note.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FILES_DIR, one, run } from './db.js';

let busy = false;
const ocrLangs = (versionId: number) => {
  const lang = one(
    `SELECT cc.lang FROM versions v JOIN items i ON i.id = v.item_id JOIN reviews r ON r.id = i.review_id
     LEFT JOIN creator_channels cc ON cc.creator_id = r.creator_id WHERE v.id = ?`, versionId,
  )?.lang as string | undefined;
  const all = ['en', 'es', 'pt', 'fr', 'de', 'it'];
  return lang && all.includes(lang) ? [lang, ...all.filter((l) => l !== lang)] : all;
};

export async function runTextJobs() {
  if (busy) return;
  busy = true;
  try {
    for (;;) {
      const v = one("SELECT * FROM versions WHERE text_state = 'pending' ORDER BY id LIMIT 1");
      if (!v) break;
      try {
        const pages: Record<string, any[]> = {};
        const { recognize } = await import('./ocr.js');
        if (v.kind === 'image') {
          const words = await recognize(await readFile(path.join(FILES_DIR, v.file)), { langs: ocrLangs(v.id) });
          pages['1'] = words.map(({ text, box, line }) => ({ text, box, line }));
        } else {
          const { renderPage } = await import('./render.js');
          for (const p of await pagesWithoutText(path.join(FILES_DIR, v.file))) {
            const png = await renderPage(v, p, { maxSide: 3000 });
            const words = await recognize(png, { langs: ocrLangs(v.id) });
            pages[String(p)] = words.map(({ text, box, line }) => ({ text, box, line }));
          }
        }
        await writeFile(path.join(FILES_DIR, `${v.file}.words.json`), JSON.stringify({ pages }));
        run("UPDATE versions SET text_state = 'done' WHERE id = ?", v.id);
      } catch (e: any) {
        console.error('[text] recognition failed', v.id, e?.message ?? e);
        run("UPDATE versions SET text_state = 'failed' WHERE id = ?", v.id);
      }
    }
  } finally { busy = false; }
}

/** Pages of a PDF that have no text layer (scanned pages). */
async function pagesWithoutText(file: string) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await readFile(file)), isEvalSupported: false, verbosity: 0 }).promise;
  const out: number[] = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      if (!tc.items.some((i: any) => (i.str ?? '').trim())) out.push(p);
      page.cleanup();
    }
  } finally { await doc.destroy(); }
  return out;
}

/* ---------- Image tiles: huge images load in tiles when zooming in ---------- */

let tiling = false;
/** Deep-zoom tiles (512 px) for images larger than the display copy. Until they exist, the original is used. */
export async function runTileJobs() {
  if (tiling) return;
  tiling = true;
  try {
    const sharp = (await import('sharp')).default;
    for (;;) {
      const v = one("SELECT * FROM versions WHERE kind = 'image' AND display_file IS NOT NULL AND tiles_state = 'pending' ORDER BY id LIMIT 1");
      if (!v) break;
      try {
        const base = `tiles/${v.file.replace(/\.[^.]+$/, '')}`;
        await mkdir(path.join(FILES_DIR, 'tiles'), { recursive: true });
        await sharp(path.join(FILES_DIR, v.file), { limitInputPixels: false }).rotate().toColorspace('srgb')
          .toFormat(v.has_alpha ? 'png' : 'jpeg', v.has_alpha ? {} : { quality: 88 })
          .tile({ size: 512, overlap: 0, layout: 'dz' })
          .toFile(path.join(FILES_DIR, `${base}.dz`));
        run("UPDATE versions SET tiles_state = 'done', tiles_base = ? WHERE id = ?", base, v.id);
      } catch (e: any) {
        console.error('[tiles] failed', v.id, e?.message ?? e);
        run("UPDATE versions SET tiles_state = 'failed' WHERE id = ?", v.id);
      }
    }
  } finally { tiling = false; }
}
