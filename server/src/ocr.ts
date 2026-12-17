// Text recognition (OCR) for images with tesseract.js (Apache-2.0, runs in a
// Node worker thread, WebAssembly). The open traineddata files are downloaded
// once and cached under <data>/models/tesseract.
//
// One worker is reused and jobs are serialized. The worker is shut down after
// a few idle minutes (and by shutdownOcr()) so it never keeps the process alive.

import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';

const DATA_DIR = path.resolve(process.env.DATA_DIR ?? path.join(import.meta.dirname, '..', '..', 'data'));
const CACHE_DIR = path.join(DATA_DIR, 'models', 'tesseract');

export interface OcrWord {
  text: string;
  /** Fractions (0–1) of the image width/height, in the image's displayed (EXIF-rotated) orientation. */
  box: { x: number; y: number; w: number; h: number };
  /** Line index in reading order, 0-based, increasing, no gaps. */
  line: number;
  /** Tesseract confidence, 0–100. */
  conf: number;
}

/** Default: the launch languages (English, Spanish, Portuguese, French, German, Italian). */
export const DEFAULT_OCR_LANGS = ['eng', 'spa', 'por', 'fra', 'deu', 'ita'];

const ISO_TO_TESS: Record<string, string> = { en: 'eng', es: 'spa', pt: 'por', fr: 'fra', de: 'deu', it: 'ita' };

const MIN_CONF = 50;
// Images are normalized so the longest side is ~3000 px: huge ones are downscaled
// (bounded time/memory), smaller ones upscaled up to 3x (Tesseract misses small
// print below ~20 px x-height). Boxes are fractions, so scaling doesn't affect them.
const MAX_SIDE = 3000;
const MIN_SIDE = 3000;
const IDLE_MS = 5 * 60_000;

// ---------------------------------------------------------------------------
// Worker lifecycle

let workerPromise: Promise<Worker> | null = null;
let workerLangs = '';
let idleTimer: NodeJS.Timeout | null = null;

function normalizeLangs(langs: string[] | undefined): string {
  const list = (langs?.length ? langs : DEFAULT_OCR_LANGS)
    .map((l) => l.trim().toLowerCase())
    .map((l) => ISO_TO_TESS[l.split(/[-_]/)[0]!] ?? l)
    .filter((l) => /^[a-z_]+$/.test(l));
  return [...new Set(list)].join('+') || DEFAULT_OCR_LANGS.join('+');
}

async function startWorker(langs: string): Promise<Worker> {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const worker = await createWorker(langs, OEM.LSTM_ONLY, {
    cachePath: CACHE_DIR,
    // Errors raised inside the worker reject the pending job; don't let them crash the process.
    errorHandler: () => undefined,
  });
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.AUTO, // layouts: posters, banners, packaging...
    preserve_interword_spaces: '0',
    user_defined_dpi: '300',
  });
  return worker;
}

async function getWorker(langs: string): Promise<Worker> {
  if (workerPromise && workerLangs !== langs) {
    const w = await workerPromise.catch(() => null);
    if (w) {
      try {
        await w.reinitialize(langs, OEM.LSTM_ONLY);
        workerLangs = langs;
        return w;
      } catch {
        await terminateWorker();
      }
    } else {
      workerPromise = null;
    }
  }
  if (!workerPromise) {
    workerLangs = langs;
    workerPromise = startWorker(langs);
    workerPromise.catch(() => {
      workerPromise = null;
    });
  }
  return workerPromise;
}

async function terminateWorker(): Promise<void> {
  const p = workerPromise;
  workerPromise = null;
  workerLangs = '';
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  const w = p ? await p.catch(() => null) : null;
  if (w) await w.terminate().catch(() => undefined);
}

function armIdleTimer(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    // Only shut down if nothing is queued.
    if (pending === 0) void terminateWorker();
  }, IDLE_MS);
  idleTimer.unref();
}

/** Terminate the OCR worker (call on server shutdown). Safe to call any time. */
export async function shutdownOcr(): Promise<void> {
  await queue.catch(() => undefined);
  await terminateWorker();
}

// ---------------------------------------------------------------------------
// Job queue

let queue: Promise<unknown> = Promise.resolve();
let pending = 0;

function enqueue<T>(job: () => Promise<T>): Promise<T> {
  pending++;
  const run = queue.then(job, job).finally(() => {
    pending--;
    armIdleTimer();
  });
  queue = run.catch(() => undefined);
  return run;
}

// ---------------------------------------------------------------------------
// Image preparation

async function prepare(image: Buffer): Promise<{ png: Buffer; width: number; height: number }> {
  // .rotate() applies EXIF orientation so boxes match what browsers display.
  const meta = await sharp(image, { failOn: 'none', limitInputPixels: 268_402_689 }).rotate().metadata();
  let width = meta.autoOrient?.width ?? meta.width;
  let height = meta.autoOrient?.height ?? meta.height;
  if (!width || !height) throw new Error('Unreadable image');
  const longest = Math.max(width, height);
  const scale = longest > MAX_SIDE ? MAX_SIDE / longest : longest < MIN_SIDE ? Math.min(3, MIN_SIDE / longest) : 1;
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const png = await sharp(image, { failOn: 'none', limitInputPixels: 268_402_689, pages: 1 })
    .rotate()
    .flatten({ background: '#ffffff' }) // transparent PNGs: text on alpha would turn black-on-black
    .resize(w, h, { fit: 'fill' })
    .greyscale()
    .png({ compressionLevel: 1 })
    .toBuffer();
  width = w;
  height = h;
  return { png, width, height };
}

// ---------------------------------------------------------------------------
// Public API

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const round4 = (v: number): number => Math.round(v * 10000) / 10000;

/**
 * Recognize words in an image (PNG, JPEG, WebP, TIFF, GIF...).
 * Returns words in reading order with boxes as fractions of the image size.
 * `opts.langs`: Tesseract codes ("spa") or ISO 639-1 ("es"), in priority order —
 * the first one is the primary model, so put the document's language first
 * (with "eng" first, accents in other languages are sometimes dropped: "más" → "mas").
 * Throws a normal Error on failure (callers treat OCR as non-blocking).
 */
export function recognize(image: Buffer, opts: { langs?: string[] } = {}): Promise<OcrWord[]> {
  const langs = normalizeLangs(opts.langs);
  return enqueue(async () => {
    const { png, width, height } = await prepare(image);
    let worker: Worker;
    try {
      worker = await getWorker(langs);
    } catch (err) {
      throw new Error(`OCR engine failed to start: ${err instanceof Error ? err.message : String(err)}`);
    }

    let page;
    try {
      ({ data: page } = await worker.recognize(png, {}, { blocks: true, text: false }));
    } catch (err) {
      // A worker that failed mid-job may be in a bad state: start fresh next time.
      await terminateWorker();
      throw new Error(`OCR failed: ${err instanceof Error ? err.message : String(err)}`);
    }

    const words: OcrWord[] = [];
    let line = -1;
    for (const block of page.blocks ?? []) {
      for (const para of block.paragraphs ?? []) {
        for (const ln of para.lines ?? []) {
          let lineHasWord = false;
          for (const word of ln.words ?? []) {
            const text = word.text.trim();
            if (!text || word.confidence < MIN_CONF) continue;
            // Lone symbols are usually edges of graphics read as "|", "—", "~"...
            if (!/[\p{L}\p{N}]/u.test(text) && word.confidence < 85) continue;
            const { x0, y0, x1, y1 } = word.bbox;
            if (x1 <= x0 || y1 <= y0) continue;
            if (!lineHasWord) {
              line++;
              lineHasWord = true;
            }
            words.push({
              text,
              box: {
                x: round4(clamp01(x0 / width)),
                y: round4(clamp01(y0 / height)),
                w: round4(clamp01((x1 - x0) / width)),
                h: round4(clamp01((y1 - y0) / height)),
              },
              line,
              conf: Math.round(word.confidence),
            });
          }
        }
      }
    }
    return words;
  });
}

/** Load the OCR engine (downloads language data on first run) ahead of the first upload. */
export function warmupOcr(langs?: string[]): Promise<void> {
  const l = normalizeLangs(langs);
  return enqueue(async () => {
    await getWorker(l);
  });
}
