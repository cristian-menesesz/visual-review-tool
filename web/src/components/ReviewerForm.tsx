import { useState } from 'react';
import { api } from '../api';
import { LANG_NAMES as NAMES, t } from '../i18n';

/** Kept for older imports: the languages by their own names, from i18n. */
export const LANG_NAMES: Record<string, string> = NAMES;
export const isPhone = (s: string) => !s.includes('@') && /^\+?[\d\s()-]{7,}$/.test(s.trim());

/** Name and one contact field. The channel follows from the contact; a backup email appears only for WhatsApp. */
export function ReviewerForm({ reviewId, first, onAdded, layout = 'row' }: { reviewId: number; first?: boolean; onAdded: () => void; layout?: 'row' | 'col' }) {
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [backupEmail, setBackupEmail] = useState('');
  const [lang, setLang] = useState('');
  const [more, setMore] = useState(false);
  const [err, setErr] = useState('');
  const phone = isPhone(contact);
  return (
    <form className={layout === 'row' ? 'col' : 'col card section'} onSubmit={async (e) => {
      e.preventDefault();
      setErr('');
      try {
        await api.post(`/api/reviews/${reviewId}/reviewers`, { name, contact, backupEmail: phone ? backupEmail : '', lang: lang || null });
        setName(''); setContact(''); setBackupEmail(''); setLang(''); setMore(false);
        onAdded();
      } catch (e: any) { setErr(e.message); }
    }}>
      {layout === 'col' && <h3>{t('Add a reviewer')}</h3>}
      <div className={layout === 'row' ? 'reviewer-row' : 'col'}>
        <input className="input" placeholder={t('Name')} value={name} onChange={(e) => setName(e.target.value)} />
        <input className="input" placeholder={t('Email or phone number')} value={contact} onChange={(e) => setContact(e.target.value)} />
        {layout === 'row' && <span className="small muted">{first ? t('First person is the Approver') : ''}</span>}
        <button className="btn" disabled={!name.trim() || !contact.trim()}>{t('Add')}</button>
      </div>
      {contact.trim() && <span className="small muted">{phone ? t('Messages go by WhatsApp') : contact.includes('@') ? t('Messages go by email') : ''}</span>}
      {phone && (
        <div className="field"><label>{t('Backup email (used if WhatsApp fails)')}</label>
          <input className="input" type="email" placeholder={t('name@example.com')} value={backupEmail} onChange={(e) => setBackupEmail(e.target.value)} /></div>
      )}
      {!more ? <button type="button" className="link small" style={{ alignSelf: 'flex-start' }} onClick={() => setMore(true)}>{t('More')}</button> : (
        <div className="field"><label>{t('Message language (optional)')}</label>
          <select className="input" style={{ width: 'auto' }} value={lang} onChange={(e) => setLang(e.target.value)}>
            <option value="">{t('Same as mine')}</option>
            {Object.entries(LANG_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></div>
      )}
      {err && <p className="error">{err}</p>}
    </form>
  );
}

/** One line on how the last message reached this reviewer. */
export function DeliveryLine({ r, onCopy }: { r: any; onCopy: () => void }) {
  if (r.unsubscribed) return <div className="small" style={{ color: 'var(--accent-ink)' }}>{t('Notifications off: send them the link yourself')} · <button className="link" onClick={onCopy}>{t('Copy link')}</button></div>;
  if (!r.delivery) return null;
  return <div className="small muted">{t('Last message: {text}', { text: r.delivery.text })}</div>;
}
