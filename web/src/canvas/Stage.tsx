import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IconFit, IconMinus, IconPlus } from '../components/Icons';
import { MarkShape } from './MarkShapes';
import { renderPdf, renderPdfFit } from './pdf';
import { Box, Mark, pageSize, StageComment, Tool, unionBox, Version } from './types';
import { highlightMark, usePageWords } from './text';
import { t, tn } from '../i18n';

export interface StageProps {
  version: Version;
  page: number;
  comments: StageComment[];
  selectedId?: number | null;
  /** A comment being hovered in the list: its marks light up. */
  hoverId?: number | null;
  draft?: { marks: Mark[]; color: string } | null;
  tool: Tool;
  onMark?: (m: Mark) => void;
  onMarkerClick?: (id: number) => void;
  onMarkTap?: (commentId: number) => void;
  /** Tapping (with Hand) any comment's mark that isn't editable by this person. */
  onMarkClick?: (commentId: number) => void;
  onDrawingChange?: (drawing: boolean) => void;
  /** When given, boxes and arrows in the draft get handles to adjust them. */
  onDraftEdit?: (marks: Mark[]) => void;
  /** Called when a highlighter drag found no text and became an area. */
  onNoText?: () => void;
  holdVersion?: Version | null;
  label: string;
  /** Jump to a region. With `pan`, only move (no zoom) so the box is visible; `bottomInset` px at the bottom are covered (a sheet). */
  focus?: { box: Box; key: number; pan?: boolean; bottomInset?: number } | null;
  checker?: boolean;
  /** Slider or Overlay compare with another version of the same shape. */
  compare?: { mode: 'slider' | 'overlay'; other: Version; value: number; onValue: (v: number) => void } | null;
  /** Shared view, so two panes (side by side) move together. */
  view?: SharedView;
  onView?: (v: SharedView) => void;
  children?: React.ReactNode;
}

export type View = { s: number; x: number; y: number };
/** A view shared by two panes, in screen terms (the page's on-screen width), so versions of different resolution line up. */
export type SharedView = { cw: number; x: number; y: number };
const EDGE = 16;
const TAP_PX = 6;
const TAP_SIZE = 36;
type Handle = { mi: number; k: number };

function moveHandle(m: Mark, k: number, p: [number, number]): Mark {
  if (m.tool === 'arrow') {
    const start = k === 0 ? p : m.start!, end = k === 1 ? p : m.end!;
    return { ...m, start, end, box: { x: Math.min(start[0], end[0]), y: Math.min(start[1], end[1]), w: Math.abs(end[0] - start[0]), h: Math.abs(end[1] - start[1]) } };
  }
  if (m.tool === 'box') {
    const b = m.box;
    const corners: [number, number][] = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
    const o = corners[(k + 2) % 4];
    return { ...m, box: { x: Math.min(o[0], p[0]), y: Math.min(o[1], p[1]), w: Math.abs(p[0] - o[0]), h: Math.abs(p[1] - o[1]) } };
  }
  return m;
}

function handlesOf(m: Mark): [number, number][] {
  if (m.tool === 'arrow' && m.start && m.end) return [m.start, m.end];
  if (m.tool === 'box') { const b = m.box; return [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]; }
  return [];
}

export function Stage(props: StageProps) {
  const { version, page } = props;
  const [W, H] = pageSize(version, page);
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [ownView, setOwnView] = useState<View>({ s: 1, x: 0, y: 0 });
  const view: View = props.view ? { s: props.view.cw / W, x: props.view.x, y: props.view.y } : ownView;
  const [fitS, setFitS] = useState(1);
  const [live, setLive] = useState<Mark | null>(null);
  const [mode, setMode] = useState<'none' | 'pan' | 'draw' | 'pinch' | 'handle'>('none');
  const [editing, setEditing] = useState<Mark[] | null>(null);
  // Words load as soon as marking is possible, so the first highlighter drag already snaps to them.
  const words = usePageWords(version, page, !!props.onMark);
  const [loupe, setLoupe] = useState<{ x: number; y: number; nx: number; ny: number } | null>(null);
  const [space, setSpace] = useState(false);
  const viewRef = useRef(view);
  viewRef.current = view;
  const onViewRef = useRef(props.onView);
  onViewRef.current = props.onView;
  const wRef = useRef(W);
  wRef.current = W;
  const setView = useCallback((u: View | ((v: View) => View)) => {
    const next = typeof u === 'function' ? u(viewRef.current) : u;
    viewRef.current = next;
    if (onViewRef.current) onViewRef.current({ cw: next.s * wRef.current, x: next.x, y: next.y });
    else setOwnView(next);
  }, []);

  /* ----- Fit on load / resize / item change ----- */
  const fit = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.clientWidth, h = el.clientHeight;
    const s = Math.min(w / W, h / H) * 0.92;
    setFitS(s);
    setView({ s, x: (w - W * s) / 2, y: (h - H * s) / 2 });
    lastSize.current = { w, h };
  }, [W, H]);
  const lastSize = useRef({ w: 0, h: 0 });
  // The notes in the canvas's top-right corner ("Same as before", "Fix list"…): whole-item markers drop below them.
  const [notes, setNotes] = useState<{ left: number; bottom: number } | null>(null);
  useLayoutEffect(() => {
    const host = ref.current;
    const el = host?.querySelector(':scope > .stage-notes, :scope > .stage-note') as HTMLElement | null;
    const next = el && el.offsetHeight ? { left: el.offsetLeft, bottom: el.offsetTop + el.offsetHeight } : null;
    if (next?.left !== notes?.left || next?.bottom !== notes?.bottom) setNotes(next);
  });

  useLayoutEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (!size.w) return;
    fit();
    // A focus asked for before the stage had a size (e.g. on mount) is applied once it has one.
    const f = props.focus;
    if (f && focusDone.current !== f.key) applyFocus(f, Math.min(size.w / W, size.h / H) * 0.92);
  }, [version.id, page, size.w > 0]); // eslint-disable-line
  // Joining or leaving a shared view (side by side): start from the whole page, fitted to this pane.
  const shared = !!props.onView;
  useLayoutEffect(() => { if (size.w) { const id = requestAnimationFrame(() => fit()); return () => cancelAnimationFrame(id); } }, [shared]); // eslint-disable-line
  // Window or panel resized: refit if the person was looking at the whole page; otherwise keep the same spot centred.
  useLayoutEffect(() => {
    const prev = lastSize.current;
    if (!size.w || !prev.w || (prev.w === size.w && prev.h === size.h)) return;
    const v = viewRef.current;
    // Mid-stroke (the phone sheet collapses while a finger draws): keep the item still under the finger.
    if (g.current.mode === 'draw') { lastSize.current = { w: size.w, h: size.h }; setFitS(Math.min(size.w / W, size.h / H) * 0.92); return; }
    // Panes that share a view (side by side) refit together whenever their size changes.
    if (props.onView || Math.abs(v.s - fitS) / fitS < 0.01) { fit(); return; }
    setFitS(Math.min(size.w / W, size.h / H) * 0.92);
    setView({ s: v.s, x: v.x + (size.w - prev.w) / 2, y: v.y + (size.h - prev.h) / 2 });
    lastSize.current = { w: size.w, h: size.h };
  }, [size.w, size.h]); // eslint-disable-line
  // A pan-only focus is kept for a moment while the layout settles (the sheet opening resizes the stage).
  useEffect(() => {
    const f = props.focus;
    if (f?.pan && Date.now() - focusAt.current < 800) applyFocus(f, fitS);
  }, [size.w, size.h]); // eslint-disable-line

  /* ----- Focus a region (jump to this spot) ----- */
  const focusDone = useRef<number | null>(null);
  const focusAt = useRef(0);
  const applyFocus = (f: NonNullable<StageProps['focus']>, fitScale: number) => {
    const el = ref.current;
    if (!el || !el.clientWidth) return;
    focusDone.current = f.key;
    const b = f.box;
    const w = el.clientWidth, h = Math.max(40, el.clientHeight - (f.bottomInset ?? 0));
    if (f.pan) {
      // Move just enough to keep the box in view, at the same zoom.
      const v = viewRef.current, m = 24;
      const x1 = v.x + b.x * W * v.s, x2 = v.x + (b.x + b.w) * W * v.s;
      const y1 = v.y + b.y * H * v.s, y2 = v.y + (b.y + b.h) * H * v.s;
      const dx = x2 - x1 > w - 2 * m ? w / 2 - (x1 + x2) / 2 : x1 < m ? m - x1 : x2 > w - m ? w - m - x2 : 0;
      const dy = y2 - y1 > h - 2 * m ? h / 2 - (y1 + y2) / 2 : y1 < m ? m - y1 : y2 > h - m ? h - m - y2 : 0;
      if (dx || dy) setView({ ...v, x: v.x + dx, y: v.y + dy });
      return;
    }
    const pad = 0.25;
    const bw = Math.max(b.w, 0.02) * (1 + 2 * pad) * W;
    const bh = Math.max(b.h, 0.02) * (1 + 2 * pad) * H;
    const s = Math.min(Math.max(Math.min(w / bw, h / bh), fitScale), fitScale * 6);
    const cx = (b.x + b.w / 2) * W, cy = (b.y + b.h / 2) * H;
    setView({ s, x: w / 2 - cx * s, y: h / 2 - cy * s });
  };
  useEffect(() => {
    if (!props.focus) return;
    focusAt.current = Date.now();
    if (!size.w) return; // not measured yet: the first fit applies it
    applyFocus(props.focus, fitS);
  }, [props.focus?.key]); // eslint-disable-line

  const maxS = Math.max(fitS * 2, 16);
  const minS = fitS * 0.25;
  const zoomAt = useCallback((factor: number, cx: number, cy: number) => {
    setView((v) => {
      const s = Math.min(maxS, Math.max(minS, v.s * factor));
      const k = s / v.s;
      return { s, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
    });
  }, [maxS, minS]);

  /* ----- Wheel: pan; Ctrl/pinch-trackpad: zoom ----- */
  useEffect(() => {
    const el = ref.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) * 0.004), e.clientX - r.left, e.clientY - r.top);
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  /* ----- Hold Space to pan ----- */
  useEffect(() => {
    const typing = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName ?? '');
    const down = (e: KeyboardEvent) => { if (e.code === 'Space' && !typing()) { e.preventDefault(); setSpace(true); } };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') setSpace(false); };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, []);

  /* ----- Esc cancels the mark being drawn (before the page's own Esc handling) ----- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !['draw', 'handle'].includes(g.current.mode)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      g.current.pointers.clear();
      g.current.handle = null;
      setLive(null);
      setEditing(null);
      setLoupe(null);
      setM('none');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }); // eslint-disable-line

  /* ----- Pointer handling ----- */
  const g = useRef({
    pointers: new Map<number, { x: number; y: number; type: string }>(),
    mode: 'none' as 'none' | 'pan' | 'draw' | 'pinch' | 'ignore' | 'handle',
    handle: null as Handle | null, editMarks: [] as Mark[],
    startView: view, start: { x: 0, y: 0 }, drawStart: 0, moved: 0,
    pts: [] as [number, number, number][], pinch: { d: 0, cx: 0, cy: 0 }, stylus: false,
  });
  const toItem = (sx: number, sy: number): [number, number] => {
    const v = viewRef.current;
    return [Math.min(1, Math.max(0, (sx - v.x) / (v.s * W))), Math.min(1, Math.max(0, (sy - v.y) / (v.s * H)))];
  };
  const local = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const setM = (m: typeof g.current.mode) => {
    g.current.mode = m;
    setMode(m === 'ignore' ? 'none' : m);
    props.onDrawingChange?.(m === 'draw');
  };

  const buildMark = (tool: Tool, pts: [number, number, number][]): Mark | null => {
    if (!pts.length) return null;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    const a = pts[0], b = pts[pts.length - 1];
    if (tool === 'pen') return { tool: 'pen', points: pts.map((p) => [round(p[0]), round(p[1]), round(p[2])]), box };
    if (tool === 'box') {
      const bx = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) };
      return { tool: 'box', box: bx };
    }
    if (tool === 'highlight') {
      const hm = words?.length ? highlightMark(words, [a[0], a[1]], [b[0], b[1]], page) : null;
      if (hm) return hm;
      // No text here: the drag becomes a box over the dragged area.
      return { tool: 'box', box: { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) } };
    }
    if (tool === 'arrow') {
      return { tool: 'arrow', start: [a[0], a[1]], end: [b[0], b[1]], box: { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) } };
    }
    return null;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const st = g.current;
    const handleEl = (e.target as HTMLElement).closest<HTMLElement>('[data-handle]');
    if (handleEl && props.draft && st.pointers.size === 0) {
      const [mi, k] = handleEl.dataset.handle!.split(':').map(Number);
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      st.pointers.set(e.pointerId, { ...local(e), type: e.pointerType });
      st.handle = { mi, k };
      st.editMarks = props.draft.marks;
      setM('handle');
      return;
    }
    if ((e.target as HTMLElement).closest('button, .no-stage')) return;
    const p = local(e);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    st.pointers.set(e.pointerId, { ...p, type: e.pointerType });
    if (e.pointerType === 'pen') st.stylus = true;

    if (st.pointers.size === 2) {
      // A stroke that gets a second finger within ~150 ms becomes pan/zoom.
      if (st.mode === 'draw' && performance.now() - st.drawStart > 150) return;
      setLive(null);
      const [p1, p2] = [...st.pointers.values()];
      st.pinch = { d: Math.hypot(p1.x - p2.x, p1.y - p2.y), cx: (p1.x + p2.x) / 2, cy: (p1.y + p2.y) / 2 };
      st.startView = viewRef.current;
      setM('pinch');
      return;
    }
    if (st.pointers.size > 2) return;

    st.start = p;
    st.moved = 0;
    st.startView = viewRef.current;
    const wantsPan = props.tool === 'hand' || space || e.button === 1 || (e.pointerType === 'touch' && st.stylus);
    if (wantsPan || !props.onMark) { setM('pan'); return; }
    const r = ref.current!.getBoundingClientRect();
    if (e.pointerType === 'touch' && (p.x < EDGE || p.x > r.width - EDGE)) { setM('ignore'); return; }
    st.drawStart = performance.now();
    st.pts = [[...toItem(p.x, p.y), e.pressure || 0.5]];
    setM('draw');
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const st = g.current;
    if (!st.pointers.has(e.pointerId)) return;
    const p = local(e);
    st.pointers.set(e.pointerId, { ...p, type: e.pointerType });
    st.moved = Math.max(st.moved, Math.hypot(p.x - st.start.x, p.y - st.start.y));
    if (st.mode === 'handle' && st.handle) {
      const { mi, k } = st.handle;
      st.editMarks = st.editMarks.map((m, i) => (i === mi ? moveHandle(m, k, toItem(p.x, p.y)) : m));
      setEditing(st.editMarks);
    } else if (st.mode === 'pan') {
      setView({ ...st.startView, x: st.startView.x + p.x - st.start.x, y: st.startView.y + p.y - st.start.y });
    } else if (st.mode === 'pinch' && st.pointers.size >= 2) {
      const [p1, p2] = [...st.pointers.values()];
      const d = Math.hypot(p1.x - p2.x, p1.y - p2.y);
      const cx = (p1.x + p2.x) / 2, cy = (p1.y + p2.y) / 2;
      const v0 = st.startView;
      const s = Math.min(maxS, Math.max(minS, v0.s * (d / (st.pinch.d || 1))));
      const k = s / v0.s;
      setView({ s, x: cx - (st.pinch.cx - v0.x) * k, y: cy - (st.pinch.cy - v0.y) * k });
    } else if (st.mode === 'draw') {
      const events = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [e.nativeEvent];
      const r = ref.current!.getBoundingClientRect();
      for (const ce of events) st.pts.push([...toItem(ce.clientX - r.left, ce.clientY - r.top), ce.pressure || 0.5]);
      if (props.tool === 'pen') setLive(buildMark('pen', st.pts));
      else setLive(buildMark(props.tool, [st.pts[0], st.pts[st.pts.length - 1]]));
      if (props.tool === 'highlight') { const last = st.pts[st.pts.length - 1]; setLoupe({ x: p.x, y: p.y, nx: last[0], ny: last[1] }); }
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const st = g.current;
    if (!st.pointers.has(e.pointerId)) return;
    st.pointers.delete(e.pointerId);
    if (st.mode === 'handle') {
      const changed = editing !== null;
      setEditing(null);
      st.handle = null;
      setM('none');
      if (changed) props.onDraftEdit?.(st.editMarks);
      return;
    }
    if (st.mode === 'pinch') {
      if (st.pointers.size === 0) setM('none');
      else { const [rest] = [...st.pointers.values()]; st.start = rest; st.startView = viewRef.current; g.current.mode = 'pan'; }
      return;
    }
    if (st.pointers.size > 0) return;
    if (st.mode === 'draw') {
      let mark: Mark | null;
      if (st.moved < TAP_PX) {
        // A single tap makes a small default-size region around the point.
        const [nx, ny] = st.pts[0];
        const v = viewRef.current;
        const hw = TAP_SIZE / 2 / (v.s * W), hh = TAP_SIZE / 2 / (v.s * H);
        mark = { tool: 'box', box: { x: Math.max(0, nx - hw), y: Math.max(0, ny - hh), w: hw * 2, h: hh * 2 } };
      } else mark = props.tool === 'pen' ? buildMark('pen', st.pts) : buildMark(props.tool, [st.pts[0], st.pts[st.pts.length - 1]]);
      if (props.tool === 'highlight' && st.moved >= TAP_PX) {
        if (mark?.tool !== 'highlight') props.onNoText?.();
      } else if (props.tool === 'highlight' && words?.length) {
        // A tap with the highlighter marks the word under it, when there is one.
        const hm = highlightMark(words, [st.pts[0][0], st.pts[0][1]], [st.pts[0][0], st.pts[0][1]], page);
        if (hm) mark = hm;
      }
      setLive(null);
      setLoupe(null);
      setM('none');
      if (mark) props.onMark?.(mark);
      return;
    }
    if (st.mode === 'pan' && st.moved < TAP_PX && (props.onMarkTap || props.onMarkClick)) {
      // Tapping one of your own saved marks with Hand reopens that comment; any other mark selects its comment.
      const [nx, ny] = toItem(st.start.x, st.start.y);
      const v = viewRef.current;
      const tol = 10 / (v.s * W);
      const hit = [...props.comments].reverse().find((c) => !c.general && c.marks.some((m) =>
        nx >= m.box.x - tol && nx <= m.box.x + m.box.w + tol && ny >= m.box.y - tol && ny <= m.box.y + m.box.h + tol));
      if (hit?.editable && props.onMarkTap) props.onMarkTap(hit.id);
      else if (hit) props.onMarkClick?.(hit.id);
    }
    setM('none');
  };

  const onPointerCancel = (e: React.PointerEvent) => {
    g.current.pointers.delete(e.pointerId);
    setLive(null);
    setEditing(null);
    setLoupe(null);
    setM('none');
  };

  /* ----- Geometry helpers ----- */
  const pt = useCallback((nx: number, ny: number): [number, number] => [view.x + nx * W * view.s, view.y + ny * H * view.s], [view, W, H]);

  /* ----- Markers with clustering ----- */
  const markers = useMemo(() => {
    const raw = props.comments.filter((c) => c.number != null && (c.box || c.general)).map((c) => {
      const pos = c.general ? pt(1, 0) : pt(c.box!.x, c.box!.y);
      return { c, x: pos[0], y: pos[1] };
    });
    const clusters: { items: typeof raw; x: number; y: number }[] = [];
    for (const m of raw) {
      const hit = clusters.find((k) => Math.hypot(k.x - m.x, k.y - m.y) < 26);
      if (hit && m.c.id !== props.selectedId && !hit.items.some((i) => i.c.id === props.selectedId)) hit.items.push(m);
      else clusters.push({ items: [m], x: m.x, y: m.y });
    }
    return clusters;
  }, [props.comments, pt, props.selectedId]);

  const zoomToCluster = (items: { c: StageComment }[]) => {
    const boxes = items.map((i) => i.c.box ?? { x: 0, y: 0, w: 1, h: 1 });
    const u = unionBox(boxes.map((b) => ({ tool: 'box', box: b }) as Mark))!;
    const w = ref.current!.clientWidth, h = ref.current!.clientHeight;
    const s = Math.min(maxS, Math.max(view.s * 2, Math.min(w / (u.w * W * 1.6 + 1), h / (u.h * H * 1.6 + 1))));
    setView({ s, x: w / 2 - (u.x + u.w / 2) * W * s, y: h / 2 - (u.y + u.h / 2) * H * s });
  };

  const draftMarks = editing ?? props.draft?.marks ?? [];
  const draftBox = draftMarks.length ? unionBox(draftMarks) : null;
  const shown = props.holdVersion ?? version;
  const cursor = mode === 'pan' ? 'panning' : props.tool === 'hand' || space || !props.onMark ? 'hand' : 'draw';

  return (
    <div
      ref={ref}
      className={`stage ${cursor}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        className={`content ${version.hasAlpha ? (props.checker ? 'checker' : 'neutral') : ''}`}
        style={{ left: view.x, top: view.y, width: W * view.s, height: H * view.s }}
      >
        {props.compare?.mode === 'overlay' ? (
          <>
            {/* Overlay: the new version on top of the old, at adjustable transparency. */}
            <Art version={props.compare.other} page={page} view={view} visible W={W} H={H} stage={size} />
            <div style={{ position: 'absolute', inset: 0, opacity: props.compare.value / 100 }}>
              <Art version={version} page={page} view={view} visible W={W} H={H} stage={size} />
            </div>
          </>
        ) : (
          <>
            {/* Both versions stay mounted so Flip is instant. */}
            <Art version={version} page={page} view={view} visible={shown === version} W={W} H={H} stage={size} />
            {props.holdVersion && <Art version={props.holdVersion} page={page} view={view} visible={shown !== version} W={W} H={H} stage={size} />}
            {props.compare?.mode === 'slider' && (
              <div style={{ position: 'absolute', inset: 0, clipPath: `inset(0 ${100 - props.compare.value}% 0 0)` }}>
                <Art version={props.compare.other} page={page} view={view} visible W={W} H={H} stage={size} />
              </div>
            )}
          </>
        )}
      </div>

      <svg className="marks" width={size.w} height={size.h}>
        <g style={{ mixBlendMode: 'multiply' }}>
          {props.comments.map((c) => (
            <g key={c.id} opacity={c.id === props.hoverId ? 1 : c.faint ? 0.6 : c.id === props.selectedId || props.selectedId == null ? 0.92 : 0.55}
              style={{ transition: 'opacity .15s', filter: c.id === props.hoverId ? 'drop-shadow(0 0 3px rgba(255,200,0,.95))' : undefined }}>
              {c.marks.map((m, i) => <MarkShape key={i} m={m} pt={pt} color={c.color} faint={!!c.faint} />)}
            </g>
          ))}
          {props.draft && draftMarks.map((m, i) => <MarkShape key={`d${i}`} m={m} pt={pt} color={props.draft!.color} />)}
          {live && <MarkShape m={live} pt={pt} color={props.draft?.color ?? '#e5484d'} />}
        </g>
        {draftBox && (() => {
          const [x1, y1] = pt(draftBox.x, draftBox.y);
          const [x2, y2] = pt(draftBox.x + draftBox.w, draftBox.y + draftBox.h);
          return <rect x={x1 - 8} y={y1 - 8} width={x2 - x1 + 16} height={y2 - y1 + 16} rx={6} fill="none" stroke="#1b1a18" strokeWidth={1.25} strokeDasharray="5 4" />;
        })()}
      </svg>

      {props.onDraftEdit && !props.holdVersion && mode !== 'draw' && mode !== 'pinch' && draftMarks.flatMap((m, mi) => handlesOf(m).map(([hx, hy], k) => {
        const [x, y] = pt(hx, hy);
        return <div key={`h${mi}:${k}`} className="mark-handle" data-handle={`${mi}:${k}`} style={{ left: x, top: y }} title={t('Drag to adjust')} />;
      }))}

      {mode !== 'draw' && markers.map((k, i) => {
        // Whole-item markers hang inside the page's top-right corner, kept within the canvas.
        const general = k.items.every((m) => m.c.general);
        const gx = Math.min(k.x, size.w - 4);
        const at = general
          ? { left: gx, top: notes && gx > notes.left && k.y < notes.bottom + 4 ? notes.bottom + 4 : Math.max(k.y, 4) }
          : { left: k.x, top: k.y };
        if (k.items.length > 1) {
          return (
            <button key={`k${i}`} className={`marker ${general ? 'general' : ''}`} style={at} onClick={() => zoomToCluster(k.items)} title={tn(k.items.length, '{n} comment', '{n} comments')}>
              <span style={{ background: '#1b1a18' }}>{k.items.length}</span>
            </button>
          );
        }
        const { c } = k.items[0];
        return (
          <button key={c.id} className={`marker ${c.faint ? 'faint' : ''} ${c.id === props.selectedId ? 'sel' : ''} ${general ? 'general' : ''}`}
            style={at} onClick={() => props.onMarkerClick?.(c.id)} title={c.faint ?? t('Comment {n}', { n: c.number })}>
            <span style={{ background: c.color }}>{c.faint ? `${c.number}·${c.faint}` : c.number}</span>
            {c.isNew && <i className="new-dot" />}
          </button>
        );
      })}

      {props.compare?.mode === 'slider' && <SliderKnob x={view.x + W * view.s * props.compare.value / 100} top={view.y} height={H * view.s}
        toValue={(clientX) => { const r = ref.current!.getBoundingClientRect(); return Math.min(100, Math.max(0, ((clientX - r.left - view.x) / (W * view.s)) * 100)); }}
        onValue={props.compare.onValue} left={`v${props.compare.other.number}`} right={`v${version.number}`} />}
      {loupe && <Loupe at={loupe} host={ref} />}
      <div className="version-label">{props.holdVersion ? t('v{n} (holding)', { n: props.holdVersion.number }) : props.compare?.mode === 'overlay' ? t('v{a} over v{b}', { a: version.number, b: props.compare.other.number }) : props.label}</div>
      <div className="zoom-ctl no-stage">
        <button onClick={() => zoomAt(1 / 1.4, size.w / 2, size.h / 2)} aria-label={t('Zoom out')}><IconMinus /></button>
        <button className="pct" onClick={fit} title={t('Fit')}>{Math.round(view.s * 100)}%</button>
        <button onClick={() => zoomAt(1.4, size.w / 2, size.h / 2)} aria-label={t('Zoom in')}><IconPlus /></button>
        <button onClick={fit} aria-label={t('Fit')} title={t('Fit')}><IconFit /></button>
      </div>
      {props.children}
    </div>
  );
}

const round = (n: number) => Math.round(n * 10000) / 10000;

/** A small magnifier above the finger while highlighting, copied from what's on screen. */
function Loupe({ at, host }: { at: { x: number; y: number; nx: number; ny: number }; host: React.RefObject<HTMLDivElement | null> }) {
  const c = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = host.current;
    const cv = c.current;
    if (!el || !cv) return;
    const ctx = cv.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1;
    cv.width = 160 * dpr; cv.height = 80 * dpr;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, cv.width, cv.height);
    const src = (el.querySelector('.content canvas.pdf-sharp[style*="visible"]') as HTMLCanvasElement | null)
      ?? (el.querySelector('.content img.art') as HTMLImageElement | null) ?? (el.querySelector('.content canvas.pdf-base') as HTMLCanvasElement | null);
    if (!src) return;
    const sw = src instanceof HTMLImageElement ? src.naturalWidth : src.width;
    const sh = src instanceof HTMLImageElement ? src.naturalHeight : src.height;
    const content = el.querySelector('.content') as HTMLElement;
    const cw = content.clientWidth, ch = content.clientHeight;
    // Source pixels per screen pixel, for the element that is drawn (the sharp PDF layer covers only the visible part).
    let sx: number, sy: number, k: number;
    if (src.classList.contains('pdf-sharp')) {
      const left = parseFloat(src.style.left) || 0, top = parseFloat(src.style.top) || 0;
      k = src.width / (parseFloat(src.style.width) || 1);
      sx = (at.nx * cw - left) * k; sy = (at.ny * ch - top) * k;
    } else {
      k = sw / cw;
      sx = at.nx * sw; sy = at.ny * sh;
    }
    const zoom = 2;
    const w = (160 / zoom) * k, h = (80 / zoom) * k;
    try { ctx.drawImage(src, sx - w / 2, sy - h / 2, w, h, 0, 0, cv.width, cv.height); } catch { /* not ready */ }
  }, [at, host]);
  return <canvas ref={c} className="loupe" style={{ left: at.x - 80, top: at.y - 120 }} />;
}

function SliderKnob({ x, top, height, toValue, onValue, left, right }: { x: number; top: number; height: number; toValue: (clientX: number) => number; onValue: (v: number) => void; left: string; right: string }) {
  return (
    <div className="slider-divider no-stage" style={{ left: x, top, height }}
      onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); onValue(toValue(e.clientX)); }}
      onPointerMove={(e) => { if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) onValue(toValue(e.clientX)); }}>
      <span className="knob">‹ ›</span>
      <span className="side l">{left}</span><span className="side r">{right}</span>
    </div>
  );
}

/* ---------- The work itself: never filtered, tinted or dimmed ---------- */

function Art({ version, page, view, visible, W, H, stage }: { version: Version; page: number; view: View; visible: boolean; W: number; H: number; stage: { w: number; h: number } }) {
  return version.kind === 'pdf'
    ? <PdfArt version={version} page={page} view={view} visible={visible} W={W} H={H} stage={stage} />
    : <ImageArt version={version} view={view} visible={visible} W={W} stage={stage} />;
}

function ImageArt({ version, view, visible, W, stage }: { version: Version; view: View; visible: boolean; W: number; stage: { w: number; h: number } }) {
  const dpr = window.devicePixelRatio || 1;
  const longest = Math.max(version.width, version.height);
  const displayScale = version.displayUrl ? Math.min(1, 2560 / longest) : 1;
  const screenPxPerImagePx = (view.s * dpr * W) / version.width;
  const zoomedIn = !!version.displayUrl && screenPxPerImagePx > displayScale * 1.05;
  // Huge images load in tiles over the display copy; without tiles (yet), the whole original loads once.
  const tiled = zoomedIn && !!version.tilesBase;
  const needOriginal = zoomedIn && !tiled && !version.cmyk;
  const [origReady, setOrigReady] = useState(false);
  useEffect(() => {
    if (!needOriginal || origReady) return;
    const img = new Image();
    img.onload = () => setOrigReady(true);
    img.src = version.url;
  }, [needOriginal, origReady, version.url]);
  // Beyond 100% the real pixels show as crisp squares, not blur.
  const pixelated = screenPxPerImagePx > 1.01;
  const src = version.displayUrl && !(needOriginal && origReady) ? version.displayUrl : version.url;
  return (
    <>
      <img className="art" src={src} alt="" draggable={false}
        style={{ visibility: visible ? 'visible' : 'hidden', imageRendering: pixelated && !tiled ? 'pixelated' : 'auto' }} />
      {tiled && visible && <Tiles version={version} view={view} stage={stage} pixelated={pixelated} />}
    </>
  );
}

/** The visible tiles at the level the screen can show. The display copy underneath is the soft loading state. */
function Tiles({ version, view, stage, pixelated }: { version: Version; view: View; stage: { w: number; h: number }; pixelated: boolean }) {
  const dpr = window.devicePixelRatio || 1;
  const maxLevel = Math.ceil(Math.log2(Math.max(version.width, version.height)));
  const imgPerDevicePx = 1 / (view.s * dpr);
  const d = Math.max(0, Math.floor(Math.log2(Math.max(1, imgPerDevicePx))));
  const level = maxLevel - d;
  const step = 512 * 2 ** d; // image pixels per tile at this level
  const k = view.s; // content pixels per image pixel
  const x0 = Math.max(0, -view.x / k), y0 = Math.max(0, -view.y / k);
  const x1 = Math.min(version.width, (stage.w - view.x) / k), y1 = Math.min(version.height, (stage.h - view.y) / k);
  if (x1 <= x0 || y1 <= y0) return null;
  const tiles: React.ReactElement[] = [];
  for (let row = Math.floor(y0 / step); row * step < y1; row++) {
    for (let col = Math.floor(x0 / step); col * step < x1; col++) {
      const w = Math.min(step, version.width - col * step), h = Math.min(step, version.height - row * step);
      tiles.push(
        <img key={`${level}/${col}_${row}`} className="tile" alt="" draggable={false} src={`${version.tilesBase}/${level}/${col}_${row}.${version.tileFormat === 'png' ? 'png' : 'jpeg'}`}
          onLoad={(e) => ((e.target as HTMLImageElement).style.opacity = '1')}
          style={{ left: col * step * k, top: row * step * k, width: w * k, height: h * k, imageRendering: pixelated ? 'pixelated' : 'auto' }} />,
      );
    }
  }
  return <>{tiles}</>;
}

function PdfArt({ version, page, view, visible, W, H, stage }: { version: Version; page: number; view: View; visible: boolean; W: number; H: number; stage: { w: number; h: number } }) {
  const base = useRef<HTMLCanvasElement>(null);
  const sharp = useRef<HTMLCanvasElement>(null);
  const [sharpRect, setSharpRect] = useState<{ left: number; top: number; key: string } | null>(null);
  const viewKey = `${view.s.toFixed(4)}:${view.x.toFixed(1)}:${view.y.toFixed(1)}:${stage.w}x${stage.h}`;

  useEffect(() => {
    if (base.current) renderPdfFit(version.url, page, base.current, 1600);
  }, [version.url, page]);

  // Render only the visible part of the page at the current zoom, after movement settles.
  useEffect(() => {
    if (!visible || !stage.w) return;
    let task: any = null;
    let cancelled = false;
    const t = setTimeout(async () => {
      const dpr = window.devicePixelRatio || 1;
      const left = Math.max(0, -view.x), top = Math.max(0, -view.y);
      const right = Math.min(W * view.s, stage.w - view.x), bottom = Math.min(H * view.s, stage.h - view.y);
      if (right <= left || bottom <= top || !sharp.current) return;
      const canvas = sharp.current;
      task = await renderPdf(version.url, page, canvas, {
        scale: (view.s * dpr * W) / W, width: (right - left) * dpr, height: (bottom - top) * dpr, offsetX: left * dpr, offsetY: top * dpr,
      });
      try { await task?.promise; } catch { return; }
      if (cancelled) return;
      canvas.style.width = `${right - left}px`;
      canvas.style.height = `${bottom - top}px`;
      setSharpRect({ left, top, key: viewKey });
    }, 140);
    return () => { cancelled = true; clearTimeout(t); task?.cancel?.(); };
  }, [viewKey, version.url, page, visible]); // eslint-disable-line

  return (
    <div style={{ visibility: visible ? 'visible' : 'hidden', position: 'absolute', inset: 0 }}>
      <canvas ref={base} className="pdf-base" />
      <canvas ref={sharp} className="pdf-sharp"
        style={{ left: sharpRect?.left ?? 0, top: sharpRect?.top ?? 0, visibility: sharpRect?.key === viewKey ? 'visible' : 'hidden' }} />
    </div>
  );
}
