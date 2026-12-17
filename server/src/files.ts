import sharp from 'sharp';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { FILES_DIR, token } from './db.js';

export const LIMITS = {
  imageBytes: 50 * 1024 * 1024,
  imageLongestSide: 12_000,
  imageMegapixels: 100,
  pdfBytes: 100 * 1024 * 1024,
  pdfPages: 300,
  itemsPerReview: 50,
  reviewersPerReview: 20,
  commentsPerItemPerRound: 500,
};

/** Display copies are only made when the original is larger than a screen can usefully show. */
const DISPLAY_LONGEST_SIDE = 2560;

export interface StoredFile {
  kind: 'image' | 'pdf';
  file: string;
  displayFile: string | null;
  originalName: string;
  mime: string;
  size: number;
  width: number;
  height: number;
  pageCount: number;
  pages: [number, number][] | null;
  cmyk: boolean;
  hasAlpha: boolean;
}

export class UploadError extends Error {}

const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;

function sniff(buf: Buffer): string | null {
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  return null;
}

function rejectReason(name: string, buf: Buffer): string {
  const ext = path.extname(name).toLowerCase().slice(1);
  const head = buf.subarray(4, 12).toString('ascii');
  if (/ftyp(heic|heix|hevc|mif1|msf1|avif)/.test(head)) return 'Phone photo format (HEIC): export as JPEG or PNG';
  if (['heic', 'heif', 'avif'].includes(ext)) return `${ext.toUpperCase()}: export as JPEG or PNG`;
  if (ext === 'gif') return 'GIF: export as PNG (animated images are not accepted)';
  if (['png', 'jpg', 'jpeg', 'webp', 'pdf'].includes(ext)) return `This file isn't a real ${ext.toUpperCase()} (it may be renamed): export it again as PNG, JPEG, WebP or PDF`;
  return `${ext ? ext.toUpperCase() : 'This file type'} isn't accepted: export as PNG, JPEG, WebP or PDF`;
}

/** Validates an upload and stores the original untouched. Throws UploadError with a reason and a fix. */
export async function storeUpload(originalName: string, buf: Buffer): Promise<StoredFile> {
  if (buf.length === 0) throw new UploadError('This file is empty: export it again');
  const mime = sniff(buf);
  if (!mime) throw new UploadError(rejectReason(originalName, buf));

  const id = token(12);
  if (mime === 'application/pdf') {
    if (buf.length > LIMITS.pdfBytes) throw new UploadError(`${mb(buf.length)}: the limit for PDFs is 100 MB`);
    const pages = await pdfPageSizes(buf);
    if (pages.length > LIMITS.pdfPages) throw new UploadError(`${pages.length} pages: the limit is ${LIMITS.pdfPages} pages`);
    const file = `${id}.pdf`;
    await writeFile(path.join(FILES_DIR, file), buf);
    return {
      kind: 'pdf', file, displayFile: null, originalName, mime, size: buf.length,
      width: pages[0][0], height: pages[0][1], pageCount: pages.length, pages, cmyk: false, hasAlpha: false,
    };
  }

  if (buf.length > LIMITS.imageBytes) throw new UploadError(`${mb(buf.length)}: the limit for images is 50 MB`);
  if (mime === 'image/png' && isAnimatedPng(buf)) throw new UploadError('Animated images are not accepted: export a single frame as PNG');
  let meta: sharp.Metadata;
  try {
    meta = await sharp(buf, { limitInputPixels: false }).metadata();
  } catch {
    throw new UploadError("This image couldn't be read: export it again as PNG or JPEG");
  }
  if ((meta.pages ?? 1) > 1) throw new UploadError('Animated images are not accepted: export a single frame as PNG');
  // EXIF orientation: store dimensions as displayed.
  const rotated = (meta.orientation ?? 1) >= 5;
  const width = rotated ? meta.height! : meta.width!;
  const height = rotated ? meta.width! : meta.height!;
  if (Math.max(width, height) > LIMITS.imageLongestSide)
    throw new UploadError(`${width} × ${height} px: the longest side can be up to 12,000 px`);
  if (width * height > LIMITS.imageMegapixels * 1_000_000)
    throw new UploadError(`${Math.round((width * height) / 1e6)} megapixels: the limit is 100`);

  const ext = mime.split('/')[1];
  const file = `${id}.${ext}`;
  await writeFile(path.join(FILES_DIR, file), buf);

  const cmyk = meta.space === 'cmyk';
  let displayFile: string | null = null;
  if (cmyk || Math.max(width, height) > DISPLAY_LONGEST_SIDE || (meta.orientation ?? 1) !== 1) {
    displayFile = `${id}.display.png`;
    await sharp(buf, { limitInputPixels: false })
      .rotate()
      .resize({ width: DISPLAY_LONGEST_SIDE, height: DISPLAY_LONGEST_SIDE, fit: 'inside', withoutEnlargement: true })
      .toColorspace('srgb')
      .png({ compressionLevel: 6 })
      .toFile(path.join(FILES_DIR, displayFile));
  }
  // An alpha channel that is fully opaque doesn't count: the checkerboard is offered only for real transparency.
  let hasAlpha = !!meta.hasAlpha;
  if (hasAlpha) {
    try { hasAlpha = !(await sharp(buf, { limitInputPixels: false }).stats()).isOpaque; } catch { /* keep the channel's word */ }
  }
  return {
    kind: 'image', file, displayFile, originalName, mime, size: buf.length, width, height,
    pageCount: 1, pages: null, cmyk, hasAlpha,
  };
}

/** Animated PNG (APNG): an acTL chunk before the first IDAT. */
export function isAnimatedPng(buf: Buffer) {
  let at = 8;
  while (at + 8 <= buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString('ascii', at + 4, at + 8);
    if (type === 'acTL') return true;
    if (type === 'IDAT' || type === 'IEND') return false;
    at += 12 + len;
  }
  return false;
}

async function pdfPageSizes(buf: Buffer): Promise<[number, number][]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  try {
    const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, verbosity: 0 }).promise;
    const sizes: [number, number][] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      sizes.push([Math.round(vp.width), Math.round(vp.height)]);
      if (i > LIMITS.pdfPages) break;
    }
    await doc.destroy();
    return sizes;
  } catch {
    throw new UploadError("This PDF couldn't be opened: export it again, or check it isn't password-protected");
  }
}

export interface Box { x: number; y: number; w: number; h: number }

/**
 * The one kind of crop: padded box around all of a comment's marks, never split, inside the item's edges.
 * Padding values are provisional (open decision in the blueprint).
 */
export const CROP_PADDING = { proportion: 0.35, minSize: 0.18 };

export function paddedBox(b: Box): Box {
  const padX = b.w * CROP_PADDING.proportion;
  const padY = b.h * CROP_PADDING.proportion;
  let w = Math.max(b.w + 2 * padX, CROP_PADDING.minSize);
  let h = Math.max(b.h + 2 * padY, CROP_PADDING.minSize);
  w = Math.min(w, 1);
  h = Math.min(h, 1);
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const x = Math.min(Math.max(cx - w / 2, 0), 1 - w);
  const y = Math.min(Math.max(cy - h / 2, 0), 1 - h);
  return { x, y, w, h };
}

/** Cuts the padded crop from the original image at full resolution. PDFs are cropped by the viewer at render time. */
export async function cutImageCrop(file: string, width: number, height: number, box: Box): Promise<string> {
  const p = paddedBox(box);
  const left = Math.floor(p.x * width);
  const top = Math.floor(p.y * height);
  const w = Math.max(1, Math.min(width - left, Math.ceil(p.w * width)));
  const h = Math.max(1, Math.min(height - top, Math.ceil(p.h * height)));
  const out = `crop-${token(10)}.png`;
  await sharp(path.join(FILES_DIR, file), { limitInputPixels: false })
    .rotate()
    .extract({ left, top, width: w, height: h })
    .toColorspace('srgb')
    .png()
    .toFile(path.join(FILES_DIR, out));
  return out;
}
