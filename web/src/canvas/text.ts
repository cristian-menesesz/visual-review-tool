import { useEffect, useState } from 'react';
import * as pdfjs from 'pdfjs-dist';
import { loadPdf } from './pdf';
import { Box, Mark, Version } from './types';

/** A word on a page: position as fractions of the page, and its place in the page's text. */
export type Word = { text: string; box: Box; line: number; start: number; end: number };

const cache = new Map<string, Promise<Word[]>>();

let measureCtx: CanvasRenderingContext2D | null | undefined;
/** A 2D context to measure text with (null where canvas is unavailable). */
const measurer = () => (measureCtx === undefined ? (measureCtx = document.createElement('canvas').getContext('2d')) : measureCtx);

/**
 * The CSS font to measure a text run with: the PDF's own font when pdf.js has loaded it (after the page
 * was drawn), else the generic family pdf.js reports for it, else sans-serif. Only proportions matter:
 * the measured widths are scaled to the run's real width.
 */
function runFont(page: any, styles: any, fontName: string): string {
  const generic = /^(serif|sans-serif|monospace)$/.test(styles?.[fontName]?.fontFamily) ? styles[fontName].fontFamily : 'sans-serif';
  try {
    if (page.commonObjs?.has?.(fontName)) {
      const f = page.commonObjs.get(fontName);
      if (f?.loadedName) return `100px "${f.loadedName}", ${generic}`;
    }
  } catch { /* not loaded yet */ }
  return `100px ${generic}`;
}

async function pdfWords(url: string, pageNo: number): Promise<Word[]> {
  const doc = await loadPdf(url);
  const page = await doc.getPage(pageNo);
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const ctx = measurer();
  const words: Omit<Word, 'start' | 'end'>[] = [];
  let line = 0;
  let lastY: number | null = null;
  for (const it of tc.items as any[]) {
    const str: string = it.str ?? '';
    if (!str.trim()) { if (it.hasEOL) lastY = null; continue; }
    const tx = pdfjs.Util.transform(vp.transform, it.transform);
    const fontH = Math.hypot(tx[2], tx[3]) || 10;
    const x0 = tx[4], baseline = tx[5];
    const width = (it.width ?? 0) * vp.scale;
    if (lastY !== null && Math.abs(baseline - lastY) > fontH * 0.5) line++;
    lastY = baseline;
    // Where character i starts within the run: the measured width of the text before it, scaled so the
    // whole run measures exactly the run's width (even spread when nothing can be measured).
    let at = (i: number) => (width * i) / Math.max(1, str.length);
    if (ctx) {
      ctx.font = runFont(page, (tc as any).styles, it.fontName);
      const full = ctx.measureText(str).width;
      if (full > 0) at = (i: number) => (i >= str.length ? width : (ctx.measureText(str.slice(0, i)).width / full) * width);
    }
    const lastEnd = str.trimEnd().length;
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(str))) {
      const a = at(m.index);
      // The last word of a run ends at the run's right edge (only spaces can follow it).
      const b = m.index + m[0].length >= lastEnd ? width : at(m.index + m[0].length);
      words.push({
        text: m[0], line,
        box: { x: (x0 + a) / vp.width, y: (baseline - fontH * 0.85) / vp.height, w: Math.max(0, b - a) / vp.width, h: (fontH * 1.1) / vp.height },
      });
    }
    if (it.hasEOL) { line++; lastY = null; }
  }
  page.cleanup();
  return withOffsets(words);
}

function withOffsets(words: Omit<Word, 'start' | 'end'>[]): Word[] {
  let pos = 0;
  let prevLine = -1;
  return words.map((w) => {
    if (prevLine !== -1) pos += 1; // a space or a line break between words
    prevLine = w.line;
    const out = { ...w, start: pos, end: pos + w.text.length };
    pos += w.text.length;
    return out;
  });
}

async function recognizedWords(url: string, pageNo: number): Promise<Omit<Word, 'start' | 'end'>[]> {
  const r = await fetch(url);
  if (!r.ok) return [];
  const data = await r.json();
  return (data.pages?.[String(pageNo)] ?? []) as Omit<Word, 'start' | 'end'>[];
}

/** Words of a page: the PDF's text layer, or text recognized at upload (images and scanned pages). */
export function pageWords(version: Version, page: number): Promise<Word[]> {
  const key = `${version.id}:${page}:${version.wordsUrl ?? ''}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      if (version.kind === 'pdf') {
        const w = await pdfWords(version.url, page).catch(() => [] as Word[]);
        if (w.length || !version.wordsUrl) return w;
      }
      if (!version.wordsUrl) return [];
      return withOffsets(await recognizedWords(version.wordsUrl, page).catch(() => []));
    })();
    cache.set(key, p);
  }
  return p;
}

export function usePageWords(version: Version, page: number, enabled: boolean) {
  const [words, setWords] = useState<Word[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setWords(null);
    pageWords(version, page).then((w) => live && setWords(w));
    return () => { live = false; };
  }, [version.id, version.wordsUrl, page, enabled]); // eslint-disable-line
  return words;
}

/** The word under a point, or the closest one within reach (fractions of the page). */
export function wordAt(words: Word[], x: number, y: number, reach = 0.03): number {
  let best = -1, bestD = Infinity;
  words.forEach((w, i) => {
    const dx = x < w.box.x ? w.box.x - x : x > w.box.x + w.box.w ? x - (w.box.x + w.box.w) : 0;
    const dy = y < w.box.y ? w.box.y - y : y > w.box.y + w.box.h ? y - (w.box.y + w.box.h) : 0;
    const d = Math.hypot(dx, dy * 2);
    if (d < bestD) { bestD = d; best = i; }
  });
  return bestD <= reach ? best : -1;
}

/** Bands over the selected words, one per line. */
function bands(sel: Word[]): Box[] {
  const byLine = new Map<number, Word[]>();
  for (const w of sel) byLine.set(w.line, [...(byLine.get(w.line) ?? []), w]);
  return [...byLine.values()].map((ws) => {
    const x1 = Math.min(...ws.map((w) => w.box.x)), y1 = Math.min(...ws.map((w) => w.box.y));
    const x2 = Math.max(...ws.map((w) => w.box.x + w.box.w)), y2 = Math.max(...ws.map((w) => w.box.y + w.box.h));
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  });
}

/** A highlight snapped to whole words, from the word at `a` to the word at `b`. Null when no text is there. */
export function highlightMark(words: Word[], a: [number, number], b: [number, number], page: number): Mark | null {
  let i = wordAt(words, a[0], a[1]);
  let j = wordAt(words, b[0], b[1]);
  if (i < 0 && j < 0) return null;
  if (i < 0) i = j;
  if (j < 0) j = i;
  const [from, to] = i <= j ? [i, j] : [j, i];
  const sel = words.slice(from, to + 1);
  const rects = bands(sel);
  const x1 = Math.min(...rects.map((r) => r.x)), y1 = Math.min(...rects.map((r) => r.y));
  const x2 = Math.max(...rects.map((r) => r.x + r.w)), y2 = Math.max(...rects.map((r) => r.y + r.h));
  const textOf = (ws: Word[]) => ws.map((w, k) => (k && ws[k - 1].line !== w.line ? '\n' : k ? ' ' : '') + w.text).join('');
  return {
    tool: 'highlight', page, rects, box: { x: x1, y: y1, w: x2 - x1, h: y2 - y1 },
    range: [sel[0].start, sel[sel.length - 1].end], text: textOf(sel),
    before: textOf(words.slice(Math.max(0, from - 6), from)), after: textOf(words.slice(to + 1, to + 7)),
  };
}
