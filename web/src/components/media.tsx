import { useEffect, useRef } from 'react';
import { MarkShape } from '../canvas/MarkShapes';
import { renderPdf, renderPdfFit } from '../canvas/pdf';
import { Box, Mark, pageSize, paddedBox, Version } from '../canvas/types';

export function Thumb({ version, page = 1, max = 240 }: { version: Version; page?: number; max?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (version.kind === 'pdf' && ref.current) renderPdfFit(version.url, page, ref.current, max);
  }, [version.url, page, max, version.kind]);
  if (version.kind === 'pdf') return <canvas ref={ref} />;
  return <img src={version.displayUrl ?? version.url} alt="" loading="lazy" draggable={false} />;
}

/** The padded crop with the comment's marks drawn on it. Images use the stored crop; PDFs render the region. */
export function Crop({ version, page, box, marks, color, cropUrl, onClick, maxHeight = 200 }: {
  version: Version; page: number; box: Box; marks: Mark[]; color: string; cropUrl: string | null; onClick?: () => void; maxHeight?: number;
}) {
  const [W, H] = pageSize(version, page);
  const p = paddedBox(box);
  const aspect = (p.w * W) / (p.h * H);
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (version.kind !== 'pdf' || !canvas.current || !wrap.current) return;
    const dpr = window.devicePixelRatio || 1;
    const outW = wrap.current.clientWidth * dpr;
    const scale = outW / (p.w * W);
    let task: any;
    renderPdf(version.url, page, canvas.current, {
      scale, width: outW, height: outW / aspect, offsetX: p.x * W * scale, offsetY: p.y * H * scale,
    }).then((t) => { task = t; return t?.promise; }).catch(() => {});
    return () => task?.cancel?.();
  }, [version.url, page, p.x, p.y, p.w, p.h]); // eslint-disable-line

  const pt = (nx: number, ny: number): [number, number] => [((nx - p.x) / p.w) * 1000, ((ny - p.y) / p.h) * (1000 / aspect)];
  const src = cropUrl ?? (version.kind === 'image' ? version.displayUrl ?? version.url : null);
  const fromFull = !cropUrl && version.kind === 'image';

  return (
    <div ref={wrap} className="crop" style={{ aspectRatio: String(aspect), maxHeight, maxWidth: maxHeight * aspect }} onClick={onClick}>
      {version.kind === 'pdf' ? <canvas ref={canvas} /> : fromFull ? (
        <img src={src!} alt="" style={{ position: 'absolute', width: `${100 / p.w}%`, height: `${100 / p.h}%`, left: `${(-p.x / p.w) * 100}%`, top: `${(-p.y / p.h) * 100}%`, maxWidth: 'none' }} />
      ) : <img src={src!} alt="" />}
      <svg viewBox={`0 0 1000 ${1000 / aspect}`} preserveAspectRatio="none">
        {marks.map((m, i) => <MarkShape key={i} m={m} pt={pt} color={color} width={6} />)}
      </svg>
    </div>
  );
}
