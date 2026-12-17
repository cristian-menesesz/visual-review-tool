import { useEffect, useState } from 'react';
import { sameAspect, StageComment, Version } from '../canvas/types';
import type { SharedView } from '../canvas/Stage';
import { Thumb } from './media';
import { Avatar } from './ui';
import { t } from '../i18n';

export function ItemIndex({ items, selected, onSelect, badge, collapsed, tabs }: {
  items: any[]; selected: number; onSelect: (id: number, page?: number) => void;
  badge?: (item: any) => { count?: number; decision?: string; seen?: boolean };
  collapsed?: boolean;
  /** Design B: items as pill tabs (small thumbnail + title) for the top bar, instead of the left rail. */
  tabs?: boolean;
}) {
  if (tabs) {
    return (
      <div className="tabs" role="tablist">
        {items.map((it) => {
          const v = it.versions.at(-1);
          const b = badge?.(it) ?? {};
          return (
            <button key={it.id} role="tab" aria-selected={it.id === selected} className={`tab ${it.id === selected ? 'is-on' : ''}`} onClick={() => onSelect(it.id)} title={it.title}>
              <span className="tab-tn">{v && <Thumb version={v} max={56} />}</span>
              <span className="tab-t">{it.title}</span>
              {!!b.count && <span className="tab-n">{b.count}</span>}
              {b.decision && <span className="tab-d">{b.decision}</span>}
            </button>
          );
        })}
      </div>
    );
  }
  return (
    <div className={`ws-index ${collapsed ? 'collapsed' : ''}`}>
      {items.map((it) => {
        const v = it.versions.at(-1);
        const b = badge?.(it) ?? {};
        return (
          <button key={it.id} className={`idx ${it.id === selected ? 'on' : ''}`} onClick={() => onSelect(it.id)} title={it.title}>
            <div className="tn">
              {v && <Thumb version={v} max={160} />}
              {!!b.count && <span className="cnt">{b.count}</span>}
              {b.seen && <span className="seen">✓</span>}
              {b.decision && <span className="dec">{b.decision}</span>}
            </div>
            <div className="lbl"><span className="t">{it.title}</span>{v?.kind === 'pdf' && <span className="muted">{v.pageCount}p</span>}</div>
          </button>
        );
      })}
    </div>
  );
}

export function PeopleLegend({ people, hidden, toggle, earlier }: {
  people: { id: number; name: string; color: string }[]; hidden: Set<number>; toggle: (id: number) => void;
  /** "Show earlier marks": open comments from earlier versions, faint and dashed. Shown only when given. */
  earlier?: { on: boolean; toggle: () => void } | null;
}) {
  return (
    <div className="people">
      <span className="small muted">{t('People')}</span>
      {people.map((p) => (
        <button key={p.id} className={`person ${hidden.has(p.id) ? 'off' : ''}`} onClick={() => toggle(p.id)} aria-pressed={!hidden.has(p.id)}>
          <Avatar name={p.name} color={p.color} size={18} />{p.name}
        </button>
      ))}
      {earlier && (
        <label className="row small" style={{ gap: 4, cursor: 'pointer' }}>
          <input type="checkbox" checked={earlier.on} onChange={earlier.toggle} />{t('Show earlier marks')}
        </label>
      )}
    </div>
  );
}

/**
 * "Same as before (no new file)": the item is in this round, but its latest sent version came from an earlier round.
 * Works with the creator's and the reviewer's payloads (versions carry `roundNumber`).
 */
export function sameAsBefore(item: any, roundNumber: number | null | undefined) {
  if (!item || roundNumber == null || item.inRound === false || item.done) return false;
  const latest = (item.versions ?? []).filter((v: Version) => v.roundNumber != null).at(-1);
  return !!latest && latest.roundNumber! < roundNumber;
}

/**
 * Marks shown on the canvas: comments made on this version and page, in each person's color.
 * Earlier-version marks appear faint and dashed (only when the page shape matches), for the selected comment
 * or when "Show earlier marks" is on.
 */
export function stageCommentsFor(opts: {
  item: any; version: Version; page: number; comments: any[]; colorOf: (reviewerId: number) => string;
  hidden: Set<number>; selectedId?: number | null; showEarlier?: boolean; meId?: number; isNew?: (c: any) => boolean;
}): StageComment[] {
  const { item, version, page } = opts;
  const out: StageComment[] = [];
  for (const c of opts.comments) {
    if (c.state === 'draft' || opts.hidden.has(c.reviewerId)) continue;
    if (c.page !== page && !c.general) continue;
    const base = {
      id: c.id, number: c.number, color: opts.colorOf(c.reviewerId), marks: c.marks, box: c.box, general: c.general,
      isNew: opts.isNew?.(c), editable: opts.meId != null && c.reviewerId === opts.meId && c.state === 'saved',
    };
    if (c.versionId === version.id) { out.push(base); continue; }
    const from = item.versions.find((v: Version) => v.id === c.versionId);
    if (!from) continue;
    const open = ['open', 'not_yet', 'preferred_earlier', 'done', 'fix_list'].includes(c.status);
    if (!(c.id === opts.selectedId || (opts.showEarlier && open))) continue;
    if (c.general) { out.push({ ...base, faint: t('from v{n}', { n: from.number }) }); continue; }
    // Highlights appear only on the version they were made on (plus their crop).
    const marks = c.marks.filter((m: any) => m.tool !== 'highlight');
    if (marks.length && sameAspect(from, version, page)) out.push({ ...base, marks, faint: t('from v{n}', { n: from.number }) });
  }
  return out;
}

/** "Hold to see v1": press and hold the button (never the canvas), or hold O on a keyboard. */
export function HoldButton({ label, onHold }: { label: string; onHold: (holding: boolean) => void }) {
  useEffect(() => {
    const typing = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName ?? '');
    const down = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'o' && !e.repeat && !typing()) onHold(true); };
    const up = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'o') onHold(false); };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); onHold(false); };
  }, [onHold]);
  return (
    <button className="btn hold-btn no-stage"
      onPointerDown={(e) => { e.preventDefault(); (e.target as HTMLElement).setPointerCapture(e.pointerId); onHold(true); }}
      onPointerUp={() => onHold(false)} onPointerCancel={() => onHold(false)} onContextMenu={(e) => e.preventDefault()}>
      {t('Hold to see {label}', { label })}
    </button>
  );
}

export function PageControl({ page, count, onChange }: { page: number; count: number; onChange: (p: number) => void }) {
  if (count <= 1) return null;
  return (
    <div className="page-ctl no-stage">
      <button className="btn ghost sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>‹</button>
      <span className="small">{t('Page {page} of {count}', { page, count })}</span>
      <button className="btn ghost sm" disabled={page >= count} onClick={() => onChange(page + 1)}>›</button>
    </div>
  );
}

export function useHidden() {
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const toggle = (id: number) => setHidden((h) => { const n = new Set(h); n.has(id) ? n.delete(id) : n.add(id); return n; });
  return [hidden, toggle] as const;
}

/* ---------- Version compare: Flip (default), Slider, Overlay, Side by side ---------- */

export type CompareMode = 'flip' | 'slider' | 'overlay' | 'side';

/** Compare state for the current item. Different shapes (aspect ratio, per page for PDFs) allow side by side only. */
export function useCompare(item: any, version: Version | undefined, page: number, sentOnly = true) {
  const [mode, setMode] = useState<CompareMode>('flip');
  const [otherId, setOtherId] = useState<number | null>(null);
  const [value, setValue] = useState(50);
  const [sharedView, setSharedView] = useState<SharedView | undefined>(undefined);
  const earlier: Version[] = (item?.versions ?? []).filter((v: Version) => v.id !== version?.id && (!sentOnly || v.roundNumber != null) && v.number < (version?.number ?? 0));
  const other = earlier.find((v) => v.id === otherId) ?? earlier.at(-1) ?? null;
  const same = !!(other && version && page <= other.pageCount && sameAspect(other, version, page));
  const effective: CompareMode = !other ? 'flip' : !same ? 'side' : mode;
  useEffect(() => { setOtherId(null); setMode('flip'); setSharedView(undefined); }, [item?.id]);
  useEffect(() => { if (effective !== 'side') setSharedView(undefined); }, [effective]);
  return {
    mode: effective, other, same, value, setValue,
    stageCompare: other && same && (effective === 'slider' || effective === 'overlay') ? { mode: effective, other, value, onValue: setValue } as const : null,
    shared: effective === 'side' && same ? { view: sharedView, onView: setSharedView } : null,
    bar: other ? (
      <div className="compare-bar">
        <span className="small muted">{t('Compare')}</span>
        <div className="seg">
          {(['flip', 'slider', 'overlay', 'side'] as CompareMode[]).map((m) => (
            <button key={m} className={effective === m ? 'on' : ''} disabled={!same && m !== 'side'} onClick={() => setMode(m)}
              title={!same && m !== 'side' ? t('The versions have different shapes: side by side only') : undefined}>
              {{ flip: t('Flip'), slider: t('Slider'), overlay: t('Overlay'), side: t('Side by side') }[m]}
            </button>
          ))}
        </div>
        {earlier.length > 1 && (
          <select className="input" style={{ width: 'auto', padding: '2px 6px' }} value={other.id} onChange={(e) => setOtherId(Number(e.target.value))} aria-label={t('Compare with')}>
            {earlier.map((v) => <option key={v.id} value={v.id}>{t('with v{n}', { n: v.number })}</option>)}
          </select>
        )}
        {earlier.length === 1 && <span className="small" style={{ whiteSpace: 'nowrap' }}>{t('with v{n}', { n: other.number })}</span>}
        {effective === 'overlay' && (
          <label className="row small">v{version!.number} <input type="range" min={0} max={100} value={value} onChange={(e) => setValue(Number(e.target.value))} /> {value}%</label>
        )}
        {!same && <span className="small muted">{t('Different shape: side by side only')}</span>}
      </div>
    ) : null,
  };
}
