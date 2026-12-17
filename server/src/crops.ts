/**
 * Comment crops: the padded box around all of a comment's marks, stored as a file (crop_file).
 * Images are cut from the original at full resolution; PDFs are rendered at the padded box.
 * Every comment with marks ends up with one: at Save, and for comments sent without a Save (automatic sends).
 */
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { all, FILES_DIR, one, run, token } from './db.js';
import { Box, cutImageCrop, paddedBox } from './files.js';
import { renderPage } from './render.js';

/** A PDF crop: the padded box (same padding as images), rendered sharp (~1600 px on its longest side, see render.ts). */
export async function cutPdfCrop(version: any, page: number, box: Box): Promise<string> {
  const png = await renderPage(version, page, { region: paddedBox(box), maxSide: 3000 });
  const out = `crop-${token(10)}.png`;
  await writeFile(path.join(FILES_DIR, out), png);
  return out;
}

/** The crop for a comment's box on its version (image or PDF page). */
export function cutCrop(version: any, page: number, box: Box): Promise<string> {
  return version.kind === 'pdf' ? cutPdfCrop(version, page, box) : cutImageCrop(version.file, version.width, version.height, box);
}

let busy = false;
const failed = new Set<number>();

/** Cuts the crops still missing on saved or sent comments with marks. */
export async function ensureCrops() {
  if (busy) return;
  busy = true;
  try {
    const rows = all(
      `SELECT * FROM comments WHERE state IN ('saved','sent') AND general = 0 AND crop_file IS NULL AND box_json IS NOT NULL
       AND marks_json != '[]' ORDER BY id LIMIT 50`,
    ).filter((c) => !failed.has(c.id));
    for (const c of rows) {
      const v = one('SELECT * FROM versions WHERE id = ?', c.version_id);
      if (!v) { failed.add(c.id); continue; }
      try {
        const file = await cutCrop(v, c.page, JSON.parse(c.box_json));
        run('UPDATE comments SET crop_file = ? WHERE id = ? AND crop_file IS NULL', file, c.id);
      } catch (e) {
        failed.add(c.id);
        console.error('[crops] failed for comment', c.id, e);
      }
    }
  } finally { busy = false; }
}

/** Runs ensureCrops shortly, outside the current transaction. */
export function queueCrops() {
  setTimeout(() => { ensureCrops().catch((e) => console.error('[crops]', e)); }, 50);
}
