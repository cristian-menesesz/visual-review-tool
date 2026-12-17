import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const docs = new Map<string, Promise<PDFDocumentProxy>>();

export function loadPdf(url: string) {
  let p = docs.get(url);
  if (!p) {
    p = pdfjs.getDocument({ url, isEvalSupported: false }).promise;
    docs.set(url, p);
  }
  return p;
}

/**
 * Renders (part of) a PDF page into a canvas.
 * `scale` is device pixels per PDF point; `offset` shifts the page so only the visible region is drawn,
 * which keeps text and shapes sharp at any zoom without huge canvases.
 */
export async function renderPdf(
  url: string, pageNo: number, canvas: HTMLCanvasElement,
  opts: { scale: number; width: number; height: number; offsetX?: number; offsetY?: number },
): Promise<RenderTask | null> {
  const doc = await loadPdf(url);
  const page = await doc.getPage(Math.min(pageNo, doc.numPages));
  const viewport = page.getViewport({ scale: opts.scale, offsetX: -(opts.offsetX ?? 0), offsetY: -(opts.offsetY ?? 0) });
  canvas.width = Math.max(1, Math.round(opts.width));
  canvas.height = Math.max(1, Math.round(opts.height));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const task = page.render({ canvasContext: ctx, viewport });
  return task;
}

/** Renders a whole page to fit within `max` device pixels on its longest side. */
export async function renderPdfFit(url: string, pageNo: number, canvas: HTMLCanvasElement, max: number) {
  const doc = await loadPdf(url);
  const page = await doc.getPage(Math.min(pageNo, doc.numPages));
  const vp1 = page.getViewport({ scale: 1 });
  const scale = max / Math.max(vp1.width, vp1.height);
  const viewport = page.getViewport({ scale });
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d')!;
  await page.render({ canvasContext: ctx, viewport }).promise.catch(() => {});
}
