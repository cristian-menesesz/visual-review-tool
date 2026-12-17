/**
 * Text recognition after upload. Recognized words (with positions) are written next to the original as
 * `<file>.words.json`: { pages: { "1": [{ text, box, line }] } }. PDFs with a real text layer need nothing;
 * only pages without text (scans) are recognized. A failure never blocks sending: the item works without
 * highlightable text and the creator sees a note.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FILES_DIR, one, run } from './db.js';
import * as repo from './repos/index.js';

let busy = false;
const ocrLangs = (versionId: number) => {
  const lang = repo.versions.creatorLangOf(versionId)?.lang as string | undefined;
  const all = ['en', 'es', 'pt', 'fr', 'de', 'it'];
  return lang && all.includes(lang) ? [lang, ...all.filter((l) => l !== lang)] : all;
};

export async function runTextJobs() {
  if (busy) return;
  busy = true;
  try {
    for (;;) {
      const v = repo.versions.nextPendingText();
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
        repo.versions.markTextDone(v.id);
      } catch (e: any) {
        console.error('[text] recognition failed', v.id, e?.message ?? e);
        repo.versions.markTextFailed(v.id);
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
      const v = repo.versions.nextPendingTiles();
      if (!v) break;
      try {
        const base = `tiles/${v.file.replace(/\.[^.]+$/, '')}`;
        await mkdir(path.join(FILES_DIR, 'tiles'), { recursive: true });
        await sharp(path.join(FILES_DIR, v.file), { limitInputPixels: false }).rotate().toColorspace('srgb')
          .toFormat(v.has_alpha ? 'png' : 'jpeg', v.has_alpha ? {} : { quality: 88 })
          .tile({ size: 512, overlap: 0, layout: 'dz' })
          .toFile(path.join(FILES_DIR, `${base}.dz`));
        repo.versions.markTilesDone(base, v.id);
      } catch (e: any) {
        console.error('[tiles] failed', v.id, e?.message ?? e);
        repo.versions.markTilesFailed(v.id);
      }
    }
  } finally { tiling = false; }
}
