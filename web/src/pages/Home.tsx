import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api';
import { when } from '../format';
import { Modal, Pill } from '../components/ui';
import { t, tn } from '../i18n';
import { applyCreatorLang } from '../components/creatorLang';

export function Home() {
  const nav = useNavigate();
  const [me, setMe] = useState<any>(null);
  const [reviews, setReviews] = useState<any[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [deleted, setDeleted] = useState<any[]>([]);
  const loadDeleted = () => api.get('/api/reviews-deleted').then(setDeleted).catch(() => {});

  useEffect(() => {
    api.get('/api/me').then((m) => { applyCreatorLang(m.lang); setMe(m); }).catch((e) => e instanceof ApiError && e.status === 401 && nav('/login'));
    api.get('/api/reviews').then(setReviews).catch(() => {});
    loadDeleted();
  }, [nav]);

  if (!me) return null;
  const stateLabel = (r: any) => {
    if (r.state === 'draft') return <Pill tone="muted">{t('Draft')}</Pill>;
    if (r.state === 'completed') return <Pill tone="done">{t('Complete')}</Pill>;
    if (r.state === 'archived') return <Pill tone="closed">{t('Archived')}</Pill>;
    if (r.round?.state === 'open') return <Pill tone="sent">{t('Round {n} · Feedback due {when}', { n: r.round.number, when: when(r.round.dueAt) })}</Pill>;
    return <Pill tone="todo">{r.vExpectedAt ? t('Your turn · v{v} expected {when}', { v: r.round.number + 1, when: when(r.vExpectedAt) }) : t('Your turn · v{v}', { v: r.round.number + 1 })}</Pill>;
  };

  return (
    <>
      <div className="topbar">
        <Link to="/" className="brand"><span className="brand-dot" />Review</Link>
        <span className="spacer" />
        <span className="muted hide-phone">{me.name}</span>
        <Link to="/settings" className="btn ghost sm">{t('Settings')}</Link>
        <button className="btn ghost sm" onClick={async () => { await api.post('/api/auth/logout'); nav('/login'); }}>{t('Sign out')}</button>
      </div>
      <div className="page col" style={{ gap: 18 }}>
        <div className="row">
          <h1 className="grow">{t('What needs you')}</h1>
          <button className="btn primary" onClick={() => setCreating(true)}>{t('New review')}</button>
        </div>
        <div className="card">
          {reviews?.length === 0 && <div className="section muted">{t('No reviews yet. Create one, upload your work, and send each reviewer their personal link.')}</div>}
          {reviews?.map((r) => (
            <Link key={r.id} to={`/reviews/${r.id}`} className="review-row">
              <div className="grow col" style={{ gap: 4 }}>
                <b>{r.title}</b>
                <div className="row small muted" style={{ flexWrap: 'wrap' }}>
                  {stateLabel(r)}
                  <span>{tn(r.items, '{n} item', '{n} items')} · {tn(r.reviewers, '{n} reviewer', '{n} reviewers')}{r.round?.state === 'open' ? ` · ${(r.sent ? tn(r.sent, '{n} has sent', '{n} have sent') : t('nobody has sent yet'))}` : ''}</span>
                </div>
              </div>
              {r.questions > 0 && <span className="count q" title={t('Questions for you')}>{r.questions}</span>}
              {r.unread > 0 && <span className="count n" title={t('New activity')}>{r.unread}</span>}
              {r.toDo > 0 && r.round?.state === 'closed' && <span className="count" title={t('Comments to do')}>{r.toDo}</span>}
              {Number(r.finalPending ?? 0) > 0 && <span className="count" title={t('Final file pending')}>{t('Final file pending')} · {r.finalPending}</span>}
              {Number(r.vExpectedSoon ?? 0) > 0 && <span className="count" title={t('v{v} expected soon', { v: (r.round?.number ?? 0) + 1 })}>{t('v{v} expected soon', { v: (r.round?.number ?? 0) + 1 })}{Number(r.vExpectedSoon) > 1 ? ` · ${r.vExpectedSoon}` : ''}</span>}
            </Link>
          ))}
        </div>
        {deleted.length > 0 && (
          <div className="card section col">
            <h3>{t('Recently deleted')}</h3>
            {deleted.map((r) => (
              <div key={r.id} className="row">
                <span className="grow">{r.title} <span className="small muted">· {t('removed for good {when}', { when: when(r.purgeAt) })}</span></span>
                <button className="btn sm" onClick={async () => { await api.post(`/api/reviews/${r.id}/restore`); loadDeleted(); api.get('/api/reviews').then(setReviews); }}>{t('Restore')}</button>
              </div>
            ))}
          </div>
        )}
      </div>
      {creating && (
        <Modal title={t('New review')} onClose={() => setCreating(false)} cancelLabel={t('Cancel')}
          confirm={{ label: t('Create'), disabled: !title.trim(), run: async () => { const { id } = await api.post('/api/reviews', { title }); nav(`/reviews/${id}`); } }}>
          <div className="field"><label>{t('Title')}</label>
            <input className="input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('Brand identity v1')} /></div>
        </Modal>
      )}
    </>
  );
}
