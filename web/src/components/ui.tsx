import { ReactNode, RefObject, useEffect, useRef, useState } from 'react';
import { t } from '../i18n';

/* ---------- Toasts ---------- */

type Toast = { id: number; text: string; action?: { label: string; run: () => void }; ms: number };
let push: ((t: Omit<Toast, 'id'>) => void) | null = null;
let seq = 0;

export function toast(text: string, opts: { action?: Toast['action']; ms?: number } = {}) {
  push?.({ text, action: opts.action, ms: opts.ms ?? 4000 });
}

export function ToastHost() {
  const [items, setItems] = useState<Toast[]>([]);
  useEffect(() => {
    push = (t) => {
      const id = ++seq;
      setItems((s) => [...s, { ...t, id }]);
      setTimeout(() => setItems((s) => s.filter((x) => x.id !== id)), t.ms);
    };
    return () => { push = null; };
  }, []);
  return (
    <div className="toasts" role="status">
      {items.map((t) => (
        <div key={t.id} className="toast">
          <span>{t.text}</span>
          {t.action && (
            <button className="link" onClick={() => { t.action!.run(); setItems((s) => s.filter((x) => x.id !== t.id)); }}>
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/* ---------- Modal (heavy actions always confirm here) ---------- */

export function Modal(props: {
  title: string; children: ReactNode; onClose: () => void;
  confirm?: { label: string; run: () => Promise<any> | void; danger?: boolean; disabled?: boolean };
  cancelLabel?: string; wide?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && props.onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, props.onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && props.onClose()}>
      <div className={`modal ${props.wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={props.title}
        onKeyDown={(e) => {
          // Enter in a one-line field confirms, except for destructive actions, which always need a click.
          const t = e.target as HTMLInputElement;
          if (e.key === 'Enter' && t.tagName === 'INPUT' && !['checkbox', 'radio', 'file'].includes(t.type) && !props.confirm?.danger) {
            e.preventDefault();
            confirmRef.current?.click();
          }
        }}>
        <h2>{props.title}</h2>
        <div className="modal-body">{props.children}</div>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button className="btn ghost" onClick={props.onClose} disabled={busy}>{props.cancelLabel ?? t('Back')}</button>
          {props.confirm && (
            <button
              ref={confirmRef}
              className={`btn ${props.confirm.danger ? 'danger' : 'primary'}`}
              disabled={busy || props.confirm.disabled}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await props.confirm!.run();
                } catch (e: any) {
                  setError(e.message ?? t('Something went wrong'));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? t('Working…') : props.confirm.label}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function Avatar({ name, color, size = 22 }: { name: string; color: string; size?: number }) {
  return (
    <span className="avatar" style={{ background: color, width: size, height: size, fontSize: size * 0.48 }} aria-hidden>
      {name.trim()[0]?.toUpperCase()}
    </span>
  );
}

export function Pill({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`pill tone-${tone}`}>{children}</span>;
}

export function useInterval(fn: () => void, ms: number) {
  useEffect(() => {
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  }, [fn, ms]);
}

/** Re-render periodically so relative times stay fresh. */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export const isPhone = () => window.matchMedia('(max-width: 760px)').matches;
export function useIsPhone() {
  const [p, setP] = useState(isPhone());
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 760px)');
    const on = () => setP(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return p;
}

/**
 * Closes a menu on Escape or on a pointer press outside it. `refs` are the menu and the button that opens it
 * (a press on the button toggles as before). A dialog open on top keeps the menu: Escape and clicks go to it.
 */
export function useDismiss(open: boolean, close: () => void, refs: RefObject<HTMLElement | null>[]) {
  useEffect(() => {
    if (!open) return;
    const dialogOpen = () => !!document.querySelector('.modal-backdrop');
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !dialogOpen()) close(); };
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (refs.some((r) => r.current?.contains(target))) return;
      if ((target as Element).closest?.('.modal-backdrop')) return;
      close();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown, true);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', onDown, true); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
}
