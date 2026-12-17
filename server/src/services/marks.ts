import { str } from '../http/input.js';

export const MARK_TOOLS = new Set(['pen', 'box', 'arrow', 'highlight']);

export const clamp01 = (n: any) => Math.min(1, Math.max(0, Number(n) || 0));

export function cleanMarks(marks: any[]): any[] {
  if (!Array.isArray(marks)) return [];
  return marks.slice(0, 50).filter((m) => MARK_TOOLS.has(m?.tool)).map((m): any => {
    const points = Array.isArray(m.points) ? m.points.slice(0, 5000).filter((p: any) => Array.isArray(p)).map((p: any[]) => [clamp01(p[0]), clamp01(p[1]), clamp01(p[2] ?? 0.5)]) : [];
    let box: { x: number; y: number; w: number; h: number };
    if (points.length) {
      const xs = points.map((p: number[]) => p[0]);
      const ys = points.map((p: number[]) => p[1]);
      box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    } else box = { x: clamp01(m.box?.x), y: clamp01(m.box?.y), w: clamp01(m.box?.w), h: clamp01(m.box?.h) };
    const out: any = { tool: m.tool, box };
    if (m.tool === 'pen') out.points = points;
    if (m.tool === 'arrow') { out.start = [clamp01(m.start?.[0]), clamp01(m.start?.[1])]; out.end = [clamp01(m.end?.[0]), clamp01(m.end?.[1])]; }
    if (m.tool === 'highlight') {
      const rects = Array.isArray(m.rects) ? m.rects.slice(0, 300).map((r: any) => ({ x: clamp01(r?.x), y: clamp01(r?.y), w: clamp01(r?.w), h: clamp01(r?.h) })) : [];
      if (!rects.length) return null;
      Object.assign(out, {
        page: Math.max(1, Math.floor(Number(m.page)) || 1), rects,
        range: Array.isArray(m.range) ? [Math.max(0, Math.floor(Number(m.range[0])) || 0), Math.max(0, Math.floor(Number(m.range[1])) || 0)] : null,
        text: str(m.text).slice(0, 5000), before: str(m.before).slice(0, 500), after: str(m.after).slice(0, 500),
      });
    }
    return out;
  }).filter(Boolean);
}
