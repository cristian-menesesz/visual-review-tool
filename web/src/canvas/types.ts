export type Tool = 'hand' | 'pen' | 'box' | 'arrow' | 'highlight';

export interface Box { x: number; y: number; w: number; h: number }

export interface Mark {
  tool: 'pen' | 'box' | 'arrow' | 'highlight';
  /** [x, y, pressure] as fractions of the item */
  points?: [number, number, number][];
  box: Box;
  start?: [number, number];
  end?: [number, number];
  /** Highlights: the page, the character range in the page's text, the bands over the words, and the text with a few words around it. */
  page?: number;
  range?: [number, number];
  rects?: Box[];
  text?: string;
  before?: string;
  after?: string;
}

export interface Version {
  id: number; number: number; kind: 'image' | 'pdf'; url: string; displayUrl: string | null;
  width: number; height: number; pageCount: number; pages: [number, number][] | null;
  cmyk: boolean; hasAlpha: boolean; roundNumber: number | null; originalName: string;
  textState?: string; wordsUrl?: string | null; tilesBase?: string | null; tileFormat?: string;
}

export interface StageComment {
  id: number; number: number | null; color: string; marks: Mark[]; box: Box | null; general: boolean;
  faint?: string | null; isNew?: boolean; editable?: boolean;
}

export function pageSize(v: Version, page: number): [number, number] {
  if (v.kind === 'pdf' && v.pages) return v.pages[Math.min(page, v.pages.length) - 1];
  return [v.width, v.height];
}

export function sameAspect(a: Version, b: Version, page = 1) {
  const [aw, ah] = pageSize(a, page);
  const [bw, bh] = pageSize(b, page);
  return Math.abs(aw / ah - bw / bh) < 0.01;
}

export function unionBox(marks: Mark[]): Box | null {
  if (!marks.length) return null;
  const x1 = Math.min(...marks.map((m) => m.box.x));
  const y1 = Math.min(...marks.map((m) => m.box.y));
  const x2 = Math.max(...marks.map((m) => m.box.x + m.box.w));
  const y2 = Math.max(...marks.map((m) => m.box.y + m.box.h));
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** Same padding rule as the server's crop (provisional values). */
export function paddedBox(b: Box): Box {
  const w = Math.min(Math.max(b.w * 1.7, 0.18), 1);
  const h = Math.min(Math.max(b.h * 1.7, 0.18), 1);
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  return { x: Math.min(Math.max(cx - w / 2, 0), 1 - w), y: Math.min(Math.max(cy - h / 2, 0), 1 - h), w, h };
}
