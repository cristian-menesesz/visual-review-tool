import { useRef, useState } from 'react';
import { Version } from '../canvas/types';
import { commentLabel, commentText, historyNoteText, nameList, shortTime } from '../format';
import { Crop } from './media';
import { Avatar, Pill, toast, useDismiss } from './ui';
import { ClipRow } from './voice';
import { t } from '../i18n';

export interface CardCtx {
  view: 'creator' | 'reviewer';
  meId?: number;
  isApprover?: boolean;
  creatorName: string;
  approverName?: string;
  people: { id: number; name: string; color: string; role: string; removed?: boolean }[];
  versionById: (id: number) => Version | undefined;
  itemDecision?: string | null;
  canWrite: boolean; // threads open
  roundOpen: boolean;
  /** The current round's number (creator view): a done mark from an earlier round can no longer be undone. */
  roundNumber?: number;
}

export interface CardActions {
  reply: (text: string, ask: { targetKind: 'creator' | 'reviewer'; targetReviewerId?: number } | null) => Promise<any>;
  clearQuestion?: () => Promise<any>;
  done?: (done: boolean, note?: string) => Promise<any>;
  check?: (result: 'fixed' | 'not_yet' | 'preferred_earlier') => Promise<any>;
  skip?: (undo: boolean) => Promise<any>;
  edit?: () => void;
  remove?: () => void;
  select?: () => void;
  /** Hovering the card lights up its marks on the canvas. */
  hover?: (on: boolean) => void;
}

export function CommentCard({ c, ctx, act, selected, expanded }: { c: any; ctx: CardCtx; act: CardActions; selected?: boolean; expanded?: boolean }) {
  const author = ctx.people.find((p) => p.id === c.reviewerId);
  const color = author?.color ?? '#888';
  const label = commentLabel(c, ctx.view, { approverName: ctx.approverName, creatorName: ctx.creatorName, meId: ctx.meId, itemDecision: ctx.itemDecision });
  const version = ctx.versionById(c.versionId);
  const mine = ctx.meId === c.reviewerId;
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const wrap = (fn?: () => Promise<any>) => async () => { if (!fn) return; setBusy(true); try { await fn(); } finally { setBusy(false); } };
  const history = [historyNoteText(c.historyNote), c.edited ? t('edited') : null, c.sentAt ? t('sent {time}', { time: shortTime(c.sentAt, { standalone: false }) }) : null].filter(Boolean).join(' · ');
  const coReviewers = ctx.people.filter((p) => !p.removed && p.id !== ctx.meId).map((p) => p.name);
  // The pill already says "Not sent yet": the line adds who can see it.
  const unsentNote = coReviewers.length ? t('Visible to {names}', { names: nameList(coReviewers) }) : '';
  // A reply typed before the thread closed (archived or completed) is offered for copying.
  const orphanReply = !ctx.canWrite && !!localStorage.getItem(`reply:${c.id}`);
  // The creator can undo "done" until the next version is sent (the server refuses after that).
  const doneIn = c.events?.filter((e: any) => String(e.event).startsWith('marked done')).at(-1)?.round_number;
  const doneFinal = ctx.roundNumber != null && doneIn != null && doneIn !== ctx.roundNumber;
  const checkable = ctx.view === 'reviewer' && ctx.roundOpen && (mine || ctx.isApprover) && ['done', 'fixed', 'not_yet', 'preferred_earlier'].includes(c.status) && c.state === 'sent';

  return (
    <div className={`ccard ${selected ? 'sel' : ''}`} data-comment-id={c.id} onMouseEnter={() => act.hover?.(true)} onMouseLeave={() => act.hover?.(false)} onClick={(e) => { if (!(e.target as HTMLElement).closest('button, textarea, input, select, .crop')) act.select?.(); }}>
      <div className="head">
        <Avatar name={c.author} color={color} />
        <span className="num">#{c.number ?? '–'}</span>
        <span className="small grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: '5em' }}>
          {c.author}{c.general ? ` · ${t('whole item')}` : ''}{c.round ? ` · ${t('R{n}', { n: c.round })}` : ''}
        </span>
        <Pill tone={label.tone}>{label.text}</Pill>
      </div>

      {version && c.box && !c.general && (
        <Crop version={version} page={c.page} box={c.box} marks={c.marks} color={color} cropUrl={c.cropUrl} onClick={act.select} maxHeight={expanded ? 260 : 150} />
      )}
      {c.text ? <div className="text">{commentText(c.text)}</div> : !c.clips?.length && <div className="muted small">{c.marks.length ? t('Marks only, no words') : ''}</div>}
      {c.clips?.map((k: any) => <ClipRow key={k.id} clip={k} />)}
      {history && <div className="history">{history}{c.state === 'saved' && mine && unsentNote ? ` · ${unsentNote}` : ''}</div>}
      {!history && c.state === 'saved' && mine && unsentNote && <div className="history">{unsentNote}</div>}

      {checkable && (
        <div className="col">
          <div className="check-btns">
            <button className={`btn ${c.status === 'fixed' ? 'primary' : ''}`} disabled={busy} onClick={wrap(() => act.check!('fixed'))}>✓ {t('Fixed')}</button>
            <button className={`btn ${c.status === 'not_yet' ? 'primary' : ''}`} disabled={busy} onClick={wrap(() => act.check!('not_yet'))}>✗ {t('Not yet')}</button>
            <MoreMenu items={[{ label: t('I preferred the earlier version'), run: () => act.check!('preferred_earlier') }]} />
          </div>
        </div>
      )}

      <div className="row" style={{ flexWrap: 'wrap' }}>
        {mine && c.state !== 'sent' && act.edit && <button className="btn sm" onClick={act.edit}>{t('Edit')}</button>}
        {mine && c.state !== 'sent' && act.remove && <DeleteButton c={c} onDelete={act.remove} />}
        {ctx.view === 'creator' && act.done && c.state === 'sent' && (
          c.status === 'done'
            ? !doneFinal && <button className="btn sm" disabled={busy} onClick={wrap(() => act.done!(false))}>{t('Undo done')}</button>
            : ['open', 'not_yet', 'preferred_earlier', 'fix_list'].includes(c.status) && (noteOpen
              ? null
              : <button className="btn sm primary" disabled={busy} onClick={() => setNoteOpen(true)}>{t('Mark done')}</button>)
        )}
        {ctx.isApprover && act.skip && c.state === 'sent' && (
          c.status === 'skipped'
            ? <button className="btn sm ghost" onClick={wrap(() => act.skip!(true))}>{t('Undo skip')}</button>
            : ['open', 'not_yet', 'preferred_earlier', 'fix_list'].includes(c.status) && ctx.itemDecision !== 'approve' && <button className="btn sm ghost" onClick={wrap(() => act.skip!(false))}>{t('Skip this change')}</button>
        )}
        {c.question && act.clearQuestion && <button className="btn sm ghost" onClick={wrap(act.clearQuestion)}>{t('Clear question')}</button>}
        {!expanded && ctx.canWrite && c.state !== 'draft' && act.select && <button className="btn sm ghost" onClick={act.select}>{c.replies.length ? t('Reply ({n})', { n: c.replies.length }) : t('Reply')}</button>}
      </div>
      {noteOpen && (
        <div className="col">
          <textarea className="textarea" placeholder={t('Optional note (posted as your reply)')} value={note} onChange={(e) => setNote(e.target.value)} style={{ minHeight: 50 }} />
          <div className="row">
            <button className="btn sm primary" disabled={busy} onClick={wrap(async () => { await act.done!(true, note); setNoteOpen(false); setNote(''); })}>{t('Mark done')}</button>
            <button className="btn sm ghost" onClick={() => setNoteOpen(false)}>{t('Cancel')}</button>
          </div>
        </div>
      )}

      {(expanded || c.replies.length > 0 || orphanReply) && c.state !== 'draft' && (
        <Thread c={c} ctx={ctx} act={act} expanded={!!expanded} />
      )}
    </div>
  );
}

function DeleteButton({ c, onDelete }: { c: any; onDelete: () => void }) {
  const blocked = c.replies.some((r: any) => r.reviewerId !== c.reviewerId);
  const by = c.replies.find((r: any) => r.reviewerId !== c.reviewerId)?.author;
  return (
    <button className="btn sm ghost" disabled={blocked} title={blocked ? (by === 'creator' ? t("Can't delete: the creator replied. You can still edit it.") : t("Can't delete: {name} replied. You can still edit it.", { name: by })) : ''} onClick={onDelete}>
      {blocked ? (by === 'creator' ? t("Can't delete: the creator replied") : t("Can't delete: {name} replied", { name: by })) : t('Discard')}
    </button>
  );
}

export function MoreMenu({ items }: { items: { label: string; run: () => any }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), [ref]);
  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <button className="btn" onClick={() => setOpen(!open)} aria-label={t('More')}>⋯</button>
      {open && (
        <div className="card" style={{ position: 'absolute', right: 0, top: 40, zIndex: 10, padding: 4, width: 240, boxShadow: 'var(--shadow)' }}>
          {items.map((i) => <button key={i.label} className="btn ghost" style={{ width: '100%', justifyContent: 'flex-start' }} onClick={() => { setOpen(false); i.run(); }}>{i.label}</button>)}
        </div>
      )}
    </div>
  );
}

function Thread({ c, ctx, act, expanded }: { c: any; ctx: CardCtx; act: CardActions; expanded: boolean }) {
  // Reply drafts are kept on this device, like comment drafts.
  const draftKey = `reply:${c.id}`;
  const [text, setTextRaw] = useState(() => localStorage.getItem(draftKey) ?? '');
  const setText = (v: string) => { setTextRaw(v); if (v) localStorage.setItem(draftKey, v); else localStorage.removeItem(draftKey); };
  const [lost, setLost] = useState<string | null>(() => (ctx.canWrite ? null : localStorage.getItem(draftKey)));
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  // Default person to answer: the creator asks → the comment's author; a reviewer asks → the creator.
  const defaultTarget = ctx.view === 'creator' ? `r:${c.reviewerId}` : 'creator';
  const [target, setTarget] = useState(defaultTarget);
  const nameOf = (t: string) => (t === 'creator' ? ctx.creatorName : ctx.people.find((p) => `r:${p.id}` === t)?.name ?? '');
  const options = [
    ...(ctx.view === 'reviewer' ? ['creator'] : []),
    ...ctx.people.filter((p) => !p.removed && p.id !== ctx.meId).map((p) => `r:${p.id}`),
  ];
  const lastOther = [...c.replies].reverse().find((r: any) => (ctx.view === 'creator' ? r.authorKind !== 'creator' : r.reviewerId !== ctx.meId));
  const askParts = (t('Ask {person} to answer (sends them a message)').split('{person}').concat(''));
  const hintName = lastOther ? (lastOther.authorKind === 'creator' ? ctx.creatorName : lastOther.author) : nameOf(defaultTarget);

  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      await act.reply(text, ask ? (target === 'creator' ? { targetKind: 'creator' } : { targetKind: 'reviewer', targetReviewerId: Number(target.slice(2)) }) : null);
      setText('');
      setAsk(false);
    } catch (e: any) {
      // The thread closed (archived or completed) while typing: keep the words where they can be copied.
      // The words stay saved on this device until copied or dismissed, so they survive a reload too.
      if (e?.status === 409) { setLost(text); setTextRaw(''); } else toast(e?.message ?? t('Something went wrong'));
    } finally { setBusy(false); }
  };


  return (
    <div className="thread">
      {lost && (
        <div className="banner urgent" style={{ borderRadius: 8 }}>
          {t("Your reply wasn't sent")}
          <button className="link" onClick={async () => { await navigator.clipboard.writeText(lost); toast(t('Copied')); }}>{t('Copy')}</button>
          <span className="spacer" />
          <button className="link" onClick={() => { localStorage.removeItem(draftKey); setLost(null); }}>{t('Dismiss')}</button>
        </div>
      )}
      {c.replies.map((r: any) => (
        <div key={r.id} className="reply">
          <b>{r.authorKind === 'creator' ? ctx.creatorName : r.author}</b> <span className="muted small">{shortTime(r.at)}</span>
          {r.via && <span className="small" style={{ color: 'var(--ink-3)', background: '#f0efec', borderRadius: 999, padding: '1px 7px', marginLeft: 6 }} title={t('Done by your agent (only you see this)')}>{t('via {name}', { name: r.via })}</span>}
          <div style={{ whiteSpace: 'pre-wrap' }}>{r.text}</div>
        </div>
      ))}
      {expanded && ctx.canWrite && (
        <div className="reply-box">
          <textarea className="textarea" placeholder={t('Reply…')} value={text} onChange={(e) => setText(e.target.value)} style={{ minHeight: 56 }}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); }} />
          <label className="ask-toggle">
            <input type="checkbox" checked={ask} onChange={(e) => setAsk(e.target.checked)} />
            {askParts[0]}
            <select value={target} onChange={(e) => { setTarget(e.target.value); setAsk(true); }} className="input" style={{ width: 'auto', padding: '2px 6px' }}>
              {options.map((o) => <option key={o} value={o}>{nameOf(o)}</option>)}
            </select>
            {askParts[1]}
          </label>
          <div className="row">
            <button className="btn sm primary" disabled={busy || !text.trim()} onClick={send}>{ask ? t('Ask {name}', { name: nameOf(target) }) : t('Reply')}</button>
            {!ask && text.trim() && hintName && (
              <span className="hint">{t("{name} won't be notified.", { name: hintName })} <button className="link" onClick={() => setAsk(true)}>{t('Ask them to answer?')}</button></span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
