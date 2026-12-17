import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, ApiError } from '../api';
import { Stage } from '../canvas/Stage';
import { Mark, sameAspect, Tool, Version } from '../canvas/types';
import { CardCtx, CommentCard, MoreMenu } from '../components/CommentCard';
import { Crop } from '../components/media';
import { Avatar, Modal, Pill, toast, useDismiss, useInterval, useIsPhone, useNow } from '../components/ui';
import { HoldButton, ItemIndex, PageControl, PeopleLegend, sameAsBefore, stageCommentsFor, useCompare, useHidden } from '../components/workspace';
import { clockTime, colorFor, commentText, decisionLabel, fixListOf, fromLocalInput, nameList, plural, relative, setCreatorTz, shortTime, toLocalInput, when } from '../format';
import { browserLang, isLang, LANG_NAMES, LANGS, setLang, t, tn, useLang } from '../i18n';
import { DatesArea } from '../components/dates';
import { IconArrow, IconBell, IconBox, IconCaret, IconHand, IconHighlight, IconLock, IconMic, IconPen, IconPin, IconRedo, IconUndo, IconX } from '../components/Icons';
import { ClipRow, fmtClock, inAppBrowser, InAppVoiceHelp, queueClip, useClipUploads, useRecorder, UploadState } from '../components/voice';

type Composer = {
  id?: number; itemId: number; page: number; marks: Mark[]; text: string; general: boolean; number?: number | null;
  undo: Mark[][]; redo: Mark[][]; pendingDecision?: string;
};

const TOOLS: { id: Tool; key: string; label: () => string; Icon: () => React.ReactElement }[] = [
  { id: 'hand', key: 'H', label: () => t('Hand (move)'), Icon: IconHand },
  { id: 'pen', key: 'P', label: () => t('Pen'), Icon: IconPen },
  { id: 'box', key: 'B', label: () => t('Box'), Icon: IconBox },
  { id: 'arrow', key: 'A', label: () => t('Arrow'), Icon: IconArrow },
  { id: 'highlight', key: 'T', label: () => t('Highlighter (text)'), Icon: IconHighlight },
];

/* ---------- Language: a switch remembered for this link, else the creator's choice for this reviewer, else the browser ---------- */

const langKey = (token: string) => `lang:${token}`;
const storedLang = (token: string) => { const l = localStorage.getItem(langKey(token)); return isLang(l) ? l : null; };

function LangSwitch({ token }: { token: string }) {
  const lang = useLang();
  return (
    <select className="input" style={{ width: 'auto', padding: '2px 6px' }} aria-label={t('Language')} value={lang}
      onChange={(e) => { const l = e.target.value; if (isLang(l)) { localStorage.setItem(langKey(token), l); setLang(l); } }}>
      {LANGS.map((l) => <option key={l} value={l} lang={l}>{LANG_NAMES[l]}</option>)}
    </select>
  );
}

/* ---------- Updates: the in-app notification panel holds everything ---------- */

function UpdatesButton({ notifications, base, reload, compact }: { notifications: any[]; base: string; reload: () => void; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  const ref = useRef<HTMLDivElement>(null);
  const unread = notifications.filter((n) => !n.read_at).length;
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    window.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('keydown', key); };
  }, [open]);
  const toggle = async () => {
    if (open) { setOpen(false); return; }
    setFresh(new Set(notifications.filter((n) => !n.read_at).map((n) => n.id)));
    setOpen(true);
    if (unread) { await api.post(`${base}/notifications/read`).catch(() => {}); reload(); }
  };
  return (
    <div className="updates" ref={ref}>
      <button className="btn sm ghost" onClick={toggle} aria-expanded={open} title={t('Updates')}
        aria-label={unread ? tn(unread, 'Updates, {n} unread', 'Updates, {n} unread') : t('Updates')}>
        <span aria-hidden className="ico"><IconBell /></span>{!compact && t('Updates')}{unread > 0 && <span className="count">{unread}</span>}
      </button>
      {open && (
        <div className="updates-panel">
          <b>{t('Updates')}</b>
          {notifications.length === 0 && <p className="muted small" style={{ margin: 0 }}>{t('Nothing here yet.')}</p>}
          {notifications.map((n) => (
            <div key={n.id} className={`notif ${fresh.has(n.id) ? 'unread' : ''}`}>
              <div className="small muted">{shortTime(n.created_at)}</div>
              <div>{n.text}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Events shown once as a banner on the next visit (role changes, a replaced file, time's up…). */
const BANNER_KINDS = ['times_up', 'approver_changed', 'made_approver', 'replaced', 'skipped', 'grace', 'reopened'];
function useBannerNotes(token: string, notifications: any[], max = 2) {
  const key = `banner:${token}`;
  const since = useRef(Number(localStorage.getItem(key) ?? localStorage.getItem(`notif:${token}`) ?? 0));
  const [closed, setClosed] = useState<Set<number>>(new Set());
  const notes = (notifications ?? []).filter((n) => n.created_at > since.current && !closed.has(n.id)
    && (n.kind ? BANNER_KINDS.includes(n.kind) : /Approver|replaced|Time's up/.test(n.text))).slice(0, max);
  const newest = notes[0]?.created_at;
  // Seen once: remembered as soon as it's shown, and still visible for the rest of this visit.
  useEffect(() => { if (newest) localStorage.setItem(key, String(Math.max(newest, Number(localStorage.getItem(key) ?? 0)))); }, [newest, key]);
  return notes.map((n) => (
    <div key={n.id} className={`banner info ${max === 1 ? 'one-line' : ''}`} onClick={(e) => (e.currentTarget as HTMLElement).classList.toggle('one-line')}>
      <span className="grow">{n.text}</span>
      <button className="btn sm ghost" aria-label={t('Dismiss')} onClick={() => setClosed((c) => new Set(c).add(n.id))}>{<IconX />}</button>
    </div>
  ));
}

const OPEN_STATUSES = ['open', 'not_yet', 'preferred_earlier', 'done', 'fix_list'];

/** Comments the creator marked done that this person should check: their own, or (for the Approver) a removed author's. */
function checkList(data: any, isApprover: boolean) {
  const { me, round } = data;
  const removed = new Set(data.reviewers.filter((r: any) => r.removed).map((r: any) => r.id));
  const order = new Map(data.items.map((i: any, k: number) => [i.id, k]));
  return data.items.flatMap((i: any) => i.comments)
    .filter((c: any) => (c.reviewerId === me.id || (isApprover && removed.has(c.reviewerId))) && c.state === 'sent'
      && ['done', 'fixed', 'not_yet', 'preferred_earlier'].includes(c.status) && c.round < round.number)
    .sort((a: any, b: any) => ((order.get(a.itemId) as number) - (order.get(b.itemId) as number)) || a.number - b.number);
}

export function ReviewerPage() {
  const { token } = useParams();
  const base = `/api/r/${token}`;
  const [data, setData] = useState<any>(null);
  const [gone, setGone] = useState<{ reason: string; reviewTitle?: string; creatorName?: string } | null>(null);
  const [offline, setOffline] = useState(false);

  const load = useCallback(async () => {
    try { setData(await api.get(base)); setGone(null); setOffline(false); }
    catch (e) {
      // Only real link states replace the page; a failed refresh just shows a connection note.
      if (e instanceof ApiError && ([404, 410].includes(e.status) || (e.status === 409 && e.message === 'not_sent')))
        setGone({ reason: e.message, reviewTitle: e.data?.reviewTitle, creatorName: e.data?.creatorName });
      else setOffline(true);
    }
  }, [base]);
  useEffect(() => { load(); }, [load]);
  useInterval(() => { if (document.visibilityState === 'visible') load(); }, 8000);
  const uploads = useClipUploads(base, load);

  const [notMe, setNotMe] = useState(() => !!localStorage.getItem(`notme:${token}`));
  const linkLang: unknown = data?.me?.lang;
  useEffect(() => {
    if (!data && !gone && !notMe) return;
    setLang(storedLang(token!) ?? (isLang(linkLang) ? linkLang : null) ?? browserLang());
  }, [token, linkLang, !!data, !!gone, notMe]); // eslint-disable-line
  useLang();
  if (gone) return <GonePage {...gone} />;
  if (notMe) return <NotMePage token={token!} base={base} undo={() => setNotMe(false)} />;
  if (!data) return offline ? <div className="status-page"><h1>{t("Can't reach the server")}</h1><p className="muted">{t('Retrying automatically…')}</p></div> : null;
  // Times show the zone name when the reviewer's zone differs from the creator's.
  setCreatorTz(data.creatorTz);
  const roundOpen = data.round?.state === 'open' && data.review.state === 'active' && (data.access?.comment || data.access?.decide);
  return (
    <>
      {offline && <div className="conn-note">{t("Connection lost · your work is kept and will sync when it's back")}</div>}
      {roundOpen ? <ReviewWorkspace data={data} base={base} token={token!} reload={load} uploads={uploads} onNotMe={() => setNotMe(true)} />
        : <StatusPage data={data} base={base} token={token!} reload={load} onNotMe={() => setNotMe(true)} />}
    </>
  );
}

/* ---------- "Not you?" ---------- */

function NotMePage({ token, base, undo }: { token: string; base: string; undo: () => void }) {
  const canUndo = !!sessionStorage.getItem(`notme:${token}`);
  return (
    <div className="status-page">
      <div className="row"><div className="brand grow"><span className="brand-dot" />{t('Review')}</div><LangSwitch token={token} /></div>
      <h1>{t("This link isn't yours")}</h1>
      <p className="muted">{t('This page is read-only in this browser now. To review, ask the person who sent the review for your own personal link: each link belongs to one person.')}</p>
      {canUndo && (
        <button className="btn" onClick={async () => {
          await api.post(`${base}/not-me`, { undo: true }).catch(() => {});
          localStorage.removeItem(`notme:${token}`);
          sessionStorage.removeItem(`notme:${token}`);
          undo();
        }}>{t("It's me, undo")}</button>
      )}
    </div>
  );
}

export function NotMeModal({ name, creatorName, base, token, close, done }: { name: string; creatorName: string; base: string; token: string; close: () => void; done: () => void }) {
  return (
    <Modal title={t('Not {name}?', { name })} onClose={close} cancelLabel={t('Back')}
      confirm={{ label: t("I'm not {name}", { name }), run: async () => {
        await api.post(`${base}/not-me`);
        localStorage.setItem(`notme:${token}`, '1');
        sessionStorage.setItem(`notme:${token}`, '1');
        close();
        done();
      } }}>
      <p style={{ margin: 0 }}>{t('This link is personal to {name}. To review, ask {creator} for your own link.', { name, creator: creatorName })}</p>
      <p style={{ margin: 0 }}>{t('{creator} will see a note that someone else opened it. This page becomes read-only in this browser; you can undo that until you close it.', { creator: creatorName })}</p>
    </Modal>
  );
}

/* ---------- Reopen an approved item (Approver) ---------- */

function ReopenModal({ item, base, close, reload, creatorName, roundOpen }: { item: any; base: string; close: () => void; reload: () => void; creatorName: string; roundOpen: boolean }) {
  const [reason, setReason] = useState('');
  return (
    <Modal title={t('Reopen "{title}"?', { title: item.title })} onClose={close}
      confirm={{ label: t('Reopen item'), disabled: !reason.trim(), run: async () => { await api.post(`${base}/items/${item.id}/reopen`, { reason }); close(); reload(); toast(t('Item reopened')); } }}>
      <p style={{ margin: 0 }}>{roundOpen
        ? t('The item goes back to "No decision" and its comments return to their earlier states. {creator} gets a message.', { creator: creatorName })
        : t('It joins the next round, with your reason posted as a comment. {creator} gets a message.', { creator: creatorName })}</p>
      <div className="field"><label>{t('Reason (required)')}</label><textarea className="textarea" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></div>
    </Modal>
  );
}

const approvedItem = (it: any) => it.approvedBefore || it.done || (!it.inRound && !it.reopened);

/* ---------- Link states without a review window: never a generic error ---------- */

/** "/r/" without a token: the same page as an unknown link. */
export const NoTokenPage = () => <GonePage reason="link_unknown" />;

function GonePage({ reason, reviewTitle, creatorName }: { reason: string; reviewTitle?: string; creatorName?: string }) {
  const text: Record<string, [string, string]> = {
    link_replaced: [t('This link was replaced'), creatorName ? t('Check your messages for the new one from {name}.', { name: creatorName }) : t('Check your messages for the new one.')],
    link_unknown: [t("This link doesn't work"), t('Check that you opened the whole link from your message.')],
    removed: [t("You're no longer on this review"), creatorName ? t('If you think this is a mistake, contact {name}.', { name: creatorName }) : t('If you think this is a mistake, contact the person who invited you.')],
    deleted: [t('This review was deleted'), t('There is nothing to see here anymore.')],
    not_sent: [t("This review hasn't been sent yet"), t("You'll get a message when it's ready.")],
  };
  const [h, p] = text[reason] ?? [t('This link is not available'), reason];
  return (
    <div className="status-page">
      <div className="brand"><span className="brand-dot" />{reviewTitle ?? t('Review')}</div>
      {creatorName && <div className="muted small">{t('from {name}', { name: creatorName })}</div>}
      <h1>{h}</h1><p className="muted">{p}</p>
    </div>
  );
}

function StatusPage({ data, base, token, reload, onNotMe }: { data: any; base: string; token: string; reload: () => void; onNotMe: () => void }) {
  const { review, round, creator, items, me } = data;
  const next = (round?.number ?? 0) + 1;
  const [reopen, setReopen] = useState<any>(null);
  const [notMe, setNotMe] = useState(false);
  const line = review.state === 'completed' ? t('All approved. Review complete')
    : review.state === 'archived' ? t('Closed by {name}', { name: creator.name })
    : round?.state === 'open' ? t('Feedback closed')
    : review.vExpectedAt
      ? (review.vExpectedAt > Date.now() ? t('{name} is working on v{n} · expected {when}', { name: creator.name, n: next, when: when(review.vExpectedAt) }) : t('v{n} was expected {when}', { n: next, when: when(review.vExpectedAt) }))
      : t('{name} is working on v{n}', { name: creator.name, n: next });
  const people = data.reviewers.map((r: any) => ({ id: r.id, name: r.name, color: colorFor(r.position), role: r.role, removed: r.removed }));
  const approver = data.reviewers.find((r: any) => r.role === 'approver');
  const ctx: CardCtx = {
    view: 'reviewer', meId: me.id, isApprover: me.role === 'approver', creatorName: creator.name, approverName: approver?.name, people,
    versionById: (id) => items.flatMap((i: any) => i.versions).find((v: Version) => v.id === id),
    canWrite: review.state === 'active', roundOpen: false,
  };
  const [sel, setSel] = useState<number | null>(null);
  const [finalOf, setFinalOf] = useState<any>(null);
  const banners = useBannerNotes(token, data.notifications);
  const finals = me.role === 'approver' ? items.filter((it: any) => it.finalVersionNumber) : [];
  return (
    <div className="status-page" style={{ maxWidth: 760 }}>
      <div className="row"><div className="brand grow"><span className="brand-dot" />{review.title}</div>
        <UpdatesButton notifications={data.notifications ?? []} base={base} reload={reload} compact />
        <span className="muted small">{me.name}</span><button className="link small" onClick={() => setNotMe(true)}>{t('Not you?')}</button><LangSwitch token={token} /></div>
      {banners}
      <h1>{line}</h1>
      {review.state === 'active' && round?.state !== 'open' && <p className="muted" style={{ margin: 0 }}>{t('Comments open again when v{n} arrives. You can still reply in threads.', { n: next })}</p>}
      {review.state === 'active' && round?.state === 'open' && <p className="muted" style={{ margin: 0 }}>{t("You've sent your feedback for this round. You can still reply in threads.")}</p>}
      {me.role === 'approver' && review.state === 'active' && (
        <DatesArea requests={data.dateRequests ?? []} side="reviewer" reload={reload}
          post={(sub, body) => api.post(`${base}/date-requests${sub}`, body)}
          dates={[{ kind: 'v_expected', label: t('v{n} expected', { n: next }), at: review.vExpectedAt, canAsk: round?.state === 'closed' }]} />
      )}
      {me.role === 'approver' && ['active', 'completed'].includes(review.state) && items.filter(approvedItem).length > 0 && (
        <div className="card section col">
          <h3>{t('Approved items')}</h3>
          {items.filter(approvedItem).map((it: any) => (
            <div key={it.id} className="row"><span className="grow">{it.title}{it.finalVersionNumber ? ` · ${t('final file v{n}', { n: it.finalVersionNumber })}` : ''}</span>
              <button className="btn sm ghost" onClick={() => setReopen(it)}>{t('Reopen…')}</button></div>
          ))}
        </div>
      )}
      {reopen && <ReopenModal item={reopen} base={base} close={() => setReopen(null)} reload={reload} creatorName={creator.name} roundOpen={round?.state === 'open'} />}
      {finals.map((it: any) => {
        const prev = it.versions.filter((v: Version) => v.number < it.finalVersionNumber).at(-1);
        return (
          <div key={`f${it.id}`} className="banner info" style={{ borderRadius: 10 }}>
            {t('Final file ready for "{title}".', { title: it.title })}
            {prev && <button className="link" onClick={() => setFinalOf(it)}>{t('Compare with v{n}', { n: prev.number })}</button>}
          </div>
        );
      })}
      {finalOf && <FinalCompare item={finalOf} close={() => setFinalOf(null)} />}
      {notMe && <NotMeModal name={me.name} creatorName={creator.name} base={base} token={base.split('/').pop()!} close={() => setNotMe(false)} done={onNotMe} />}
      {data.rounds.filter((r: any) => r.record).slice(-1).map((r: any) => (
        <div key={r.id} className="card section">
          <h3>{t('Round {n} decisions', { n: r.number })}</h3>
          <ul className="summary-list">{r.record.items.map((i: any) => <li key={i.itemId}>{i.title}: {decisionLabel(i.decision)}</li>)}</ul>
        </div>
      ))}
      {items.map((it: any) => it.comments.filter((c: any) => c.state === 'sent').length > 0 && (
        <div key={it.id} className="col">
          <h3>{it.title}{(() => {
            const fixes = fixListOf(it);
            if (!fixes.length) return null;
            const done = fixes.filter((c: any) => c.status === 'done').length;
            return <span className="small muted" style={{ marginLeft: 8, fontWeight: 400 }}>{t('Fix list ({n})', { n: fixes.length })} · {fixes.map((c: any) => `#${c.number} ${c.status === 'done' ? '☑' : '☐'}`).join('  ')}{done === fixes.length ? ` · ${t('all done')}` : ''}</span>;
          })()}</h3>
          {it.comments.filter((c: any) => c.state === 'sent').map((c: any) => (
            <CommentCard key={c.id} c={c} ctx={{ ...ctx, itemDecision: it.currentDecision }} selected={sel === c.id} expanded={sel === c.id}
              act={{ select: () => setSel(c.id), reply: async (text, ask) => { await api.post(`${base}/comments/${c.id}/replies`, { text, ask }); reload(); } }} />
          ))}
        </div>
      ))}
    </div>
  );
}

/** The Approver compares the final file with the version it fixes, in Flip. */
function FinalCompare({ item, close }: { item: any; close: () => void }) {
  const final = item.versions.find((v: Version) => v.number === item.finalVersionNumber);
  const prev = item.versions.filter((v: Version) => v.number < item.finalVersionNumber).at(-1);
  const [holding, setHolding] = useState(false);
  return (
    <Modal wide title={t('Final file: "{title}"', { title: item.title })} onClose={close} cancelLabel={t('Close')}>
      <div style={{ height: '60vh', display: 'flex', position: 'relative' }}>
        <Stage version={final} page={1} comments={[]} tool="hand" label={t('Final file v{n}', { n: final.number })} holdVersion={holding ? prev : null}>
          {prev && <HoldButton label={`v${prev.number}`} onHold={setHolding} />}
        </Stage>
      </div>
    </Modal>
  );
}

/* ---------- The review window ---------- */

function ReviewWorkspace({ data, base, token, reload, uploads, onNotMe }: { data: any; base: string; token: string; reload: () => void; uploads: ReturnType<typeof useClipUploads>; onNotMe: () => void }) {
  useNow(20_000);
  const lang = useLang();
  const phone = useIsPhone();
  const { review, round, creator, me } = data;
  const isApprover = me.role === 'approver';
  const items = data.items.filter((i: any) => i.inRound || i.comments.length);
  const [itemId, setItemId] = useState<number>(items[0]?.id);
  const [page, setPage] = useState(1);
  const lockKey = `toollock:${token}`;
  const [locked, setLocked] = useState(localStorage.getItem(lockKey) === '1');
  const [tool, setTool] = useState<Tool>('hand');
  const [composer, setComposer] = useState<Composer | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [focus, setFocus] = useState<any>(null);
  const [hidden, toggle] = useHidden();
  const [holding, setHolding] = useState(false);
  const [list, setList] = useState<'mine' | 'everyone'>('everyone');
  const [sheet, setSheet] = useState<'collapsed' | 'half' | 'full'>('collapsed');
  const [drawing, setDrawing] = useState(false);
  const [modal, setModal] = useState<null | string>(null);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  useDismiss(menu, () => setMenu(false), [menuRef, menuBtnRef]);
  const [keys, setKeys] = useState(false);
  const saving = useRef<Promise<any> | null>(null);
  // While a finger draws, the sheet drops to its summary row; it comes back when the stroke ends.
  const sheetState = phone && drawing ? 'collapsed' : sheet;
  const timer = useRef<any>(null);
  const [hoverId, setHoverId] = useState<number | null>(null);
  const [showEarlier, setShowEarlier] = useState(false);
  const [checker, setChecker] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [voiceHelp, setVoiceHelp] = useState(false);
  // The sheet's heights are shares of the body: the canvas above it gets exactly the rest.
  const [bodyH, setBodyH] = useState(0);
  const bodyObs = useRef<ResizeObserver | null>(null);
  const bodyRef = useCallback((el: HTMLDivElement | null) => {
    bodyObs.current?.disconnect();
    if (!el) return;
    bodyObs.current = new ResizeObserver(() => setBodyH(el.clientHeight));
    bodyObs.current.observe(el);
    setBodyH(el.clientHeight);
  }, []);

  const item = items.find((i: any) => i.id === itemId) ?? items[0];
  const version: Version = item.versions.at(-1);
  const cmp = useCompare(item, version, page);
  const [viewOpen, setViewOpen] = useState(false);
  const people = data.reviewers.map((r: any) => ({ id: r.id, name: r.name, color: colorFor(r.position), role: r.role, removed: r.removed }));
  const colorOf = (id: number) => people.find((p: any) => p.id === id)?.color ?? '#888';
  const myColor = colorOf(me.id);
  const approver = data.reviewers.find((r: any) => r.role === 'approver');
  const access = data.access ?? { comment: true, decide: isApprover, graceUntil: null };
  const writable = access.comment && item.inRound && !(item.currentDecision === 'approve' && !isApprover);
  const dueAt: number = access.graceUntil ?? round.dueAt;
  const [reopen, setReopen] = useState<any>(null);
  const [notMe, setNotMe] = useState(false);
  const banners = useBannerNotes(token, data.notifications, phone ? 1 : 2);

  /* "Check changes" queue: round 2+ opens on it while there is something to check; it can be put aside for this visit. */
  const queueKey = `checkqueue:${token}:${round.number}`;
  const [queueOpen, setQueueOpen] = useState(() => !sessionStorage.getItem(queueKey) && checkList(data, isApprover).some((c: any) => c.status === 'done'));
  const closeQueue = () => { sessionStorage.setItem(queueKey, '1'); setQueueOpen(false); };

  /* The creator sees which items each reviewer viewed: reported once per item and version. */
  useEffect(() => {
    const k = `viewed:${token}`;
    const done: string[] = JSON.parse(localStorage.getItem(k) ?? '[]');
    const id = `${item.id}:${version.id}`;
    if (done.includes(id)) return;
    api.post(`${base}/items/${item.id}/viewed`, { versionId: version.id })
      .then(() => localStorage.setItem(k, JSON.stringify([...JSON.parse(localStorage.getItem(k) ?? '[]'), id].slice(-500))))
      .catch(() => {});
  }, [item.id, version.id]); // eslint-disable-line

  /* Seen ticks, per reviewer per item, remembered on this device. */
  const seenKey = `seen:${token}:${round.number}`;
  const [seen, setSeen] = useState<Set<number>>(() => new Set(JSON.parse(localStorage.getItem(seenKey) ?? '[]')));
  useEffect(() => {
    if (!seen.has(item.id)) { const n = new Set(seen).add(item.id); setSeen(n); localStorage.setItem(seenKey, JSON.stringify([...n])); }
  }, [item.id]); // eslint-disable-line

  /* Banner/role notes seen once. */
  const lastSeenNotif = useRef(Number(localStorage.getItem(`notif:${token}`) ?? 0));
  useEffect(() => () => localStorage.setItem(`notif:${token}`, String(Date.now())), [token]);

  /* ---------- Composer: draft autosave ---------- */
  const persist = useCallback(async (c: Composer) => {
    const run = async () => {
      const res = await api.put(`${base}/comments/draft`, { id: c.id, itemId: c.itemId, page: c.page, text: c.text, marks: c.marks, general: c.general });
      return res.id as number;
    };
    const p = (saving.current ?? Promise.resolve()).then(run);
    saving.current = p.catch(() => {});
    const id = await p;
    setComposer((cur) => (cur && cur.itemId === c.itemId && !cur.id ? { ...cur, id } : cur));
    return id;
  }, [base]);

  const schedule = (c: Composer) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => persist(c), 700);
  };
  const updateComposer = (fn: (c: Composer) => Composer) => setComposer((cur) => { if (!cur) return cur; const n = fn(cur); schedule(n); return n; });

  const onMark = (m: Mark) => {
    if (!writable) { toast(item.inRound ? t('This item is approved') : t('This item is not in this round')); return; }
    if (composer && composer.itemId !== item.id) return;
    if (!composer) {
      const c: Composer = { itemId: item.id, page, marks: [m], text: '', general: false, undo: [[]], redo: [] };
      setComposer(c);
      persist(c);
    } else updateComposer((c) => ({ ...c, marks: [...c.marks, m], undo: [...c.undo, c.marks], redo: [], general: false }));
    setSheet((s) => (s === 'full' ? 'full' : 'half'));
    // On phones the sheet takes the lower part of the screen: keep the new mark in view above it.
    if (phone) setFocus({ box: m.box, key: Date.now(), pan: true });
  };

  const flush = async (c: Composer) => {
    clearTimeout(timer.current);
    return await persist(c);
  };

  const saveComposer = async (startNew = false) => {
    if (!composer) return;
    const c = composer;
    if (rec.recording) rec.stop();
    if (!c.text.trim() && !c.marks.length && !c.general && !composerClips(c.id).length) { toast(t('Add a mark, some words or a recording first')); return; }
    const id = await flush(c);
    const res = await api.post(`${base}/comments/${id}/save`);
    if (c.pendingDecision) {
      try { await api.post(`${base}/items/${c.itemId}/decision`, { decision: c.pendingDecision }); } catch (e: any) { toast(e.message); }
    }
    setComposer(startNew ? { itemId: item.id, page, marks: [], text: '', general: false, undo: [[]], redo: [] } : null);
    if (!startNew) {
      setSelected(id);
      if (!locked) setTool('hand'); // after saving, the tool returns to Hand
      setSheet('collapsed');
    }
    toast(c.pendingDecision ? t('Comment {n} sent with your decision', { n: res.number }) : t('Comment {n} saved · not sent yet', { n: res.number }));
    reload();
  };

  const closeComposer = async () => {
    if (!composer) return;
    if (rec.recording) rec.stop();
    const has = composer.text.trim() || composer.marks.length || composer.general || composerClips(composer.id).length;
    if (has) await saveComposer(false);
    else {
      if (composer.id) await api.del(`${base}/comments/${composer.id}`).catch(() => {});
      setComposer(null);
      if (!locked) setTool('hand');
    }
  };

  const discard = async () => {
    // Always the latest comment (an Undo may have just given it a new id).
    const c = composerRef.current ?? composer;
    if (!c) return;
    if (rec.recording) rec.stop();
    const clipIds = composerClips(c.id).map((k) => k.id).filter(Boolean);
    clearTimeout(timer.current);
    if (c.id) {
      try { await api.del(`${base}/comments/${c.id}`); } catch (e: any) { toast(e.message); return; }
    }
    setComposer(null);
    setSheet('collapsed');
    if (!locked) setTool('hand');
    reload();
    toast(t('Comment discarded'), {
      ms: 5000,
      action: { label: t('Undo'), run: async () => {
        const { id } = await api.post(`${base}/comments/restore`, { itemId: c.itemId, page: c.page, text: c.text, marks: c.marks, general: c.general, clipIds });
        const back = { ...c, id };
        composerRef.current = back;
        setComposer(back);
        reload();
      } },
    });
  };

  // A draft left on the server (a reload, a lost connection) reopens here instead of waiting unseen:
  // drafts with content are sent at the lock, so the reviewer must be able to see and discard them.
  const reopenedDraft = useRef(false);
  useEffect(() => {
    if (reopenedDraft.current || composer) return;
    const d = data.items.flatMap((i: any) => i.comments).filter((c: any) => c.reviewerId === me.id && c.state === 'draft')
      .sort((a: any, b: any) => b.id - a.id)[0];
    reopenedDraft.current = true;
    if (!d) return;
    setItemId(d.itemId);
    setPage(d.page);
    setComposer({ id: d.id, itemId: d.itemId, page: d.page, marks: d.marks, text: d.text, general: d.general, number: d.number, undo: [d.marks], redo: [] });
    setSheet('half');
  }, [data]); // eslint-disable-line

  const editSaved = (cid: number) => {
    const c = item.comments.find((x: any) => x.id === cid);
    if (!c || c.reviewerId !== me.id || c.state === 'sent') return;
    if (composer) return;
    setComposer({ id: c.id, itemId: c.itemId, page: c.page, marks: c.marks, text: c.text, general: c.general, number: c.number, undo: [c.marks], redo: [] });
    setSheet('half');
  };

  const generalComment = (pendingDecision?: string) => {
    const c: Composer = { itemId: item.id, page, marks: [], text: '', general: true, undo: [[]], redo: [], pendingDecision };
    setComposer(c);
    setSheet('half');
  };

  /* ---------- Voice ---------- */
  const consentKey = `voiceconsent:${token}`;
  const [consent, setConsent] = useState(false);
  const composerRef = useRef(composer);
  composerRef.current = composer;
  const rec = useRecorder(async (clip) => {
    const c = composerRef.current;
    if (!c) return;
    try {
      const commentId = c.id ?? await flush(c);
      await queueClip({ clientId: crypto.randomUUID(), url: base, commentId, blob: clip.blob, durationMs: clip.durationMs, recordedAt: clip.recordedAt });
      uploads.pump();
    } catch { toast(t("The recording couldn't be kept on this device")) }
  });
  const toggleRecording = async () => {
    if (rec.recording) { rec.stop(); return; }
    if (!localStorage.getItem(consentKey)) { setConsent(true); return; }
    try { await rec.start(); setVoiceHelp(false); } catch (e: any) { micFailed(e); }
  };
  const micFailed = (e: any) => {
    // In-app browsers (WhatsApp, Gmail…) usually block the microphone: offer the way out to a real browser.
    if (inAppBrowser()) { setVoiceHelp(true); setSheet((s) => (s === 'collapsed' ? 'half' : s)); }
    else toast(e.message, { ms: 7000 });
  };
  const composerClips = (cid?: number) => {
    if (!cid) return [] as { clip: any; state?: UploadState; id?: number }[];
    const server = (item.comments.find((x: any) => x.id === cid)?.clips ?? []).map((k: any) => ({ clip: k, id: k.id }));
    const pending = Object.entries(uploads.states).filter(([, s]) => s.commentId === cid)
      .map(([, s]) => ({ clip: { url: s.blobUrl, durationMs: s.durationMs, transcript: null, transcriptState: 'pending' }, state: s.state }));
    return [...server, ...pending];
  };

  const undo = () => updateComposer((c) => c.undo.length > 1 || c.marks.length ? { ...c, marks: c.undo.at(-1) ?? [], undo: c.undo.slice(0, -1).length ? c.undo.slice(0, -1) : [[]], redo: [...c.redo, c.marks] } : c);
  const redo = () => updateComposer((c) => c.redo.length ? { ...c, marks: c.redo.at(-1)!, redo: c.redo.slice(0, -1), undo: [...c.undo, c.marks] } : c);

  /* ---------- Keyboard ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName ?? '');
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); saveComposer(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (e.key === 'Escape') { if (keys) setKeys(false); else if (composer) closeComposer(); else setSelected(null); return; }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'h' || k === 'v') setTool('hand');
      else if (k === 'p') setTool('pen');
      else if (k === 'b') setTool('box');
      else if (k === 'a') setTool('arrow');
      else if (k === 't') setTool('highlight');
      else if (e.key === '?') setKeys(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /* ---------- Counts and sending ---------- */
  const allComments = data.items.flatMap((i: any) => i.comments);
  const mySaved = allComments.filter((c: any) => c.reviewerId === me.id && c.state === 'saved');
  const toCheck = checkList(data, isApprover);
  const checked = toCheck.filter((c: any) => c.status !== 'done');
  const roundItemIds = items.filter((i: any) => i.inRound).map((i: any) => i.id);
  const decided = items.filter((i: any) => i.inRound && i.currentDecision && i.currentDecision !== 'none').length;
  const allDecided = isApprover && decided === roundItemIds.length && roundItemIds.length > 0;

  useEffect(() => {
    if (!mySaved.length) return;
    const k = `leavewarn:${token}`;
    if (sessionStorage.getItem(k)) return;
    const on = (e: BeforeUnloadEvent) => { sessionStorage.setItem(k, '1'); e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', on);
    return () => window.removeEventListener('beforeunload', on);
  }, [mySaved.length, token]);

  const mins = (dueAt - Date.now()) / 60e3;

  /* ---------- Stage comments ---------- */
  const visibleComments = item.comments.filter((c: any) => !(composer?.id === c.id));
  const stageComments = useMemo(() => stageCommentsFor({
    item, version, page, comments: visibleComments, colorOf, hidden, selectedId: selected, meId: me.id, showEarlier,
    isNew: (c: any) => c.reviewerId !== me.id && (c.sentAt ?? c.createdAt) > lastSeenNotif.current,
  }), [item, version, page, hidden, selected, composer?.id, lang, showEarlier]); // eslint-disable-line

  const selectComment = (c: any) => {
    setSelected(c.id);
    if (c.page !== page && !c.general) setPage(c.page);
    if (c.box) setFocus({ box: c.box, key: Date.now() });
    setSheet('full');
  };
  /** A marker or a mark on the canvas: select its comment and scroll the list to its card. */
  const reveal = (id: number) => {
    const c = item.comments.find((x: any) => x.id === id);
    if (!c) return;
    if (c.reviewerId !== me.id) setList('everyone');
    selectComment(c);
    setTimeout(() => document.querySelector(`.ws-panel [data-comment-id="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 80);
  };

  const nearby = useMemo(() => {
    if (!composer?.marks.length) return null;
    const overlap = (a: any, b: any) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    const pad = (b: any) => ({ x: b.x - 0.01, y: b.y - 0.01, w: b.w + 0.02, h: b.h + 0.02 });
    let best: any = null, bestArea = 0;
    for (const c of item.comments) {
      if (c.reviewerId === me.id || c.state === 'draft' || c.general || c.page !== composer.page) continue;
      let area = 0;
      for (const m of composer.marks) for (const o of c.marks) area += overlap(pad(m.box), pad(o.box));
      if (area > bestArea) { bestArea = area; best = c; }
    }
    return best;
  }, [composer?.marks, item.comments]); // eslint-disable-line

  const ctx: CardCtx = {
    view: 'reviewer', meId: me.id, isApprover, creatorName: creator.name, approverName: approver?.name, people,
    versionById: (id) => data.items.flatMap((i: any) => i.versions).find((v: Version) => v.id === id),
    canWrite: true, roundOpen: true, itemDecision: item.currentDecision,
  };
  const actions = (c: any) => ({
    reply: async (text: string, ask: any) => { await api.post(`${base}/comments/${c.id}/replies`, { text, ask }); reload(); },
    clearQuestion: c.question?.askerKind === 'reviewer' && c.question?.askerReviewerId === me.id ? async () => { await api.post(`${base}/comments/${c.id}/clear-question`); reload(); } : undefined,
    check: async (result: string) => { await api.post(`${base}/comments/${c.id}/check`, { result }); reload(); },
    skip: isApprover ? async (u: boolean) => { await api.post(`${base}/comments/${c.id}/skip`, { undo: u }); reload(); } : undefined,
    edit: () => editSaved(c.id),
    remove: async () => {
      try { await api.del(`${base}/comments/${c.id}`); reload(); toast(t('Comment discarded')); } catch (e: any) { toast(e.message); }
    },
    select: () => selectComment(c),
    hover: (on: boolean) => setHoverId(on ? c.id : null),
  });

  const listComments = item.comments
    .filter((c: any) => c.state !== 'draft' && (list === 'everyone' || c.reviewerId === me.id))
    .sort((a: any, b: any) => (b.question ? 1 : 0) - (a.question ? 1 : 0));
  // Earlier rounds sit under "History (Rounds 1–N)"; carried-over comments that are still open stay in view.
  const historyRounds = round.number - 1;
  const inHistory = (c: any) => historyRounds > 0 && c.round < round.number && c.state === 'sent' && !OPEN_STATUSES.includes(c.status) && !c.question;
  const currentComments = listComments.filter((c: any) => !inHistory(c));
  const historyComments = listComments.filter(inHistory);
  const historyShown = historyOpen || historyComments.some((c: any) => c.id === selected);

  const decide = async (decision: string) => {
    // Changes or small fixes need something to act on: open the comment box first instead of asking the server.
    const hasOpen = item.comments.some((c: any) => (c.state === 'sent' && ['open', 'not_yet', 'preferred_earlier', 'done'].includes(c.status)) || (c.reviewerId === me.id && c.state === 'saved'));
    if (decision !== 'approve' && !hasOpen) { generalComment(decision); toast(t('Say what needs to change')); return; }
    try {
      await api.post(`${base}/items/${item.id}/decision`, { decision });
      reload();
    } catch (e: any) {
      if (e.data?.needsComment) { generalComment(decision); toast(t('Say what needs to change')); }
      else toast(e.message);
    }
  };

  const sendLabel = allDecided
    ? t('Send decisions and comments')
    : mySaved.length ? tn(mySaved.length, 'Send {n} comment to {name}', 'Send {n} comments to {name}', { name: creator.name }) : me.sentThisRound ? t('Sent ✓') : t('Send "No changes from me"');

  /* ---------- Render ---------- */
  return (
    <div className="workspace">
      <div className="topbar">
        <button ref={menuBtnRef} className="namebtn" onClick={() => setMenu(!menu)}><Avatar name={me.name} color={myColor} />{phone ? '' : me.name}{isApprover && !phone ? ` · ${t('Approver')}` : ''}</button>
        {menu && (
          <div className="menu" ref={menuRef}>
            <b>{me.name}{isApprover ? ` · ${t('Approver')}` : ''}</b>
            <span className="muted">{t('{name} can see when this link is opened (time and device).', { name: creator.name })}</span>
            <label className="row small" style={{ gap: 6 }}><span className="muted">{t('Language')}</span><LangSwitch token={token} /></label>
            {phone && isApprover && !access.graceUntil && (
              <DatesArea requests={data.dateRequests ?? []} side="reviewer" reload={reload}
                post={(sub, body) => api.post(`${base}/date-requests${sub}`, body)}
                dates={[{ kind: 'due', label: t('Feedback due'), at: round.dueAt, canAsk: true }]} />
            )}
            <button className="btn sm ghost" onClick={() => { setMenu(false); setNotMe(true); }}>{t('Not you?')}</button>
            {!phone && <button className="btn sm" onClick={() => { setMenu(false); setKeys(true); }}>{t('Keyboard shortcuts (?)')}</button>}
          </div>
        )}
        <b className="hide-phone title-b" title={review.title}>{review.title}</b>
        {!phone && !(queueOpen && toCheck.length > 0) && (
          <ItemIndex tabs items={items} selected={item.id}
            onSelect={(id) => { if (composer) closeComposer(); setItemId(id); setPage(1); setSelected(null); }}
            badge={(it) => ({ count: it.comments.filter((c: any) => c.state !== 'draft').length })} />
        )}
        <span className="spacer" />
        <UpdatesButton notifications={data.notifications ?? []} base={base} reload={reload} compact={phone} />
        <span className={`due ${mins < 60 ? 'soon' : ''}`} title={when(access.graceUntil ?? round.dueAt, { standalone: true })}>{access.graceUntil
          ? t('Reopened for you until {when}', { when: phone ? relative(access.graceUntil) : when(access.graceUntil) })
          : t('Due {when}', { when: phone ? relative(round.dueAt) : when(round.dueAt) })}</span>
        <button className={`btn ${allDecided || mySaved.length ? 'accent' : ''}`} disabled={(!allDecided && me.sentThisRound && !mySaved.length) || (!!access.graceUntil && !access.comment)}
          onClick={() => setModal(allDecided && !access.graceUntil ? 'close' : 'send')}>
          {phone ? (allDecided ? t('Send decisions') : mySaved.length ? t('Send ({n})', { n: mySaved.length }) : me.sentThisRound ? t('Sent') : t('Send')) : sendLabel}
        </button>
      </div>
      {mins < 60 && <div className="banner urgent">{t('Feedback closes {when}. Unsent comments will be sent as they are.', { when: relative(dueAt) })}</div>}
      {isApprover && !access.graceUntil && (!phone || (data.dateRequests ?? []).some((r: any) => r.state === 'pending')) && (
        <DatesArea requests={data.dateRequests ?? []} side="reviewer" reload={reload}
          post={(sub, body) => api.post(`${base}/date-requests${sub}`, body)}
          dates={[{ kind: 'due', label: t('Feedback due'), at: round.dueAt, canAsk: true }]} />
      )}
      {!queueOpen && toCheck.length > 0 && checked.length < toCheck.length && (
        <div className="banner">{tn(toCheck.length, '{name} marked {n} of your comments done', '{name} marked {n} of your comments done', { name: creator.name })} · {t('{checked} of {total} checked', { checked: checked.length, total: toCheck.length })}
          <button className="link" onClick={() => setQueueOpen(true)}>{t('Check the next one')}</button></div>
      )}
      {banners}

      {queueOpen && toCheck.length > 0 ? (
        <CheckQueue list={toCheck} data={data} ctx={ctx} base={base} reload={reload} close={closeQueue} colorOf={colorOf} />
      ) : (
      <div className="ws-body" ref={bodyRef}>
        {phone && <ItemIndex items={items} selected={item.id} collapsed={sheetState === 'full'}
          onSelect={(id) => { if (composer) closeComposer(); setItemId(id); setPage(1); setSelected(null); }}
          badge={(it) => ({ count: it.comments.filter((c: any) => c.state !== 'draft').length, seen: seen.has(it.id), decision: isApprover && it.inRound ? (it.currentDecision ? ({ approve: '✓', small_fixes: '✓·', changes: '↻' } as any)[it.currentDecision] : '·') : undefined })} />}

        <div className="ws-center" style={phone ? { paddingTop: sheetState === 'full' ? 0 : 86, paddingBottom: bodyH ? { collapsed: 64, half: Math.round(bodyH * 0.46), full: Math.round(bodyH * 0.88) }[sheetState] : { collapsed: 64, half: '46vh', full: '88vh' }[sheetState] } : undefined}>
          {phone && cmp.other && <button className="btn sm view-btn no-stage" onClick={() => setViewOpen(!viewOpen)}>{t('View')}</button>}
          {(!phone || viewOpen) && cmp.bar}
          <div className={cmp.mode === 'side' ? 'side-by-side' : 'contents'}>
          {cmp.mode === 'side' && cmp.other && (
            <Stage version={cmp.other} page={Math.min(page, cmp.other.pageCount)} tool="hand" label={`v${cmp.other.number}`}
              comments={stageCommentsFor({ item, version: cmp.other, page, comments: visibleComments, colorOf, hidden, meId: me.id, showEarlier })}
              view={cmp.shared?.view} onView={cmp.shared?.onView} hoverId={hoverId} checker={checker}
              onMarkerClick={reveal} onMarkClick={reveal} />
          )}
          <Stage version={version} compare={cmp.stageCompare} view={cmp.shared?.view} onView={cmp.shared?.onView} page={page} comments={stageComments} selectedId={selected} tool={tool}
            hoverId={hoverId} checker={checker} onMarkClick={reveal}
            draft={composer && composer.itemId === item.id ? { marks: composer.marks.filter(() => composer.page === page), color: myColor } : null}
            onMark={writable ? (m) => { if (composer && composer.page !== page) return; onMark(m); } : undefined}
            onDraftEdit={writable ? (marks) => updateComposer((c) => ({ ...c, marks, undo: [...c.undo, c.marks], redo: [] })) : undefined}
            onMarkTap={editSaved} onDrawingChange={setDrawing} onNoText={() => toast(t('No text found here, marked as an area'))}
            onMarkerClick={reveal}
            holdVersion={holding && cmp.mode === 'flip' && cmp.same ? cmp.other : null} label={t('v{n} · Round {round}', { n: version.number, round: round.number })} focus={focus}>
            <PageControl page={page} count={version.pageCount} onChange={setPage} />
            {cmp.other && cmp.mode === 'flip' && cmp.same && <HoldButton label={`v${cmp.other.number}`} onHold={setHolding} />}
            <div className="stage-notes no-stage">
              {sameAsBefore(item, round.number) && <div className="stage-note">{t('Same as before (no new file)')}</div>}
              {fixListOf(item).length > 0 && <div className="stage-note">{t('Fix list ({n})', { n: fixListOf(item).length })} · {fixListOf(item).map((c: any) => `#${c.number} ${c.status === 'done' ? '☑' : '☐'}`).join('  ')}</div>}
              {!item.inRound && <div className="stage-note"><IconLock /> {t('Approved · read-only')}{isApprover && <> · <button className="link" onClick={() => setReopen(item)}>{t('Reopen…')}</button></>}</div>}
              {version.hasAlpha && <button className="btn sm stage-note" onClick={() => setChecker(!checker)}>{checker ? t('Neutral background') : t('Checkerboard')}</button>}
              {version.cmyk && <div className="stage-note">{t('Print colors: on-screen colors are approximate')}</div>}
            </div>
          </Stage>
          </div>
          {isApprover && access.decide && item.inRound && !(phone && composer) && (
            <DecisionBar items={items} item={item} meId={me.id} decide={decide} decided={decided} total={roundItemIds.length} base={base} review={{ ...review, roundNumber: round.number, dueAt: round.dueAt }} reload={reload} />
          )}
          <div className="toolbar">
            {TOOLS.map((tl) => (
              <button key={tl.id} className={`iconbtn ${tool === tl.id ? 'on' : ''}`} title={`${tl.label()} (${tl.key})`} aria-label={tl.label()}
                disabled={tl.id !== 'hand' && !writable} onClick={() => setTool(tl.id)}>
                <tl.Icon />
              </button>
            ))}
            <button className={`iconbtn ${locked ? 'on' : ''}`} title={t('Keep the tool selected after saving')} aria-label={t('Tool lock')}
              onClick={() => { const n = !locked; setLocked(n); localStorage.setItem(lockKey, n ? '1' : '0'); }}><IconPin on={locked} /></button>
            <span className="sep" />
            <button className="iconbtn" title={t('Undo (Ctrl+Z)')} aria-label={t('Undo')} disabled={!composer?.marks.length && !composer?.redo.length} onClick={undo}><IconUndo /></button>
            <button className="iconbtn" title={t('Redo (Shift+Ctrl+Z)')} aria-label={t('Redo')} disabled={!composer?.redo.length} onClick={redo}><IconRedo /></button>
          </div>
        </div>

        <div className={`ws-panel h-${sheetState}`}>
          <button className="sheet-handle" aria-label={t('Resize panel')} onClick={() => setSheet(sheet === 'collapsed' ? 'half' : sheet === 'half' ? 'full' : 'collapsed')} />
          {composer && phone && sheetState === 'collapsed' ? (
            /* Collapsed sheet: "Comment 4 · 2 marks · 🎤 · Save". Tap the row to open it; Save works from here. */
            <div className="sheet-summary">
              <button className="sheet-summary-label" onClick={() => setSheet('half')}>
                <b>{composer.number ? t('Comment {n}', { n: composer.number }) : t('New comment')}</b>
                {' · '}{composer.general ? t('whole item') : plural(composer.marks.length, 'mark')}
                {rec.recording ? ` · ${fmtClock(rec.elapsed)}` : ''}
              </button>
              <button className={`mic sm ${rec.recording ? 'on' : ''}`} onClick={toggleRecording} aria-label={rec.recording ? t('Stop recording') : t('Record a voice comment')}>
                {rec.recording ? <span className="rec-dot" /> : <IconMic />}
              </button>
              <button className="btn sm primary" onClick={() => saveComposer(false)}>{t('Save')}</button>
            </div>
          ) : composer ? (
            <div className="composer">
              <div className="row">
                <b className="grow">{composer.number ? t('Comment {n}', { n: composer.number }) : t('New comment')}{composer.general ? ` · ${t('whole item')}` : ` · ${plural(composer.marks.length, 'mark')}`}</b>
                <button className="btn ghost sm" onClick={closeComposer} aria-label={t('Close')}>{<IconX />}</button>
              </div>
              {composer.marks.length > 0 && (
                <div className="mark-chips">
                  {composer.marks.map((m, i) => (
                    <span key={i} className="mark-chip">{t('Mark {n}', { n: i + 1 })}<button aria-label={t('Remove mark {n}', { n: i + 1 })}
                      onClick={() => updateComposer((c) => ({ ...c, undo: [...c.undo, c.marks], marks: c.marks.filter((_, j) => j !== i) }))}>{<IconX />}</button></span>
                  ))}
                </div>
              )}
              {!composer.general && !composer.marks.length && <p className="small muted" style={{ margin: 0 }}>{t('Draw on the item: every mark you make while this is open belongs to this comment.')}</p>}
              <textarea className="textarea" autoFocus={!phone && composer.general} placeholder={composer.pendingDecision ? t('What needs to change?') : t('What should change? (optional)')}
                value={composer.text} onChange={(e) => updateComposer((c) => ({ ...c, text: e.target.value }))} />
              <div className="voice-row">
                <button className={`mic ${rec.recording ? 'on' : ''}`} onClick={toggleRecording} aria-label={rec.recording ? t('Stop recording') : t('Record a voice comment')}>
                  {rec.recording ? <span className="rec-dot" /> : <IconMic />}
                </button>
                {rec.recording ? (
                  <div className="col grow" style={{ gap: 4 }}>
                    <span className="rec-timer">{fmtClock(rec.elapsed)}</span>
                    <span className="level"><i style={{ width: `${Math.round(rec.level * 100)}%` }} /></span>
                    {rec.rolling && <span className="small muted">{t('Continuing in a new clip…')}</span>}
                  </div>
                ) : <span className="small muted grow">{t('Saved and shared with {name} and co-reviewers · deleted after 12 months', { name: creator.name })}</span>}
              </div>
              {voiceHelp && <InAppVoiceHelp onClose={() => setVoiceHelp(false)} />}
              {composerClips(composer.id).map((k, i) => (
                <ClipRow key={k.id ?? `p${i}`} clip={k.clip} uploadState={k.state} editable={!!k.id}
                  onEdit={k.id ? (t) => api.patch(`${base}/clips/${k.id}`, { transcript: t }).then(reload).catch((e) => toast(e.message)) : undefined}
                  onDelete={k.id ? async () => { await api.del(`${base}/clips/${k.id}`).catch((e) => toast(e.message)); reload(); toast(t('Recording deleted')); } : undefined} />
              ))}
              {nearby && (
                <div className="small" style={{ background: '#f4f1ea', padding: 8, borderRadius: 8 }}>
                  {t('{name} commented nearby (#{n}).', { name: nearby.author, n: nearby.number })} <button className="link" onClick={async () => {
                    clearTimeout(timer.current);
                    if (composer.text.trim()) await api.post(`${base}/comments/${nearby.id}/replies`, { text: composer.text });
                    if (composer.id) await api.del(`${base}/comments/${composer.id}`).catch(() => {});
                    setComposer(null); selectComment(nearby); reload();
                  }}>{t("Add your words to {name}'s thread instead?", { name: nearby.author })}</button>{composer.marks.length ? ` ${t('(your marks are not kept)')}` : ''}
                </div>
              )}
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <button className="btn primary" onClick={() => saveComposer(false)}>{composer.pendingDecision ? (composer.pendingDecision === 'changes' ? t('Save & request changes') : t('Save & approve with small fixes')) : t('Save')}</button>
                {!composer.pendingDecision && <button className="btn" onClick={() => saveComposer(true)}>{t('Save & start new')}</button>}
                <span className="spacer" />
                <button className="btn ghost" onClick={discard}>{t('Discard')}</button>
              </div>
              <p className="small muted" style={{ margin: 0 }}>{t('Saved comments are visible to co-reviewers. {name} sees them when you send.', { name: creator.name })}</p>
              {(() => {
                // Full sheet: the thread of the comment being edited.
                const editing = composer.id ? item.comments.find((x: any) => x.id === composer.id) : null;
                if (!editing?.replies?.length || (phone && sheetState !== 'full')) return null;
                return (
                  <div className="thread">
                    {editing.replies.map((r: any) => (
                      <div key={r.id} className="reply"><b>{r.authorKind === 'creator' ? creator.name : r.author}</b> <span className="muted small">{shortTime(r.at)}</span>
                        <div style={{ whiteSpace: 'pre-wrap' }}>{r.text}</div></div>
                    ))}
                  </div>
                );
              })()}
            </div>
          ) : (
            <>
              <div className="filters">
                <div className="seg">
                  <button className={list === 'everyone' ? 'on' : ''} onClick={() => setList('everyone')}>{t('Everyone')}</button>
                  <button className={list === 'mine' ? 'on' : ''} onClick={() => setList('mine')}>{t('Mine')}</button>
                </div>
                <span className="spacer" />
                {writable && <button className="btn sm" onClick={() => generalComment()}>{t('Comment on the whole item')}</button>}
              </div>
              <div className="filters" style={{ borderBottom: 0, paddingBottom: 0 }}>
                <PeopleLegend people={people.filter((p: any) => !p.removed)} hidden={hidden} toggle={toggle} />
                {item.versions.length > 1 && (
                  <label className="row small earlier-toggle">
                    <input type="checkbox" checked={showEarlier} onChange={(e) => setShowEarlier(e.target.checked)} />{t('Show earlier marks')}
                  </label>
                )}
              </div>
              <div className="panel-scroll">
                {listComments.length === 0 && (
                  <p className="muted">{writable ? t('Pick a tool below and mark what you want changed. Then explain it here.') : t('No comments on this item.')}</p>
                )}
                {currentComments.map((c: any) => (
                  <CommentCard key={c.id} c={c} ctx={ctx} act={actions(c)} selected={c.id === selected} expanded={c.id === selected} />
                ))}
                {historyComments.length > 0 && (
                  <div className="history-group">
                    <button className="history-toggle" aria-expanded={historyShown} onClick={() => setHistoryOpen(!historyShown)}>
                      <span><IconCaret open={historyShown} /></span>
                      {historyRounds === 1 ? t('History (Round 1)') : t('History (Rounds 1–{n})', { n: historyRounds })}
                      <span className="muted small">{historyComments.length}</span>
                    </button>
                    {historyShown && historyComments.map((c: any) => (
                      <CommentCard key={c.id} c={c} ctx={ctx} act={actions(c)} selected={c.id === selected} expanded={c.id === selected} />
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      )}

      {modal === 'send' && <SendModal data={data} mySaved={mySaved} toCheck={toCheck} seen={seen} base={base} close={() => setModal(null)} reload={reload} uploading={Object.keys(uploads.states).length} />}
      {modal === 'close' && <CloseModal data={data} base={base} close={() => setModal(null)} reload={reload} />}
      {reopen && <ReopenModal item={reopen} base={base} close={() => setReopen(null)} reload={reload} creatorName={creator.name} roundOpen />}
      {notMe && <NotMeModal name={me.name} creatorName={creator.name} base={base} token={token} close={() => setNotMe(false)} done={onNotMe} />}
      {consent && (
        <Modal title={t('Before your first recording')} onClose={() => setConsent(false)} cancelLabel={t('Not now')}
          confirm={{ label: t('Start recording'), run: async () => { localStorage.setItem(consentKey, '1'); setConsent(false); try { await rec.start(); } catch (e: any) { micFailed(e); } } }}>
          <p style={{ margin: 0 }}>{t('Your voice is saved with the comment. {name} and your co-reviewers can see and play it, along with its transcript.', { name: creator.name })}</p>
          <p style={{ margin: 0 }}>{t('The audio is deleted 12 months after the review completes. The transcript is kept.')}</p>
        </Modal>
      )}
      {keys && (
        <Modal title={t('Keyboard shortcuts')} onClose={() => setKeys(false)} cancelLabel={t('Close')}>
          <table className="table"><tbody>
            {[[t('H or V'), t('Hand')], ['P', t('Pen')], ['B', t('Box')], ['A', t('Arrow')], ['T', t('Highlighter')], ['Esc', t('Cancel / close the panel')], ['Ctrl/Cmd+Enter', t('Save the comment')], ['Ctrl/Cmd+Z, Shift+Ctrl/Cmd+Z', t('Undo, redo')], ['Hold O', t('Show the old version')], [t('Hold Space'), t('Pan')], [t('Ctrl/Cmd + scroll'), t('Zoom')], ['?', t('This list')]].map(([k, v]) => <tr key={k}><td className="mono">{k}</td><td>{v}</td></tr>)}
          </tbody></table>
        </Modal>
      )}
    </div>
  );
}

/* ---------- "Check changes": one card per comment the creator marked done ---------- */

function CheckQueue({ list, data, ctx, base, reload, close, colorOf }: {
  list: any[]; data: any; ctx: CardCtx; base: string; reload: () => void; close: () => void; colorOf: (id: number) => string;
}) {
  const creator = data.creator.name;
  // Answers count at once, before the reload brings the new statuses.
  const [answered, setAnswered] = useState<Record<number, string>>({});
  const statusOf = (c: any) => answered[c.id] ?? c.status;
  const checked = list.filter((c) => statusOf(c) !== 'done').length;
  const [idx, setIdx] = useState(() => Math.max(0, list.findIndex((c) => c.status === 'done')));
  const [finished, setFinished] = useState(false);
  const [holding, setHolding] = useState(false);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const replyRef = useRef<HTMLTextAreaElement>(null);
  const c = list[Math.min(idx, list.length - 1)];
  useEffect(() => { setReply(''); setHolding(false); }, [c?.id]);
  if (!c) return null;
  const item = data.items.find((i: any) => i.id === c.itemId);
  const oldV: Version | undefined = ctx.versionById(c.versionId);
  const newV: Version = item.versions.at(-1);
  const page = Math.min(c.page, newV.pageCount);
  const same = !!oldV && oldV.id !== newV.id && c.page <= oldV.pageCount && c.page <= newV.pageCount && sameAspect(oldV, newV, c.page);
  const status = statusOf(c);

  const goNext = (from = idx, answeredNow?: number) => {
    const open = (x: any) => x.id !== answeredNow && statusOf(x) === 'done';
    const after = list.findIndex((x, i) => i > from && open(x));
    const any = after >= 0 ? after : list.findIndex(open);
    if (any >= 0) setIdx(any); else setFinished(true);
  };
  const respond = async (result: 'fixed' | 'not_yet' | 'preferred_earlier') => {
    setBusy(true);
    try { await api.post(`${base}/comments/${c.id}/check`, { result }); }
    catch (e: any) { toast(e.message); setBusy(false); return; }
    setAnswered((a) => ({ ...a, [c.id]: result }));
    setBusy(false);
    reload();
    // "Not yet" reopens it with the reply box focused; no words are required.
    if (result === 'not_yet') setTimeout(() => replyRef.current?.focus(), 0);
    else goNext(idx, c.id);
  };
  const sendReply = async () => {
    if (!reply.trim()) return;
    setBusy(true);
    try { await api.post(`${base}/comments/${c.id}/replies`, { text: reply, ask: null }); setReply(''); toast(t('Reply sent')); reload(); }
    catch (e: any) { toast(e.message); }
    finally { setBusy(false); }
  };

  const head = (
    <div className="queue-head">
      <div className="grow col" style={{ gap: 2 }}>
        <b>{tn(list.length, '{name} marked {n} of your comments done', '{name} marked {n} of your comments done', { name: creator })}</b>
        <span className="small muted">{t('{checked} of {total} checked', { checked, total: list.length })}</span>
      </div>
      <button className="btn sm" onClick={close}>{t('Back to the review')}</button>
    </div>
  );
  if (finished) {
    return (
      <div className="queue">
        {head}
        <div className="status-page" style={{ alignItems: 'flex-start' }}>
          <h1>{t('All checked')}</h1>
          <p className="muted" style={{ margin: 0 }}>{t('Your answers are saved.')}</p>
          <button className="btn primary" onClick={close}>{t('Continue to the review')}</button>
        </div>
      </div>
    );
  }
  const label = { fixed: t('Fixed ✓'), not_yet: t('Not yet'), preferred_earlier: t('I preferred the earlier version') }[status as string];
  return (
    <div className="queue">
      {head}
      <div className="queue-card">
        <div className="queue-side">
          <div className="row small">
            <span className="grow"><b>#{c.number}</b> · {item.title}{c.reviewerId !== ctx.meId ? ` · ${c.author}` : ''}</span>
            <span className="muted">{t('{n} of {total}', { n: idx + 1, total: list.length })}</span>
          </div>
          {oldV && c.box && !c.general && (
            <div className="col" style={{ gap: 4 }}>
              <span className="small muted">{t('Your comment on v{n}', { n: oldV.number })}</span>
              <Crop version={oldV} page={c.page} box={c.box} marks={c.marks} color={colorOf(c.reviewerId)} cropUrl={c.cropUrl} maxHeight={200} />
            </div>
          )}
          {c.text ? <div style={{ whiteSpace: 'pre-wrap' }}>{commentText(c.text)}</div> : <div className="small muted">{t('Marks only, no words')}</div>}
          <div className="queue-note">
            <b>{creator}</b>{c.doneNote ? <div style={{ whiteSpace: 'pre-wrap' }}>{c.doneNote}</div> : <div className="small muted">{t('Marked it done, with no note.')}</div>}
          </div>
          {(() => {
            // The done note is also posted as the creator's reply: show it once, above.
            const replies = c.doneNote ? c.replies.filter((r: any) => !(r.authorKind === 'creator' && String(r.text).trim() === String(c.doneNote).trim())) : c.replies;
            return replies.length > 0 && (
            <div className="thread">
              {replies.slice(-3).map((r: any) => (
                <div key={r.id} className="reply"><b>{r.authorKind === 'creator' ? creator : r.author}</b> <span className="muted small">{shortTime(r.at)}</span>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{r.text}</div></div>
              ))}
            </div>
            );
          })()}
          {label && <div className="small"><Pill tone={status === 'fixed' ? 'fixed' : 'todo'}>{label}</Pill></div>}
          <div className="queue-btns">
            <button className={`btn big ${status === 'fixed' ? 'primary' : ''}`} disabled={busy} onClick={() => respond('fixed')}>✓ {t('Fixed')}</button>
            <button className={`btn big ${status === 'not_yet' ? 'primary' : ''}`} disabled={busy} onClick={() => respond('not_yet')}>✗ {t('Not yet')}</button>
            <MoreMenu items={[{ label: t('I preferred the earlier version'), run: () => respond('preferred_earlier') }]} />
          </div>
          <div className="reply-box">
            <textarea ref={replyRef} className="textarea" style={{ minHeight: 56 }} value={reply} onChange={(e) => setReply(e.target.value)}
              placeholder={t('Reply to {name} (optional)', { name: creator })} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) sendReply(); }} />
            <div className="row">
              <button className="btn sm" disabled={busy || !reply.trim()} onClick={sendReply}>{t('Reply')}</button>
              <span className="spacer" />
              <button className="btn sm ghost" disabled={idx === 0} onClick={() => setIdx(idx - 1)}>‹ {t('Previous')}</button>
              <button className="btn sm ghost" onClick={() => (idx < list.length - 1 ? setIdx(idx + 1) : goNext())}>{t('Next')} ›</button>
            </div>
          </div>
        </div>
        <div className="queue-stage">
          <Stage key={c.id} version={newV} page={page} tool="hand" label={t('v{n} (new)', { n: newV.number })}
            comments={same ? stageCommentsFor({ item, version: newV, page, comments: [c], colorOf, hidden: new Set(), selectedId: c.id }) : []}
            holdVersion={holding && same ? oldV : null} focus={c.box && !c.general ? { box: c.box, key: c.id } : null}>
            {same && oldV && <HoldButton label={`v${oldV.number}`} onHold={setHolding} />}
            {!same && oldV && oldV.id !== newV.id && <div className="stage-notes no-stage"><div className="stage-note">{t('Different shape: side by side only')}</div></div>}
          </Stage>
          {!same && oldV && oldV.id !== newV.id && (
            <Stage version={oldV} page={Math.min(c.page, oldV.pageCount)} tool="hand" label={`v${oldV.number}`}
              comments={stageCommentsFor({ item, version: oldV, page: c.page, comments: [c], colorOf, hidden: new Set() })}
              focus={c.box && !c.general ? { box: c.box, key: c.id } : null} />
          )}
        </div>
      </div>
    </div>
  );
}

function DecisionBar({ item, meId, decide, decided, total, base, review, reload, items }: { item: any; meId: number; decide: (d: string) => void; decided: number; total: number; base: string; review: any; reload: () => void; items: any[] }) {
  const [busy, setBusy] = useState(false);
  const [approveAll, setApproveAll] = useState(false);
  const phone = useIsPhone();
  const openStatuses = ['open', 'not_yet', 'preferred_earlier', 'done', 'fix_list'];
  const approvable = items.filter((i: any) => i.inRound && (!i.currentDecision || i.currentDecision === 'none')
    && !i.comments.some((c: any) => ['saved', 'sent'].includes(c.state) && openStatuses.includes(c.status)));
  // Only my own saved comments go out with my decision.
  const mine = item.comments.filter((c: any) => c.state === 'saved' && c.reviewerId === meId).length;
  const opts = [
    { id: 'approve', title: t('Approve'), sub: t('Done, no more changes') },
    { id: 'small_fixes', title: t('Approve with small fixes'), sub: mine ? tn(mine, 'Fixes open comments, sends the final file · sends your {n} comment', 'Fixes open comments, sends the final file · sends your {n} comments') : t('Fixes open comments, sends the final file') },
    { id: 'changes', title: t('Request changes'), sub: mine ? tn(mine, 'New version for review · sends your {n} comment', 'New version for review · sends your {n} comments') : t('New version for review') },
  ];
  const [vExp, setVExp] = useState(review.vExpectedAt ? toLocalInput(review.vExpectedAt) : '');
  return (
    <div className="col" style={{ gap: 0 }}>
      <div className="decision-bar">
        {opts.map((o) => (
          <button key={o.id} className={`decision ${item.currentDecision === o.id ? 'on' : ''}`} disabled={busy} style={{ hyphens: 'auto', overflowWrap: 'break-word', minWidth: 0 }}
            onClick={async () => { setBusy(true); await decide(o.id); setBusy(false); }}>
            <b>{o.title}</b><small>{o.sub}</small>
          </button>
        ))}
        <div className="col small" style={{ justifyContent: 'center', minWidth: 90 }}><b>{t('{n} of {total}', { n: decided, total })}</b><span className="muted">{t('decided')}</span></div>
      </div>
      {approvable.length > 0 && (
        <div className="row small" style={{ padding: '4px 12px 0', background: 'var(--panel)' }}>
          <button className="link" onClick={() => setApproveAll(true)}>{t('Approve all items without open comments ({n})', { n: approvable.length })}</button>
        </div>
      )}
      {approveAll && (
        <Modal title={t('Approve these items?')} onClose={() => setApproveAll(false)}
          confirm={{ label: t('Approve all'), run: async () => { await api.post(`${base}/approve-all`); setApproveAll(false); reload(); toast(t('Items approved')); } }}>
          <ul className="summary-list">{approvable.map((i: any) => <li key={i.id}>{i.title}</li>)}</ul>
          <p className="small muted" style={{ margin: 0 }}>{t('Only items with no decision and no open comments. You can change a decision until the round closes.')}</p>
        </Modal>
      )}
      {/* On phones the optional date waits until every item has a decision, to leave room for the work. */}
      {(!phone || decided === total) && <div className="row small" style={{ padding: '4px 12px 8px', background: 'var(--panel)' }}>
        <span className="muted">{t('When do you need v{n}? (optional)', { n: (review.roundNumber ?? 1) + 1 })}</span>
        <input type="datetime-local" className="input" style={{ width: 'auto', padding: '2px 6px' }} value={vExp} min={toLocalInput(review.dueAt ?? Date.now())}
          onChange={(e) => setVExp(e.target.value)} onBlur={() => api.post(`${base}/v-expected`, { at: vExp ? fromLocalInput(vExp) : null }).then(reload).catch((e) => toast(e.message))} />
      </div>}
    </div>
  );
}

function SendModal({ data, mySaved, toCheck, seen, base, close, reload, uploading }: { data: any; mySaved: any[]; toCheck: any[]; seen: Set<number>; base: string; close: () => void; reload: () => void; uploading: number }) {
  const items = new Set(mySaved.map((c) => c.itemId)).size;
  const notViewed = data.items.filter((i: any) => i.inRound && !seen.has(i.id)).length;
  const unchecked = toCheck.filter((c) => c.status === 'done');
  const creator = data.creator.name;
  // A question to the creator on a comment not sent yet is held until the comment goes out.
  const heldQuestions = mySaved.filter((c) => c.state === 'saved' && c.question && c.question.askerKind === 'reviewer' && c.question.askerReviewerId === data.me.id && c.question.targetKind === 'creator').length;
  return (
    <Modal title={mySaved.length ? t('Send to {name}?', { name: creator }) : t('Send "No changes from me"?')} onClose={close}
      confirm={{ label: t('Send'), run: async () => {
        const r = await api.post(`${base}/send`);
        close();
        reload();
        toast(t('Sent to {name} at {time}. You can still reply in threads.', { name: creator, time: clockTime(r.at) }), { ms: 6000 });
      } }}>
      <p style={{ margin: 0 }}>
        {mySaved.length ? <b>{tn(mySaved.length, '{n} comment on {items}', '{n} comments on {items}', { items: plural(items, 'item') })}</b> : t('You have no comments to send.')}
        {notViewed ? ` · ${tn(notViewed, '{n} item not viewed', '{n} items not viewed')}` : ''}
        {uploading ? ` · ${tn(uploading, '{n} voice clip uploading (it will follow)', '{n} voice clips uploading (they will follow)')}` : ''}
      </p>
      {heldQuestions > 0 && <p style={{ margin: 0 }}>{tn(heldQuestions, 'Your question to {name} goes out with this send.', 'Your {n} questions to {name} go out with this send.', { name: creator })}</p>}
      {unchecked.length > 0 && <p style={{ margin: 0 }}>{tn(unchecked.length, '{n} change not yet checked: {list}', '{n} changes not yet checked: {list}', { list: unchecked.map((c) => `#${c.number}`).join(', ') })}</p>}
      <p className="small muted" style={{ margin: 0 }}>{t("Once sent, comments can't be changed. While the round is open you can still send more.")}</p>
    </Modal>
  );
}

function CloseModal({ data, base, close, reload }: { data: any; base: string; close: () => void; reload: () => void }) {
  const notSent = data.reviewers.filter((r: any) => !r.removed && !r.sent && r.id !== data.me.id).map((r: any) => r.name);
  return (
    <Modal title={t('Send decisions and close the round?')} onClose={close}
      confirm={{ label: t('Send decisions and comments'), run: async () => { await api.post(`${base}/close`); close(); reload(); toast(t('Decisions sent. The round is closed.')); } }}>
      <ul className="summary-list">
        {data.items.filter((i: any) => i.inRound).map((i: any) => <li key={i.id}>{i.title}: <b>{decisionLabel(i.currentDecision)}</b></li>)}
      </ul>
      {notSent.length > 0 && <p style={{ margin: 0 }}>{tn(notSent.length, "{names} hasn't sent; their saved comments will be sent as they are.", "{names} haven't sent; their saved comments will be sent as they are.", { names: nameList(notSent) })}</p>}
      <p className="small muted" style={{ margin: 0 }}>{t('{name} is told right away. Threads stay open.', { name: data.creator.name })}</p>
    </Modal>
  );
}

