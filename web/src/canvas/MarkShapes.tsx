import getStroke from 'perfect-freehand';
import { Mark } from './types';

type Pt = (nx: number, ny: number) => [number, number];

function strokePath(points: [number, number][]) {
  if (!points.length) return '';
  const d = points.reduce(
    (acc, [x0, y0], i, arr) => {
      const [x1, y1] = arr[(i + 1) % arr.length];
      acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
      return acc;
    },
    ['M', ...points[0], 'Q'] as (string | number)[],
  );
  d.push('Z');
  return d.join(' ');
}

/** Draws one mark in screen space. Marks are always redrawn from stored points, so they're sharp at any zoom. */
export function MarkShape({ m, pt, color, faint, width = 4 }: { m: Mark; pt: Pt; color: string; faint?: boolean; width?: number }) {
  const dash = faint ? '6 5' : undefined;
  if (m.tool === 'pen' && m.points?.length) {
    if (faint) {
      const d = m.points.map((p, i) => `${i ? 'L' : 'M'}${pt(p[0], p[1]).join(',')}`).join(' ');
      return <path d={d} fill="none" stroke={color} strokeWidth={2} strokeDasharray={dash} strokeLinecap="round" />;
    }
    const pts = m.points.map((p) => [...pt(p[0], p[1]), p[2]]);
    const outline = getStroke(pts, { size: width, thinning: 0.45, smoothing: 0.6, streamline: 0.4, simulatePressure: pts.every((p) => p[2] === 0.5) });
    return <path d={strokePath(outline as [number, number][])} fill={color} />;
  }
  if (m.tool === 'highlight' && m.rects?.length) {
    return (
      <g>
        {m.rects.map((r, i) => {
          const [x1, y1] = pt(r.x, r.y);
          const [x2, y2] = pt(r.x + r.w, r.y + r.h);
          return <rect key={i} x={x1 - 1} y={y1} width={Math.max(2, x2 - x1 + 2)} height={Math.max(2, y2 - y1)} rx={2}
            fill={color} fillOpacity={faint ? 0.12 : 0.3} stroke={faint ? color : 'none'} strokeDasharray={dash} />;
        })}
      </g>
    );
  }
  if (m.tool === 'box') {
    const [x1, y1] = pt(m.box.x, m.box.y);
    const [x2, y2] = pt(m.box.x + m.box.w, m.box.y + m.box.h);
    return (
      <rect x={x1} y={y1} width={Math.max(2, x2 - x1)} height={Math.max(2, y2 - y1)} rx={3}
        fill="none" stroke={color} strokeWidth={faint ? 2 : 2.5} strokeDasharray={dash} />
    );
  }
  if (m.tool === 'arrow' && m.start && m.end) {
    const [x1, y1] = pt(m.start[0], m.start[1]);
    const [x2, y2] = pt(m.end[0], m.end[1]);
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const len = Math.hypot(x2 - x1, y2 - y1);
    const head = Math.min(16, Math.max(9, len * 0.3));
    const a1 = [x2 - head * Math.cos(ang - 0.45), y2 - head * Math.sin(ang - 0.45)];
    const a2 = [x2 - head * Math.cos(ang + 0.45), y2 - head * Math.sin(ang + 0.45)];
    return (
      <g stroke={color} strokeWidth={faint ? 2 : 3} strokeLinecap="round" strokeLinejoin="round" fill="none" strokeDasharray={dash}>
        <line x1={x1} y1={y1} x2={x2} y2={y2} />
        <polyline points={`${a1.join(',')} ${x2},${y2} ${a2.join(',')}`} />
      </g>
    );
  }
  return null;
}
