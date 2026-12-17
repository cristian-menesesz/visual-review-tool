import { ReviewerForm, LANG_NAMES } from '../components/ReviewerForm';
import { IconX } from '../components/Icons';
import { DeleteReviewModal, TzNote } from './CreatorWorkspace';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, upload } from '../api';
import { colorFor, fromLocalInput, toLocalInput, when } from '../format';
import { t, tn } from '../i18n';
import { Thumb } from '../components/media';
import { Avatar, Modal, toast } from '../components/ui';
import { Stage } from '../canvas/Stage';
import { PageControl } from '../components/workspace';

export const ACCEPT = '.png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf';

export function Uploader({ url, onDone, label }: { url: string; onDone: (results: any[]) => void; label?: string }) {
  const [over, setOver] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [errors, setErrors] = useState<{ name: string; error: string }[]>([]);
  const go = async (files: FileList | File[]) => {
    if (!files.length) return;
    setErrors([]);
    setProgress(0);
    try {
      const res = await upload(url, files, setProgress);
      setErrors(res.results.filter((r: any) => r.error));
      onDone(res.results);
    } catch (e: any) {
      setErrors([{ name: t('Upload'), error: e.message }]);
    } finally { setProgress(null); }
  };
  return (
    <div className="col">
      <label className={`dropzone ${over ? 'over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); go(e.dataTransfer.files); }}>
        <input type="file" multiple accept={ACCEPT} hidden onChange={(e) => { go(e.target.files!); e.target.value = ''; }} />
        {progress != null ? <b>{t('Uploading and preparing… {pct}%', { pct: Math.round(progress * 100) })}</b> : <><b>{label ?? t('Drop files here or choose them')}</b><div className="small muted">{t('PNG, JPEG, WebP or PDF · images up to 50 MB · PDFs up to 100 MB and 300 pages')}</div></>}
      </label>
      {errors.length > 0 && <ul className="file-errors">{errors.map((e, i) => <li key={i}><b>{e.name}</b> — {e.error}</li>)}</ul>}
    </div>
  );
}

export function channelOf(contact: string) {
  if (!contact) return '';
  return contact.includes('@') ? t('Email') : 'WhatsApp';
}

export function DraftSetup({ data, reload }: { data: any; reload: () => void }) {
  const { review, items, reviewers } = data;
  const [title, setTitle] = useState(review.title);
  const [deleting, setDeleting] = useState(false);
  const [due, setDue] = useState(toLocalInput(review.draftDueAt));
  const [confirm, setConfirm] = useState(false);
  const [preview, setPreview] = useState(false);
  const dueAt = fromLocalInput(due);
  const dueValid = dueAt >= Date.now() + 3600e3 - 60e3;

  const copy = async (link: string) => { await navigator.clipboard.writeText(location.origin + link); toast(t('Link copied')); };
  const approver = reviewers.find((r: any) => r.role === 'approver');
  const ready = items.length > 0 && reviewers.length > 0 && !!approver && dueValid && title.trim();

  return (
    <>
      <div className="topbar">
        <Link to="/" className="brand"><span className="brand-dot" />Review</Link>
        <span className="muted hide-phone">/ {t('Draft')}</span>
        <span className="spacer" />
        <button className="btn ghost sm" onClick={() => setDeleting(true)}>{t('Delete draft')}</button>
        <button className="btn ghost sm" disabled={!items.length} onClick={() => setPreview(true)}>{t('Preview as a reviewer')}</button>
        <button className="btn primary" disabled={!ready} onClick={() => setConfirm(true)}>{t('Send review')}</button>
      </div>
      <div className="page col" style={{ gap: 16 }}>
        <input className="input" style={{ fontSize: 22, fontWeight: 650, border: 0, background: 'transparent', padding: 0 }} value={title}
          onChange={(e) => setTitle(e.target.value)} onBlur={() => title.trim() && title !== review.title && api.patch(`/api/reviews/${review.id}`, { title }).then(reload)} />
        <p className="muted" style={{ margin: 0 }}>{t('Until you send it, this review is a draft and nothing goes out.')}</p>

        <div className="card section">
          <h3>{t('1 · Items ({count}/50)', { count: items.length })}</h3>
          <Uploader url={`/api/reviews/${review.id}/items`} onDone={reload} />
          {items.length > 0 && (
            <div className="thumbs">
              {items.map((it: any) => {
                const v = it.versions.at(-1);
                return (
                  <div key={it.id} className="thumb">
                    <div className="img"><Thumb version={v} /></div>
                    <div className="meta">
                      <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={v.originalName}>{it.title}</span>
                      {v.kind === 'pdf' && <span className="muted">{tn(v.pageCount, '{n} page', '{n} pages')}</span>}
                      <button className="btn ghost sm" onClick={() => api.del(`/api/items/${it.id}`).then(reload)} aria-label={t('Remove')}>{<IconX />}</button>
                    </div>
                    {v.cmyk && <div className="small muted" style={{ padding: '0 8px 6px' }}>{t('Print colors: on-screen colors are approximate')}</div>}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="card section">
          <h3>{t('2 · Reviewers')}</h3>
          {reviewers.map((r: any) => (
            <div key={r.id} className="reviewer-row">
              <div className="row"><Avatar name={r.name} color={colorFor(r.position)} /><b>{r.name}</b></div>
              <div className="small muted">{r.contact} · {channelOf(r.contact)}{r.backupEmail ? ` · ${t('backup {email}', { email: r.backupEmail })}` : ''}{r.lang ? ` · ${LANG_NAMES[r.lang]}` : ''}</div>
              <button className={`chip ${r.role === 'approver' ? 'on' : ''}`} title={t('The Approver decides on each item')}
                onClick={() => r.role !== 'approver' && api.patch(`/api/reviewers/${r.id}`, { role: 'approver' }).then(reload)}>
                {r.role === 'approver' ? t('Approver') : t('Make Approver')}
              </button>
              <div className="row">
                <button className="btn ghost sm" onClick={() => copy(r.link)}>{t('Copy link')}</button>
                <button className="btn ghost sm" aria-label={t('Remove')} onClick={() => api.del(`/api/reviewers/${r.id}`).then(reload)}>{<IconX />}</button>
              </div>
            </div>
          ))}
          <ReviewerForm reviewId={review.id} first={reviewers.length === 0} onAdded={reload} />
        </div>

        <div className="card section">
          <h3>{t('3 · Feedback due')}</h3>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <input type="datetime-local" className="input" style={{ width: 'auto' }} value={due}
              onChange={(e) => setDue(e.target.value)} onBlur={() => dueValid && api.patch(`/api/reviews/${review.id}`, { dueAt })} />
            <span className={dueValid ? 'muted' : 'error'}>{dueValid ? when(dueAt, { standalone: true }) : t('Must be at least 1 hour from now')}</span>
          </div>
          {dueValid && <TzNote at={dueAt} reviewers={reviewers} />}
          <p className="small muted" style={{ margin: 0 }}>{t('At this time feedback locks: unsent comments are sent as they are, and threads stay open.')}</p>
        </div>
      </div>

      {preview && <PreviewModal items={items} approverName={approver?.name} close={() => setPreview(false)} />}
      {deleting && <DeleteReviewModal review={review} close={() => setDeleting(false)} />}
      {confirm && (
        <Modal title={t('Send this review?')} onClose={() => setConfirm(false)}
          confirm={{ label: t('Send review'), run: async () => { await api.post(`/api/reviews/${review.id}/send`, { dueAt }); setConfirm(false); reload(); toast(t('Review sent')); } }}>
          <p style={{ margin: 0 }}>{tn(items.length, '{n} item goes to:', '{n} items go to:')}</p>
          <ul className="summary-list">
            {reviewers.map((r: any) => <li key={r.id}>{r.name}{r.role === 'approver' ? ` — ${t('Approver')}` : ''} <span className="muted small">({r.contact.includes('@') ? t('email') : 'WhatsApp'})</span></li>)}
          </ul>
          <p style={{ margin: 0 }}>{t('Feedback due {when}.', { when: when(dueAt) })}</p>
          <TzNote at={dueAt} reviewers={reviewers} />
        </Modal>
      )}
    </>
  );
}

/**
 * "Preview as a reviewer" (optional, before sending): the items as the Approver will see them, read-only.
 * Nothing is created, saved or sent.
 */
function PreviewModal({ items, approverName, close }: { items: any[]; approverName?: string; close: () => void }) {
  const [itemId, setItemId] = useState<number>(items[0]?.id);
  const [page, setPage] = useState(1);
  const item = items.find((i) => i.id === itemId) ?? items[0];
  const version = item?.versions.at(-1);
  const opts = [
    { id: 'approve', title: t('Approve'), sub: t('Done, no more changes') },
    { id: 'small_fixes', title: t('Approve with small fixes'), sub: t('Fixes open comments, sends the final file') },
    { id: 'changes', title: t('Request changes'), sub: t('New version for review') },
  ];
  return (
    <Modal wide title={approverName ? t('Preview as {name} (Approver) sees it', { name: approverName }) : t('Preview as a reviewer')} onClose={close} cancelLabel={t('Close')}>
      <div className="banner info" style={{ margin: 0 }}>{t('Preview: nothing here is saved or sent')}</div>
      {items.length > 1 && (
        <div className="row" style={{ overflowX: 'auto' }}>
          {items.map((it) => <button key={it.id} className={`chip ${it.id === item?.id ? 'on' : ''}`} onClick={() => { setItemId(it.id); setPage(1); }}>{it.title}</button>)}
        </div>
      )}
      {version && (
        <div style={{ height: '55vh', display: 'flex', flexDirection: 'column', borderRadius: 8, overflow: 'hidden' }}>
          <Stage key={version.id} version={version} page={page} comments={[]} tool="hand" label={t('v{v} · Round {n}', { v: version.number, n: 1 })}>
            <PageControl page={page} count={version.pageCount} onChange={setPage} />
          </Stage>
        </div>
      )}
      <div className="decision-bar" aria-disabled="true">
        {opts.map((o) => (
          <button key={o.id} className="decision" disabled title={t('Preview: nothing here is saved or sent')} style={{ minWidth: 0, overflowWrap: 'break-word' }}>
            <b>{o.title}</b><small>{o.sub}</small>
          </button>
        ))}
      </div>
    </Modal>
  );
}
