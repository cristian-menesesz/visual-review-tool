import { useState } from 'react';
import { api } from '../api';
import { t } from '../i18n';

export function Login() {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [sent, setSent] = useState<{ devLink?: string } | null>(null);
  const [error, setError] = useState('');
  const expired = new URLSearchParams(location.search).has('expired');

  return (
    <div className="login">
      <form className="card" onSubmit={async (e) => {
        e.preventDefault();
        setError('');
        try { setSent(await api.post('/api/auth/request', { email, name })); } catch (err: any) { setError(err.message); }
      }}>
        <div className="brand"><span className="brand-dot" />Review</div>
        <h1>{t('Sign in')}</h1>
        {expired && <p className="error">{t('That sign-in link expired or was already used. Ask for a new one.')}</p>}
        {sent ? (
          <>
            <p>{t('We sent a sign-in link to {email}. Open it on this device.', { email })}</p>
            {sent.devLink && <p className="small muted">{t('Development mode:')} <a href={sent.devLink}>{t('open the sign-in link')}</a></p>}
          </>
        ) : (
          <>
            <div className="field"><label>{t('Your name (shown to your reviewers)')}</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('Ana López')} autoComplete="name" /></div>
            <div className="field"><label>{t('Email')}</label>
              <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t('you@studio.com')} autoComplete="email" /></div>
            {error && <p className="error">{error}</p>}
            <button className="btn primary big">{t('Email me a sign-in link')}</button>
            <p className="small muted">{t('Reviewers never need an account: they get a personal link.')}</p>
          </>
        )}
      </form>
    </div>
  );
}
