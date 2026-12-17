/**
 * Server-side rendering of item pages to PNG, and drawing marks over them.
 * Images come from the original file (sharp); PDFs are rendered with pdfjs-dist + @napi-rs/canvas.
 * Used by the agent (MCP) and reusable for PDF crops and text recognition.
 */
import sharp from 'sharp';
import path from 'node:path';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { FILES_DIR } from './db.js';

export interface Region { x: number; y: number; w: number; h: number } // fractions 0–1 of the page

export interface RenderOpts {
  /** Image: resize factor of the original (default 1 = full resolution). PDF: pixels per PDF point (default 2, or chosen so a region is ~1600 px). */
  scale?: number;
  /** Only this part of the page, as fractions of the page. */
  region?: Region;
  /** Upper bound on the longest side of the output, in pixels (default 8000). */
  maxSide?: number;
}

const require = createRequire(import.meta.url);
const PDFJS_DIR = path.dirname(require.resolve('pdfjs-dist/package.json'));
const STANDARD_FONTS = path.join(PDFJS_DIR, 'standard_fonts') + path.sep;
const CMAPS = path.join(PDFJS_DIR, 'cmaps') + path.sep;

const clamp01 = (n: number) => Math.min(1, Math.max(0, Number(n) || 0));
function cleanRegion(r?: Region): Region | null {
  if (!r) return null;
  const x = clamp01(r.x);
  const y = clamp01(r.y);
  const w = Math.min(clamp01(r.w), 1 - x);
  const h = Math.min(clamp01(r.h), 1 - y);
  if (w <= 0 || h <= 0) throw new Error('The area is empty: give a width and height above 0');
  return { x, y, w, h };
}

/** Renders one page of a version (a `versions` row) to a PNG buffer. Page numbers start at 1. */
export async function renderPage(version: any, page = 1, opts: RenderOpts = {}): Promise<Buffer> {
  const region = cleanRegion(opts.region);
  const maxSide = opts.maxSide ?? 8000;
  if (version.kind === 'pdf') return renderPdfPage(path.join(FILES_DIR, version.file), page, region, opts.scale, maxSide);

  // EXIF orientation is applied first; stored width/height are the oriented dimensions.
  let s = sharp(path.join(FILES_DIR, version.file), { limitInputPixels: false }).rotate().toColorspace('srgb');
  let w = Number(version.width);
  let h = Number(version.height);
  if (region) {
    const left = Math.floor(region.x * w);
    const top = Math.floor(region.y * h);
    const ew = Math.max(1, Math.min(w - left, Math.ceil(region.w * w)));
    const eh = Math.max(1, Math.min(h - top, Math.ceil(region.h * h)));
    s = s.extract({ left, top, width: ew, height: eh });
    w = ew;
    h = eh;
  }
  let scale = opts.scale ?? 1;
  if (Math.max(w, h) * scale > maxSide) scale = maxSide / Math.max(w, h);
  if (scale !== 1) s = s.resize({ width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)), fit: 'fill' });
  return s.png().toBuffer();
}

async function renderPdfPage(file: string, pageNumber: number, region: Region | null, scaleOpt: number | undefined, maxSide: number) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { createCanvas } = await import('@napi-rs/canvas');
  const buf = await readFile(file);
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(buf), isEvalSupported: false, verbosity: 0,
    standardFontDataUrl: STANDARD_FONTS, cMapUrl: CMAPS, cMapPacked: true,
  }).promise;
  try {
    if (pageNumber < 1 || pageNumber > doc.numPages) throw new Error(`This PDF has ${doc.numPages} page(s)`);
    const page = await doc.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    const r = region ?? { x: 0, y: 0, w: 1, h: 1 };
    let scale = scaleOpt ?? (region ? Math.min(8, Math.max(2, 1600 / Math.max(r.w * base.width, r.h * base.height))) : 2);
    const longest = Math.max(r.w * base.width, r.h * base.height) * scale;
    if (longest > maxSide) scale = maxSide / Math.max(r.w * base.width, r.h * base.height);
    const vp = page.getViewport({ scale });
    const offX = Math.floor(r.x * vp.width);
    const offY = Math.floor(r.y * vp.height);
    const cw = Math.max(1, Math.min(Math.ceil(r.w * vp.width), Math.ceil(vp.width) - offX));
    const ch = Math.max(1, Math.min(Math.ceil(r.h * vp.height), Math.ceil(vp.height) - offY));
    const canvas = createCanvas(cw, ch);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cw, ch);
    await page.render({
      canvasContext: ctx as any, viewport: vp,
      transform: offX || offY ? [1, 0, 0, 1, -offX, -offY] : undefined,
    } as any).promise;
    page.cleanup();
    return Buffer.from(await canvas.encode('png'));
  } finally {
    await doc.destroy();
  }
}

/* ---------- Drawing marks ---------- */

export interface AnnotMark {
  tool: string; // pen | box | arrow | highlight
  box?: Region;
  points?: number[][];
  start?: number[];
  end?: number[];
  /** Highlight: boxes around the words (any of these names). */
  rects?: Region[];
  boxes?: Region[];
  color?: string;
  dashed?: boolean;
}

export interface Marker { n: number | string; x: number; y: number; color?: string }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Draws marks (fractions of the page) and numbered markers over a PNG.
 * When the PNG shows only part of the page, pass that part as `region` so positions line up.
 */
export async function annotate(png: Buffer, marks: AnnotMark[], markers: Marker[] = [], opts: { region?: Region; color?: string } = {}): Promise<Buffer> {
  const meta = await sharp(png).metadata();
  const W = meta.width!;
  const H = meta.height!;
  const r = opts.region ?? { x: 0, y: 0, w: 1, h: 1 };
  const X = (fx: number) => ((fx - r.x) / r.w) * W;
  const Y = (fy: number) => ((fy - r.y) / r.h) * H;
  const stroke = Math.max(2, Math.round(Math.max(W, H) / 400));
  const out: string[] = [];
  for (const m of marks) {
    const color = m.color ?? opts.color ?? '#e5484d';
    const dash = m.dashed ? ` stroke-dasharray="${stroke * 3} ${stroke * 2}" opacity="0.6"` : '';
    if (m.tool === 'pen' && m.points?.length) {
      const pts = m.points.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ');
      out.push(`<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"${dash}/>`);
    } else if (m.tool === 'arrow' && m.start && m.end) {
      const x1 = X(m.start[0]), y1 = Y(m.start[1]), x2 = X(m.end[0]), y2 = Y(m.end[1]);
      const a = Math.atan2(y2 - y1, x2 - x1);
      const hl = stroke * 6;
      const p1 = [x2 - hl * Math.cos(a - 0.45), y2 - hl * Math.sin(a - 0.45)];
      const p2 = [x2 - hl * Math.cos(a + 0.45), y2 - hl * Math.sin(a + 0.45)];
      out.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"${dash}/>`);
      out.push(`<polygon points="${x2},${y2} ${p1[0]},${p1[1]} ${p2[0]},${p2[1]}" fill="${color}"${m.dashed ? ' opacity="0.6"' : ''}/>`);
    } else if (m.tool === 'highlight') {
      const rects = m.rects ?? m.boxes ?? (m.box ? [m.box] : []);
      for (const b of rects)
        out.push(`<rect x="${X(b.x)}" y="${Y(b.y)}" width="${(b.w / r.w) * W}" height="${(b.h / r.h) * H}" fill="${color}" fill-opacity="0.28"/>`);
    } else if (m.box) {
      const b = m.box;
      out.push(`<rect x="${X(b.x)}" y="${Y(b.y)}" width="${(b.w / r.w) * W}" height="${(b.h / r.h) * H}" fill="none" stroke="${color}" stroke-width="${stroke}" rx="${stroke}"${dash}/>`);
    }
  }
  const rad = Math.max(11, Math.round(Math.max(W, H) / 90));
  for (const k of markers) {
    const cx = Math.min(Math.max(X(k.x), rad), W - rad);
    const cy = Math.min(Math.max(Y(k.y), rad), H - rad);
    const color = k.color ?? opts.color ?? '#e5484d';
    out.push(`<circle cx="${cx}" cy="${cy}" r="${rad}" fill="${color}" stroke="#ffffff" stroke-width="${Math.max(2, rad / 6)}"/>`);
    out.push(`<text x="${cx}" y="${cy}" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${Math.round(rad * 1.1)}" fill="#ffffff" text-anchor="middle" dominant-baseline="central">${esc(String(k.n))}</text>`);
  }
  if (!out.length) return png;
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${out.join('')}</svg>`);
  return sharp(png, { limitInputPixels: false }).composite([{ input: svg, top: 0, left: 0 }]).png().toBuffer();
}
