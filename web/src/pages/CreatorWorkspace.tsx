import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconX } from '../components/Icons';
import { Link } from 'react-router-dom';
import { api, upload } from '../api';
import { Stage } from '../canvas/Stage';
import { Version } from '../canvas/types';
import { CardCtx, CommentCard } from '../components/CommentCard';
import { Thumb } from '../components/media';
import { Avatar, Modal, Pill, toast, useDismiss, useIsPhone, useNow } from '../components/ui';
import { HoldButton, ItemIndex, PageControl, PeopleLegend, sameAsBefore, stageCommentsFor, useCompare, useHidden } from '../components/workspace';
import { colorFor, commentText, DECISION_LABEL, fixListOf, fromLocalInput, setCreatorTz, shortTime, toLocalInput, when } from '../format';
import { getLang, t, tn } from '../i18n';
import { tzEquivalents } from '../components/creatorLang';
import { ACCEPT, channelOf, Uploader } from './DraftSetup';
import { useNavigate } from 'react-router-dom';
import { DatesArea } from '../components/dates';
import { DeliveryLine, LANG_NAMES, ReviewerForm, isPhone } from '../components/ReviewerForm';

const OPEN = ['open', 'not_yet', 'preferred_earlier', 'fix_list'];
const listOf = (names: string[]) => new Intl.ListFormat(getLang(), { type: 'conjunction' }).format(names);

/** Under a due-date picker: the same moment for reviewers in another time zone ("= Fri 17:00 for Marta (Lima)"). */
export function TzNote({ at, reviewers }: { at: number; reviewers: any[] }) {
  const lines = tzEquivalents(at, reviewers);
  if (!lines.length) return null;
  return <div className="small muted col" style={{ gap: 0 }}>{lines.map((l, i) => <span key={i}>{l}</span>)}</div>;
}

export function CreatorWorkspace({ data, reload }: { data: any; reload: () => void }) {
  useNow();
  const phone = useIsPhone();
  const { review, items, reviewers, round, creator } = data;
  // Dates show the zone only when the viewer's differs from the creator's (for the creator: normally never).
  setCreatorTz(data.creatorTz);
  const [itemId, setItemId] = useState<number>(items[0]?.id);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number | null>(null);
  const [focus, setFocus] = useState<any>(null);
  const [hidden, toggle] = useHidden();
  const [holding, setHolding] = useState(false);
  const [tab, setTab] = useState<'comments' | 'people' | 'activity'>('comments');
  const [filter, setFilter] = useState<{ who: string; status: string }>({ who: 'all', status: 'all' });
  const [modal, setModal] = useState<null | { kind: string; [k: string]: any }>(null);
  const [checker, setChecker] = useState(false);
  const [hoverId, setHoverId] = useState<number | null>(null);
  const [showEarlier, setShowEarlier] = useState(false);
  const lastVisit = useRef<number>(Number(localStorage.getItem(`visit:${review.id}`) ?? 0));
  useEffect(() => () => localStorage.setItem(`visit:${review.id}`, String(Date.now())), [review.id]);

  const item = items.find((i: any) => i.id === itemId) ?? items[0];
  useEffect(() => { if (!items.find((i: any) => i.id === itemId) && items[0]) setItemId(items[0].id); }, [items, itemId]);
  const sentVersions: Version[] = item?.versions.filter((v: Version) => v.roundNumber != null) ?? [];
  const version = sentVersions.at(-1) ?? item?.versions.at(-1);
  const cmp = useCompare(item, version, page, false);
  const people = reviewers.map((r: any) => ({ id: r.id, name: r.name, color: colorFor(r.position), role: r.role, removed: r.removed }));
  const colorOf = (id: number) => people.find((p: any) => p.id === id)?.color ?? '#888';
  const approver = reviewers.find((r: any) => r.role === 'approver' && !r.removed);
  const roundOpen = round?.state === 'open';
  const isNew = (c: any) => (c.sentAt ?? 0) > lastVisit.current;

  const allComments = items.flatMap((i: any) => i.comments);
  const comments = (item?.comments ?? []).filter((c: any) => {
    if (filter.who !== 'all' && String(c.reviewerId) !== filter.who) return false;
    if (filter.status === 'todo') return OPEN.includes(c.status);
    if (filter.status === 'done') return ['done', 'fixed'].includes(c.status);
    if (filter.status === 'question') return !!c.question;
    return true;
  }).sort((a: any, b: any) => (b.question ? 1 : 0) - (a.question ? 1 : 0));

  // The creator can't draw, so every mark is "editable" here only in the sense that tapping it (Hand) selects its comment.
  const stageComments = useMemo(() => item && version
    ? stageCommentsFor({ item, version, page, comments: item.comments, colorOf, hidden, selectedId: selected, isNew, showEarlier }).map((c) => ({ ...c, editable: true }))
    : [], [item, version, page, hidden, selected, showEarlier]); // eslint-disable-line

  const select = useCallback((c: any) => {
    setSelected(c.id);
    if (c.page !== page && !c.general) setPage(c.page);
    if (c.box) setFocus({ box: c.general ? { x: 0, y: 0, w: 1, h: 1 } : c.box, key: Date.now() });
  }, [page]);

  /** A mark on the canvas was clicked: select its comment, show the Comments tab and scroll the list to it. */
  const reveal = (id: number) => {
    const c = item?.comments.find((x: any) => x.id === id);
    if (!c) return;
    select(c);
    setTab('comments');
    if (!comments.some((x: any) => x.id === id)) setFilter({ who: 'all', status: 'all' });
    const scroll = (tries: number) => {
      const el = document.querySelector(`.ws-panel [data-comment-id="${id}"]`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      else if (tries > 0) requestAnimationFrame(() => scroll(tries - 1));
    };
    requestAnimationFrame(() => scroll(10));
  };

  const ctx: CardCtx = {
    view: 'creator', creatorName: creator.name, approverName: approver?.name, people,
    versionById: (id) => items.flatMap((i: any) => i.versions).find((v: Version) => v.id === id),
    canWrite: review.state === 'active', roundOpen, roundNumber: round?.number,
  };
  const actions = (c: any) => ({
    reply: async (text: string, ask: any) => { await api.post(`/api/comments/${c.id}/replies`, { text, ask }); reload(); },
    clearQuestion: c.question?.askerKind === 'creator' ? async () => { await api.post(`/api/comments/${c.id}/clear-question`); reload(); } : undefined,
    done: async (done: boolean, note?: string) => { await api.post(`/api/comments/${c.id}/done`, { done, note }); reload(); },
    select: () => select(c),
    hover: (on: boolean) => setHoverId((h) => (on ? c.id : h === c.id ? null : h)),
  });

  const unread = data.notifications.filter((n: any) => !n.read_at).length;
  const doneCount = allComments.filter((c: any) => ['done', 'fixed'].includes(c.status)).length;
  const openCount = allComments.filter((c: any) => OPEN.includes(c.status)).length;
  const waiting = allComments.filter((c: any) => c.question).length;

  const [more, setMore] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  useDismiss(more, () => setMore(false), [moreRef]);
  const roundLine = review.state === 'completed' ? t('All approved. Review complete')
    : review.state === 'archived' ? t('Archived')
    : data.graceUntil ? t('Round {n} · reopened until {when}', { n: round.number, when: when(data.graceUntil) })
    : roundOpen ? t('Round {n} · Feedback due {when}', { n: round.number, when: when(round.dueAt) })
    : review.vExpectedAt ? t('Round {n} closed · your turn · v{v} expected {when}', { n: round.number, v: round.number + 1, when: when(review.vExpectedAt) })
    : t('Round {n} closed · your turn', { n: round.number });

  return (
    <div className="workspace">
      <div className="topbar">
        <Link to="/" className="brand"><span className="brand-dot" /></Link>
        <b className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{review.title}</b>
        <span className="due hide-phone">{roundLine}</span>
        {!roundOpen && review.state !== 'archived' && (
          <button className="btn primary" onClick={() => setModal({ kind: 'new-version' })}>{t('Send new version')}</button>
        )}
        <button className="btn ghost sm" onClick={() => { setTab('activity'); api.post(`/api/reviews/${review.id}/notifications/read`).then(reload); }}>
          {t('Activity')}{unread ? <span className="count n" style={{ marginLeft: 6 }}>{unread}</span> : null}
        </button>
        <div style={{ position: 'relative' }} ref={moreRef}>
          <button className="btn ghost sm" aria-label={t('More')} onClick={() => setMore(!more)}>⋯</button>
          {more && (
            <div className="menu" style={{ right: 0, left: 'auto' }} onClick={() => setMore(false)}>
              {review.state !== 'archived' && <button className="btn sm ghost" onClick={() => setModal({ kind: 'add-items' })}>{t('Add items…')}</button>}
              <a className="btn sm ghost" href={`/api/reviews/${review.id}/signoff.pdf`}>{t('Download sign-off record (PDF)')}</a>
              {review.state === 'archived'
                ? <button className="btn sm ghost" onClick={() => api.post(`/api/reviews/${review.id}/unarchive`).then(() => { reload(); toast(t('Review unarchived')); }).catch((e) => toast(e.message))}>{t('Unarchive')}</button>
                : <button className="btn sm ghost" onClick={() => setModal({ kind: 'archive' })}>{t('Archive review…')}</button>}
              <button className="btn sm ghost" onClick={() => setModal({ kind: 'delete' })}>{t('Delete review…')}</button>
            </div>
          )}
        </div>
      </div>
      {review.state === 'archived' && <div className="banner info">{t('Archived: reviewers\' links are read-only and show "Closed by {name}".', { name: creator.name })}</div>}
      {data.canGiveMoreTime && (
        <div className="banner">
          {round.record?.notSent?.length
            ? tn(round.record.notSent.length, "Feedback locked at the due date. {names} didn't send.", "Feedback locked at the due date. {names} didn't send.", { names: listOf(round.record.notSent) })
            : t('Feedback locked at the due date.')}{' '}
          <button className="link" onClick={() => setModal({ kind: 'grace' })}>{t('Give more time…')}</button>
        </div>
      )}
      {data.graceUntil && <div className="banner info">{t("Reopened until {when} for the people who still owe feedback. It ends early once everyone's in.", { when: when(data.graceUntil) })}</div>}
      {review.state === 'active' && (
        <DatesArea requests={data.dateRequests ?? []} side="creator" reload={reload}
          post={(sub, body) => api.post(`/api/reviews/${review.id}/date-requests${sub}`, body)}
          dates={[
            { kind: 'due', label: t('Feedback due'), at: roundOpen && !data.graceUntil ? round.dueAt : null, canAsk: roundOpen && !data.graceUntil },
            { kind: 'v_expected', label: t('"v{v} expected"', { v: round.number + 1 }), at: review.vExpectedAt, canAsk: !!review.vExpectedAt },
          ]} />
      )}
      {!roundOpen && review.state === 'active' && !review.vExpectedAt && (
        <div className="banner info">
          {t('No "v{v} expected" date yet.', { v: round.number + 1 })} <button className="link" onClick={() => setModal({ kind: 'target' })}>{t('Set your own target date')}</button>
        </div>
      )}

      <div className="ws-body">
        {!phone && <ItemIndex items={items} selected={item?.id} onSelect={(id) => { setItemId(id); setPage(1); setSelected(null); }}
          badge={(it) => ({ count: it.comments.filter((c: any) => OPEN.includes(c.status)).length, decision: it.done ? '✓' : it.currentDecision ? shortDecision(it.currentDecision) : undefined })} />}

        <div className="ws-center">
          {phone && (
            <div className="row" style={{ padding: 6, overflowX: 'auto', background: 'var(--panel)' }}>
              {items.map((it: any) => <button key={it.id} className={`chip ${it.id === item?.id ? 'on' : ''}`} onClick={() => { setItemId(it.id); setPage(1); }}>{it.title}</button>)}
            </div>
          )}
          <div className="row" style={{ padding: '8px 12px', background: 'var(--panel)', borderBottom: '1px solid var(--line)', flexWrap: 'wrap' }}>
            <PeopleLegend people={people.filter((p: any) => !p.removed)} hidden={hidden} toggle={toggle}
              earlier={sentVersions.length > 1 ? { on: showEarlier, toggle: () => setShowEarlier(!showEarlier) } : null} />
            <span className="spacer" />
            {item && <ItemStatus item={item} approverName={approver?.name} roundNumber={round?.number} />}
            {item && <ItemActions item={item} data={data} setModal={setModal} reload={reload} />}
            {item?.versions.at(-1)?.textState === 'failed' && (
              <div className="small muted" style={{ width: '100%' }}>{t('Text recognition failed: reviewers can still mark this item with the pen and box.')}</div>
            )}
          </div>
          {cmp.bar}
          {item && version ? (
            <div className={cmp.mode === 'side' ? 'side-by-side' : 'contents'}>
            {cmp.mode === 'side' && cmp.other && (
              <Stage version={cmp.other} page={Math.min(page, cmp.other.pageCount)} tool="hand" label={`v${cmp.other.number}`}
                comments={stageCommentsFor({ item, version: cmp.other, page, comments: item.comments, colorOf, hidden })}
                view={cmp.shared?.view} onView={cmp.shared?.onView} />
            )}
            <Stage version={version} page={page} comments={stageComments} selectedId={selected} hoverId={hoverId} tool="hand" checker={checker}
              compare={cmp.stageCompare} view={cmp.shared?.view} onView={cmp.shared?.onView}
              holdVersion={holding && cmp.mode === 'flip' && cmp.same ? cmp.other : null} label={t('v{v} · Round {n}', { v: version.number, n: version.roundNumber ?? round?.number })} focus={focus}
              onMarkerClick={reveal} onMarkTap={reveal}>
              <PageControl page={page} count={version.pageCount} onChange={setPage} />
              {cmp.other && cmp.mode === 'flip' && cmp.same && <HoldButton label={`v${cmp.other.number}`} onHold={setHolding} />}
              {version.hasAlpha && <button className="btn sm stage-note no-stage" onClick={() => setChecker(!checker)}>{checker ? t('Neutral background') : t('Checkerboard')}</button>}
              {version.cmyk && <div className="stage-note">{t('Print colors: on-screen colors are approximate')}</div>}
            </Stage>
            </div>
          ) : <div className="stage" />}
        </div>

        {!phone || tab ? (
          <div className="ws-panel" style={phone ? { position: 'static', height: 'auto', width: '100%', borderRadius: 0 } : undefined}>
            <div className="filters">
              <div className="seg">
                {(['comments', 'people', 'activity'] as const).map((k) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{{ comments: t('Comments'), people: t('Reviewers'), activity: t('Activity') }[k]}</button>)}
              </div>
            </div>
            {tab === 'comments' && (
              <>
                <div className="filters">
                  <select className="input" style={{ width: 'auto' }} value={filter.who} onChange={(e) => setFilter({ ...filter, who: e.target.value })}>
                    <option value="all">{t('Everyone')}</option>
                    {people.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <select className="input" style={{ width: 'auto' }} value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })}>
                    <option value="all">{t('All statuses')}</option><option value="todo">{t('To do')}</option><option value="done">{t('Done')}</option><option value="question">{t('Questions')}</option>
                  </select>
                  <span className="small muted" style={{ alignSelf: 'center' }}>{waiting ? t('{done} done · {open} open · {waiting} waiting on an answer', { done: doneCount, open: openCount, waiting }) : t('{done} done · {open} open', { done: doneCount, open: openCount })}</span>
                </div>
                <div className="panel-scroll">
                  {comments.length === 0 && <p className="muted">{roundOpen ? t('Comments appear here when a reviewer sends them.') : t('No comments match.')}</p>}
                  {comments.map((c: any) => (
                    <div key={c.id}>
                      {isNew(c) && <div className="small" style={{ color: 'var(--accent-ink)', fontWeight: 650 }}>{t('New since your last visit')}</div>}
                      <CommentCard c={c} ctx={{ ...ctx, itemDecision: item.currentDecision }} act={actions(c)} selected={c.id === selected} expanded={c.id === selected} />
                    </div>
                  ))}
                </div>
              </>
            )}
            {tab === 'people' && <ReviewersTab data={data} reload={reload} setModal={setModal} />}
            {tab === 'activity' && <ActivityTab data={data} />}
          </div>
        ) : null}
      </div>
      {modal && <CreatorModals modal={modal} close={() => setModal(null)} data={data} reload={reload} />}
    </div>
  );
}

const shortDecision = (d: string) => ({ approve: '✓', small_fixes: t('✓ fixes'), changes: '↻', none: '–' }[d] ?? '');

function ItemStatus({ item, approverName, roundNumber }: { item: any; approverName?: string; roundNumber?: number }) {
  const same = sameAsBefore(item, roundNumber);
  const status = <ItemDecisionStatus item={item} approverName={approverName} />;
  if (!same) return status;
  return <>{status}<Pill tone="muted">{t('Same as before (no new file)')}</Pill></>;
}

function ItemDecisionStatus({ item, approverName }: { item: any; approverName?: string }) {
  if (item.reopened) return <Pill tone="todo">{t('Reopened by {name}', { name: item.reopened.by })}</Pill>;
  if (item.done) return <Pill tone="done">{item.finalVersionNumber ? t('Final file') : t('Approved')}</Pill>;
  if (!item.inRound) return <Pill tone="done">{t('Approved')}</Pill>;
  if (!item.currentDecision) return <Pill tone="sent">{t("Waiting for {name}'s decision", { name: approverName })}</Pill>;
  if (item.currentDecision === 'none') return <Pill tone="muted">{t('No decision: moves to next round')}</Pill>;
  const fixes = fixListOf(item);
  return <>
    <Pill tone={item.currentDecision === 'changes' ? 'todo' : 'done'}>{DECISION_LABEL[item.currentDecision]}</Pill>
    {fixes.length > 0 && <Pill tone="todo">{t('Fix list ({n})', { n: fixes.length })}{fixes.every((c: any) => c.status === 'done') ? ' ✓' : ''}</Pill>}
  </>;
}

function ItemActions({ item, data, setModal, reload }: { item: any; data: any; setModal: (m: any) => void; reload: () => void }) {
  const round = data.round;
  const smallFixes = item.currentDecision === 'small_fixes' && round?.state === 'closed' && !item.done;
  // Replace or remove only while nobody has commented, and never for an item already approved.
  const canReplace = round?.state === 'open' && item.comments.length === 0 && item.inRound && !['approve', 'small_fixes'].includes(item.currentDecision);
  const fixes = item.comments.filter((c: any) => c.status === 'fix_list').length;
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="row">
      {smallFixes && (
        <>
          <span className="small">{item.finalVersionNumber ? t('Upload final file ☑') : t('Upload final file ☐')} · {fixes ? tn(fixes, 'Mark {n} fix done ☐', 'Mark {n} fixes done ☐') : t('Fixes done ☑')}</span>
          {!item.finalVersionNumber && <button className="btn sm primary" onClick={() => setModal({ kind: 'final', item })}>{t('Upload final file')}</button>}
        </>
      )}
      {canReplace && (
        <>
          <input ref={input} type="file" accept={ACCEPT} hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) setModal({ kind: 'replace', item, file: f });
          }} />
          <button className="btn sm ghost" onClick={() => input.current?.click()}>{t('Replace')}</button>
          <button className="btn sm ghost" onClick={() => setModal({ kind: 'remove-item', item })}>{t('Remove')}</button>
        </>
      )}
    </div>
  );
}

/** When a reviewer's link was opened: the latest 3 (newest first), the rest behind "Show all (n)". */
function OpensLine({ opens }: { opens: { at: number; device: string }[] }) {
  const [all, setAll] = useState(false);
  if (!opens.length) return null;
  const deviceName = (d: string) => ({ phone: t('phone'), tablet: t('tablet'), desktop: t('computer') }[d] ?? d);
  const shown = all ? opens : opens.slice(0, 3);
  return (
    <div className="small muted">
      {t('Opened: {list}', { list: shown.map((o) => `${shortTime(o.at)} (${deviceName(o.device)})`).join(', ') })}
      {opens.length > 3 && <> <button className="link" onClick={() => setAll(!all)}>{all ? t('Show fewer') : t('Show all ({n})', { n: opens.length })}</button></>}
    </div>
  );
}

function ReviewersTab({ data, reload, setModal }: { data: any; reload: () => void; setModal: (m: any) => void }) {
  const statusText = (r: any) => ({ not_viewed: t('Not viewed'), viewed: t('Viewed'), viewed_unsent: tn(r.unsentCount, 'Viewed · has {n} unsent comment', 'Viewed · has {n} unsent comments'), sent: t('Sent') }[r.status as string] ?? r.status);
  return (
    <div className="panel-scroll">
      {data.reviewers.filter((r: any) => !r.removed).map((r: any) => (
        <div key={r.id} className="ccard">
          <div className="head">
            <Avatar name={r.name} color={colorFor(r.position)} />
            <b className="grow">{r.name}</b>
            {r.role === 'approver' && <Pill tone="sent">{t('Approver')}</Pill>}
            <Pill tone={r.status === 'sent' ? 'done' : r.status === 'not_viewed' ? 'muted' : 'unsent'}>{statusText(r)}</Pill>
          </div>
          <div className="small muted">{r.contact} · {channelOf(r.contact)}{r.backupEmail ? ` · ${t('backup {email}', { email: r.backupEmail })}` : ''}{r.lang ? ` · ${LANG_NAMES[r.lang]}` : ''}</div>
          <DeliveryLine r={r} onCopy={async () => { await navigator.clipboard.writeText(location.origin + r.link); toast(t('Link copied')); }} />
          <OpensLine opens={r.opens} />
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button className="btn sm" onClick={async () => { await navigator.clipboard.writeText(location.origin + r.link); toast(t('Link copied')); }}>{t('Copy link')}</button>
            {r.role !== 'approver' && <button className="btn sm ghost" onClick={() => setModal({ kind: 'approver', reviewer: r })}>{t('Make Approver')}</button>}
            <button className="btn sm ghost" onClick={() => setModal({ kind: 'contact', reviewer: r })}>{t('Edit contact')}</button>
            <button className="btn sm ghost" onClick={() => setModal({ kind: 'new-link', reviewer: r })}>{t('Send new link')}</button>
            <button className="btn sm ghost" onClick={() => setModal({ kind: 'remove', reviewer: r })}>{t('Remove')}</button>
          </div>
        </div>
      ))}
      {!['archived', 'completed'].includes(data.review.state) && <ReviewerForm reviewId={data.review.id} onAdded={reload} layout="col" />}
    </div>
  );
}

function ActivityTab({ data }: { data: any }) {
  return (
    <div className="panel-scroll">
      {data.rounds.slice().reverse().filter((r: any) => r.record).map((r: any) => (
        <div key={r.id} className="ccard">
          <b>{r.closeReason === 'approver' ? t('Round {n} record · closed by the Approver · {when}', { n: r.number, when: shortTime(r.closedAt) }) : t('Round {n} record · locked at the due date · {when}', { n: r.number, when: shortTime(r.closedAt) })}</b>
          <ul className="summary-list small">
            {r.record.items.map((i: any) => <li key={i.itemId}>{i.title}: {DECISION_LABEL[i.decision]}{i.open ? ` · ${tn(i.open, '{n} comment open', '{n} comments open')}` : ''}</li>)}
          </ul>
          {r.record.notSent?.length > 0 && <div className="small muted">{t("Didn't send: {names}", { names: listOf(r.record.notSent) })}</div>}
        </div>
      ))}
      {data.notifications.map((n: any) => (
        <div key={n.id} className={`notif ${n.read_at ? '' : 'unread'}`}>
          <div>{n.text}</div>
          <div className="small muted">{shortTime(n.created_at)}{n.sends_message ? ` · ${t('message sent')}` : ''}</div>
        </div>
      ))}
    </div>
  );
}

/* ---------- Heavy-action modals ---------- */

/** Who has already opened an item (blueprint "Heavy actions"); nothing when the server didn't say. */
function OpenedBy({ item }: { item: any }) {
  if (!Array.isArray(item.openedBy)) return null;
  return <p style={{ margin: 0 }}>{item.openedBy.length ? t('Already opened by {names}', { names: listOf(item.openedBy) }) : t('Nobody has opened it yet')}</p>;
}

function CreatorModals({ modal, close, data, reload }: { modal: any; close: () => void; data: any; reload: () => void }) {
  const done = async () => { close(); reload(); };
  const reviewers = data.reviewers.filter((r: any) => !r.removed);
  const [keep, setKeep] = useState(true);
  const [newApprover, setNewApprover] = useState<string>('');
  const [targetDate, setTargetDate] = useState(toLocalInput(Date.now() + 3 * 86400e3));

  switch (modal.kind) {
    case 'grace': return <GraceModal data={data} close={close} reload={reload} />;
    case 'contact': return <ContactModal r={modal.reviewer} close={close} reload={reload} />;
    case 'delete': return <DeleteReviewModal review={data.review} close={close} />;
    case 'add-items':
      return (
        <Modal title={t('Add items')} onClose={() => { close(); reload(); }} cancelLabel={t('Close')}>
          <p style={{ margin: 0 }}>{data.round?.state === 'open'
            ? t('New items join the open round now. Reviewers see them the next time they look.')
            : t('New items go out with the next version.')}</p>
          <Uploader url={`/api/reviews/${data.review.id}/items`} onDone={() => reload()} />
        </Modal>
      );
    case 'archive':
      return (
        <Modal title={t('Archive "{title}"?', { title: data.review.title })} onClose={close}
          confirm={{ label: t('Archive'), run: async () => { await api.post(`/api/reviews/${data.review.id}/archive`); done(); } }}>
          <p style={{ margin: 0 }}>{t('Reviewers\' links become read-only and show "Closed by {name}". Threads close. No message is sent. You can unarchive it later.', { name: data.creator.name })}</p>
        </Modal>
      );
    case 'new-version': return <NewVersionModal data={data} close={close} reload={reload} />;
    case 'final': return <FinalFileModal item={modal.item} close={close} reload={reload} />;
    case 'target':
      return (
        <Modal title={t('Set your target date')} onClose={close} confirm={{ label: t('Save'), run: async () => { await api.patch(`/api/reviews/${data.review.id}`, { vExpectedAt: fromLocalInput(targetDate) }); done(); } }}>
          <p style={{ margin: 0 }}>{t('Reviewers see it as "v{v} expected".', { v: data.round.number + 1 })}</p>
          <input type="datetime-local" className="input" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
          <TzNote at={fromLocalInput(targetDate)} reviewers={reviewers} />
        </Modal>
      );
    case 'approver':
      return (
        <Modal title={t('Make {name} the Approver?', { name: modal.reviewer.name })} onClose={close}
          confirm={{ label: t('Reassign Approver'), run: async () => { await api.patch(`/api/reviewers/${modal.reviewer.id}`, { role: 'approver' }); done(); } }}>
          <p style={{ margin: 0 }}>{reviewers.find((r: any) => r.role === 'approver')?.name ?? t('Nobody')} → <b>{modal.reviewer.name}</b>. {t('Earlier decisions stay recorded under whoever made them. {name} gets a message.', { name: modal.reviewer.name })}</p>
        </Modal>
      );
    case 'new-link':
      return (
        <Modal title={t('Send {name} a new link?', { name: modal.reviewer.name })} onClose={close}
          confirm={{ label: t('Send new link'), run: async () => { await api.post(`/api/reviewers/${modal.reviewer.id}/new-link`); done(); toast(t('New link sent')); } }}>
          <p style={{ margin: 0 }}>{t('The old link will stop working. Their history is kept.')}</p>
        </Modal>
      );
    case 'remove': {
      const r = modal.reviewer;
      const needsApprover = r.role === 'approver';
      return (
        <Modal title={t('Remove {name}?', { name: r.name })} onClose={close}
          confirm={{ label: t('Remove'), danger: true, disabled: needsApprover && !newApprover, run: async () => { await api.del(`/api/reviewers/${r.id}`, { keepUnsent: keep, newApproverId: Number(newApprover) }); done(); } }}>
          <p style={{ margin: 0 }}>{t('Their link stops working now. Comments they sent stay under their name.')}</p>
          {r.unsentCount > 0 && (
            <div className="col">
              <b>{tn(r.unsentCount, '{name} has {n} unsent comment.', '{name} has {n} unsent comments.', { name: r.name })}</b>
              <label className="row"><input type="radio" checked={keep} onChange={() => setKeep(true)} /> {t('Keep them (sent, noted "kept when {name} was removed")', { name: r.name })}</label>
              <label className="row"><input type="radio" checked={!keep} onChange={() => setKeep(false)} /> {t('Discard them (wrong person or forwarded link)')}</label>
            </div>
          )}
          {needsApprover && (
            <div className="field"><label>{t('New Approver')}</label>
              <select className="input" value={newApprover} onChange={(e) => setNewApprover(e.target.value)}>
                <option value="">{t('Pick…')}</option>
                {reviewers.filter((x: any) => x.id !== r.id).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select></div>
          )}
        </Modal>
      );
    }
    case 'replace':
      return (
        <Modal title={t('Replace "{title}"?', { title: modal.item.title })} onClose={close}
          confirm={{ label: t('Replace'), run: async () => { await upload(`/api/items/${modal.item.id}/versions`, [modal.file]); done(); } }}>
          <p style={{ margin: 0 }}>{t('New file:')} <b>{modal.file.name}</b></p>
          <OpenedBy item={modal.item} />
          <p style={{ margin: 0 }}>{t('Reviewers who already opened it will see "{name} replaced this file".', { name: data.creator.name })}</p>
        </Modal>
      );
    case 'remove-item':
      return (
        <Modal title={t('Remove "{title}"?', { title: modal.item.title })} onClose={close}
          confirm={{ label: t('Remove'), danger: true, run: async () => { await api.del(`/api/items/${modal.item.id}`); done(); } }}>
          <p style={{ margin: 0 }}>{t('Nobody has commented on it yet.')}</p>
          <OpenedBy item={modal.item} />
        </Modal>
      );
  }
  return null;
}

function FinalFileModal({ item, close, reload }: { item: any; close: () => void; reload: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const fixes = item.comments.filter((c: any) => ['fix_list', 'done'].includes(c.status));
  return (
    <Modal title={t('Upload the final file for "{title}"', { title: item.title })} onClose={close}
      confirm={{ label: t('Upload final file'), disabled: !file, run: async () => { await upload(`/api/items/${item.id}/final`, [file!]); close(); reload(); } }}>
      <p style={{ margin: 0 }}>{t('Fix list:')}</p>
      <ul className="summary-list">{fixes.map((c: any) => <li key={c.id}>#{c.number} {commentText(c.text) || t('(marks only)')} {c.status === 'done' ? '✓' : ''}</li>)}</ul>
      <div className="field"><label>{t('Final file')}</label><input type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
      <p className="small muted" style={{ margin: 0 }}>{t('The Approver will see "Final file ready" and can compare it with the earlier version.')}</p>
    </Modal>
  );
}

/** Match each new file to the item it replaces, or mark it as new. The tool suggests matches by name. */
function NewVersionModal({ data, close, reload }: { data: any; close: () => void; reload: () => void }) {
  const { review, round, items } = data;
  const open = items.filter((i: any) => !i.done && !(i.currentDecision === 'approve' || i.currentDecision === 'small_fixes'));
  const prevLen = round.dueAt - round.openedAt;
  const [due, setDue] = useState(toLocalInput(Date.now() + Math.max(prevLen, 3600e3 * 2)));
  const [files, setFiles] = useState<{ file: File; match: string; url: string }[]>([]);
  const [step, setStep] = useState<'files' | 'confirm'>('files');
  const dueAt = fromLocalInput(due);
  const unsubscribed = data.reviewers.filter((r: any) => !r.removed && r.unsubscribed);
  const all = items.flatMap((i: any) => i.comments);
  const summary = {
    done: all.filter((c: any) => c.status === 'done').length,
    open: all.filter((c: any) => OPEN.includes(c.status) && c.status !== 'fix_list').length,
    waiting: all.filter((c: any) => c.question).length,
  };

  const suggest = (f: File, taken: Set<string>) => {
    const base = f.name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[_\-\s]*v?\d+$/, '');
    const hit = open.find((i: any) => !taken.has(String(i.id)) && (i.title.toLowerCase().replace(/[_\-\s]*v?\d+$/, '') === base || i.title.toLowerCase().includes(base) || base.includes(i.title.toLowerCase())));
    return hit ? String(hit.id) : 'new';
  };
  const addFiles = (list: FileList) => {
    const taken = new Set(files.map((f) => f.match));
    const next = Array.from(list).map((file) => { const match = suggest(file, taken); taken.add(match); return { file, match, url: URL.createObjectURL(file) }; });
    setFiles([...files, ...next]);
  };
  // Each file is uploaded on its own; one failing file doesn't stop the others. A file already uploaded (for the
  // same match) isn't sent twice when the creator retries.
  const uploaded = useRef(new Map<File, string>());
  const [failed, setFailed] = useState<{ file: File; error: string }[]>([]);
  const run = async () => {
    const errors: { file: File; error: string }[] = [];
    for (const f of files) {
      if (uploaded.current.get(f.file) === f.match) continue;
      try {
        if (f.match === 'new') {
          const r = await upload(`/api/reviews/${review.id}/items`, [f.file]);
          const e = r?.results?.find((x: any) => x.error);
          if (e) throw new Error(e.error);
        } else await upload(`/api/items/${f.match}/versions`, [f.file]);
        uploaded.current.set(f.file, f.match);
      } catch (e: any) {
        errors.push({ file: f.file, error: e?.message ?? t('Something went wrong') });
      }
    }
    const before = failed.map((x) => x.file);
    setFailed(errors);
    // Nothing goes out half-ready without asking: stop here the first time a file fails.
    if (errors.length && errors.some((e) => !before.includes(e.file))) return;
    const res = await api.post(`/api/reviews/${review.id}/rounds`, { dueAt });
    close();
    reload();
    toast(res.late ? t('New version sent (recorded as late)') : t('New version sent'));
  };

  if (step === 'files') {
    return (
      <Modal key="files" wide title={t('Send v{v}', { v: round.number + 1 })} onClose={close} confirm={{ label: t('Review and send…'), run: () => setStep('confirm'), disabled: dueAt < Date.now() + 3600e3 - 60e3 }}>
        <p style={{ margin: 0 }}>{t('Every item not yet approved is in the new round. Items without a new file show "Same as before".')}</p>
        <label className="dropzone">
          <input type="file" multiple accept={ACCEPT} hidden onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ''; }} />
          <b>{t('Choose the new files')}</b>
        </label>
        {files.map((f, i) => (
          <div key={i} className="row">
            <span className="grow">{f.file.name}{failed.some((x) => x.file === f.file) && <span className="error small"> · {t("Couldn't be prepared: {reason}", { reason: failed.find((x) => x.file === f.file)!.error })}</span>}</span>
            <select className="input" style={{ width: 'auto' }} value={f.match} onChange={(e) => setFiles(files.map((x, j) => (j === i ? { ...x, match: e.target.value } : x)))}>
              {open.map((it: any) => <option key={it.id} value={it.id}>{t('Replaces "{title}"', { title: it.title })}</option>)}
              <option value="new">{t('New item')}</option>
            </select>
            <button className="btn ghost sm" onClick={() => setFiles(files.filter((_, j) => j !== i))}>{<IconX />}</button>
          </div>
        ))}
        <div className="field"><label>{t('Feedback due')}</label>
          <input type="datetime-local" className="input" value={due} onChange={(e) => setDue(e.target.value)} />
          <span className="small muted">{when(dueAt, { standalone: true })}</span>
          <TzNote at={dueAt} reviewers={data.reviewers} /></div>
      </Modal>
    );
  }
  return (
    <Modal key="confirm" wide title={tn(data.reviewers.filter((r: any) => !r.removed).length, 'Send v{v} to {n} reviewer?', 'Send v{v} to {n} reviewers?', { v: round.number + 1 })} onClose={() => setStep('files')}
      confirm={{ label: failed.length ? tn(failed.length, 'Send without the failed file', 'Send without the {n} failed files') : t('Send new version'), run }}>
      {failed.length > 0 && (
        <div className="banner" style={{ margin: 0 }}>
          {failed.map((f, i) => <div key={i}>{t('{name} couldn\'t be prepared: replace it or send without it', { name: f.file.name })} <span className="small muted">({f.error})</span></div>)}
          <div className="small muted">{t('Go back to replace it, or send now: those items stay as before.')}</div>
        </div>
      )}
      {open.map((it: any) => {
        const f = files.find((x) => x.match === String(it.id));
        const old = it.versions.filter((v: any) => v.roundNumber != null).at(-1);
        return (
          <div key={it.id} className="match">
            <div className="tn">{old && <Thumb version={old} max={120} />}</div>
            <span>→</span>
            <div className="tn">{f ? (f.file.type.startsWith('image/') ? <img src={f.url} alt="" /> : <span className="small">PDF</span>) : <span className="small muted">{t('same')}</span>}</div>
            <span className="small"><b>{it.title}</b><br />{f && !failed.some((x) => x.file === f.file) ? f.file.name : t('Same as before (no new file)')}</span>
          </div>
        );
      })}
      {files.filter((f) => f.match === 'new').map((f, i) => <div key={i} className="small">{t('New item:')} <b>{f.file.name}</b></div>)}
      <p style={{ margin: 0 }}>{t('{done} done · {open} open · {waiting} waiting on an answer', summary)}</p>
      <p style={{ margin: 0 }}>{t('Feedback due {when}.', { when: when(dueAt) })}</p>
      <TzNote at={dueAt} reviewers={data.reviewers} />
      {unsubscribed.map((r: any) => (
        <div key={r.id} className="small" style={{ color: 'var(--accent-ink)' }}>
          <b>{r.name}</b>: {t('Notifications off: send them the link yourself')} · <button className="link" onClick={async () => { await navigator.clipboard.writeText(location.origin + r.link); toast(t('Link copied')); }}>{t('Copy link')}</button>
        </div>
      ))}
    </Modal>
  );
}

/* ---------- More time, contacts, deleting ---------- */

function GraceModal({ data, close, reload }: { data: any; close: () => void; reload: () => void }) {
  const [len, setLen] = useState('14400000');
  const [custom, setCustom] = useState(toLocalInput(Date.now() + 2 * 86400e3));
  const ms = len === 'custom' ? fromLocalInput(custom) - Date.now() : Number(len);
  const valid = ms >= 3600e3 && ms <= 7 * 86400e3;
  const round = data.round;
  const owe = data.reviewers.filter((r: any) => !r.removed && r.status !== 'sent');
  const undecided = data.items.filter((i: any) => i.inRound && (!i.currentDecision || i.currentDecision === 'none'));
  const approver = data.reviewers.find((r: any) => r.role === 'approver' && !r.removed);
  const told = [...owe.map((r: any) => r.name), ...(undecided.length && approver && !owe.some((r: any) => r.id === approver.id) ? [approver.name] : [])];
  return (
    <Modal title={t('Give more time?')} onClose={close}
      confirm={{ label: t('Give more time'), disabled: !valid, run: async () => { await api.post(`/api/reviews/${data.review.id}/grace`, { ms }); close(); reload(); toast(t('More time given')); } }}>
      <p style={{ margin: 0 }}>{undecided.length
        ? tn(undecided.length, 'Round {round} reopens from now for the people who still owe feedback, and {approver} can decide the {n} item without a decision. Comments already sent stay locked.', 'Round {round} reopens from now for the people who still owe feedback, and {approver} can decide the {n} items without a decision. Comments already sent stay locked.', { round: round.number, approver: approver?.name ?? t('the Approver') })
        : t('Round {round} reopens from now for the people who still owe feedback. Comments already sent stay locked.', { round: round.number })}</p>
      <div className="seg" style={{ alignSelf: 'flex-start' }}>
        {[['14400000', t('4 hours')], ['28800000', t('8 hours')], ['86400000', t('1 day')], ['custom', t('Custom')]].map(([v, l]) => (
          <button key={v} className={len === v ? 'on' : ''} onClick={() => setLen(v)}>{l}</button>
        ))}
      </div>
      {len === 'custom' && <div className="field"><label>{t('Until (up to 7 days)')}</label><input type="datetime-local" className="input" value={custom} onChange={(e) => setCustom(e.target.value)} /></div>}
      {valid ? <><p style={{ margin: 0 }}>{t("Until {when}. It ends early once everyone's in; you can't cut it short.", { when: when(Date.now() + ms) })}</p><TzNote at={Date.now() + ms} reviewers={data.reviewers.filter((r: any) => told.includes(r.name))} /></> : <p className="error" style={{ margin: 0 }}>{t('Choose between 1 hour and 7 days.')}</p>}
      <p style={{ margin: 0 }}>{told.length ? t('Told: {names}', { names: listOf(told) }) : t('Told: nobody (everyone has sent and every item has a decision)')}</p>
    </Modal>
  );
}

function ContactModal({ r, close, reload }: { r: any; close: () => void; reload: () => void }) {
  const [contact, setContact] = useState(r.contact);
  const [backupEmail, setBackupEmail] = useState(r.backupEmail ?? '');
  const [lang, setLang] = useState(r.lang ?? '');
  return (
    <Modal title={t("{name}'s contact", { name: r.name })} onClose={close}
      confirm={{ label: t('Save'), disabled: !contact.trim(), run: async () => { await api.patch(`/api/reviewers/${r.id}`, { contact, backupEmail: isPhone(contact) ? backupEmail : '', lang: lang || null }); close(); reload(); } }}>
      <div className="field"><label>{t('Email or phone number')}</label><input className="input" value={contact} onChange={(e) => setContact(e.target.value)} /></div>
      {isPhone(contact) && <div className="field"><label>{t('Backup email (used if WhatsApp fails)')}</label><input className="input" type="email" value={backupEmail} onChange={(e) => setBackupEmail(e.target.value)} /></div>}
      <div className="field"><label>{t('Message language')}</label>
        <select className="input" value={lang} onChange={(e) => setLang(e.target.value)}>
          <option value="">{t('Same as mine')}</option>
          {Object.entries(LANG_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select></div>
    </Modal>
  );
}

export function DeleteReviewModal({ review, close }: { review: any; close: () => void }) {
  const nav = useNavigate();
  const [typed, setTyped] = useState('');
  return (
    <Modal title={t('Delete "{title}"?', { title: review.title })} onClose={close}
      confirm={{ label: t('Delete review'), danger: true, disabled: typed.trim().toLowerCase() !== review.title.trim().toLowerCase(), run: async () => {
        await api.post(`/api/reviews/${review.id}/delete`, { confirm: typed });
        close();
        toast(t('Review deleted. You can restore it for 30 days from your reviews list.'), { ms: 7000 });
        nav('/');
      } }}>
      <p style={{ margin: 0 }}>{t("Reviewers' links stop working now. For 30 days you can restore it; after that its files, recordings and links are removed for good.")}</p>
      <div className="field"><label>{t('Type the title to confirm:')} <b>{review.title}</b></label>
        <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus /></div>
    </Modal>
  );
}
