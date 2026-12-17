import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { when } from '../format';
import { Modal, toast } from './ui';
import { LANG_NAMES, LANGS, getLang, isLang, setLang, browserLang, t } from '../i18n';

const CH_NAMES: Record<string, string> = { whatsapp: 'WhatsApp', slack: 'Slack', discord: 'Discord' };
const chName = (c: string) => (c === 'email' ? t('Email') : CH_NAMES[c] ?? c);

/** Notification channels: one main channel, and a backup used only when the main one fails. */
export function ChannelsSection() {
  const [ch, setCh] = useState<any>(null);
  const [slack, setSlack] = useState('');
  const [discord, setDiscord] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [err, setErr] = useState('');
  const load = () => api.get('/api/me/channels').then((c) => { setCh(c); setSlack(c.slack_webhook ?? ''); setDiscord(c.discord_webhook ?? ''); setWhatsapp(c.whatsapp ?? ''); });
  useEffect(() => { load(); }, []);
  if (!ch) return null;
  const save = async (patch: any, test?: string) => {
    setErr('');
    try {
      await api.patch('/api/me/channels', patch);
      if (test) { await api.post('/api/me/channels/test', { channel: test }); toast(t('Test message sent by {channel}', { channel: chName(test) })); }
      load();
    } catch (e: any) { setErr(e.message); load(); }
  };
  const available = ['email', ...(ch.whatsapp ? ['whatsapp'] : []), ...(ch.slack_webhook ? ['slack'] : []), ...(ch.discord_webhook ? ['discord'] : [])];
  return (
    <div className="card section col">
      <h3>{t('Notifications')}</h3>
      <p className="small muted" style={{ margin: 0 }}>{t("Only events that need you send a message. Everything is also in each review's Activity.")}</p>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <div className="field"><label>{t('Main channel')}</label>
          <select className="input" value={ch.main} onChange={(e) => save({ main: e.target.value })}>
            {available.map((c) => <option key={c} value={c}>{chName(c)}{c === 'email' ? ` (${ch.email})` : ''}</option>)}
          </select></div>
        <div className="field"><label>{t('Backup (only if the main one fails)')}</label>
          <select className="input" value={ch.backup ?? ''} onChange={(e) => save({ backup: e.target.value || null })}>
            <option value="">{ch.main === 'email' ? t('None') : t('Email (default)')}</option>
            {available.filter((c) => c !== ch.main).map((c) => <option key={c} value={c}>{chName(c)}</option>)}
          </select></div>
      </div>
      <div className="field"><label>{t('Slack incoming webhook (your own workspace)')}</label>
        <div className="row"><input className="input" placeholder="https://hooks.slack.com/services/…" value={slack} onChange={(e) => setSlack(e.target.value)} />
          <button className="btn sm" disabled={slack === (ch.slack_webhook ?? '')} onClick={() => save({ slack_webhook: slack || null }, slack ? 'slack' : undefined)}>{slack ? t('Connect & test') : t('Disconnect')}</button></div></div>
      <div className="field"><label>{t('Discord webhook (your own server)')}</label>
        <div className="row"><input className="input" placeholder="https://discord.com/api/webhooks/…" value={discord} onChange={(e) => setDiscord(e.target.value)} />
          <button className="btn sm" disabled={discord === (ch.discord_webhook ?? '')} onClick={() => save({ discord_webhook: discord || null }, discord ? 'discord' : undefined)}>{discord ? t('Connect & test') : t('Disconnect')}</button></div></div>
      <div className="field"><label>{t('Your WhatsApp number')}</label>
        <div className="row"><input className="input" placeholder="+34 600 000 000" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} />
          <button className="btn sm" disabled={whatsapp === (ch.whatsapp ?? '')} onClick={() => save({ whatsapp: whatsapp || null }, whatsapp ? 'whatsapp' : undefined)}>{whatsapp ? t('Connect & test') : t('Remove')}</button></div>
        <span className="small muted">{t('Messages come from our dedicated WhatsApp number. Tell your clients to expect a message from it; email takes over automatically if WhatsApp fails.')}</span></div>
      {err && <p className="error">{err}</p>}
    </div>
  );
}

const size = (n: number) => (n >= 1024 ** 3 ? t('{n} GB', { n: (n / 1024 ** 3).toLocaleString(getLang(), { maximumFractionDigits: 1 }) }) : t('{n} MB', { n: (n / 1024 ** 2).toLocaleString(getLang(), { maximumFractionDigits: n < 10 * 1024 ** 2 ? 1 : 0 }) }));

export function StorageSection() {
  const [s, setS] = useState<any>(null);
  useEffect(() => { api.get('/api/me/storage').then(setS); }, []);
  if (!s) return null;
  const pct = Math.min(100, (s.used / s.quota) * 100);
  return (
    <div className="card section col">
      <h3>{t('Storage')}</h3>
      <div className="row"><span className="grow">{t('{used} of {quota} used', { used: size(s.used), quota: size(s.quota) })}</span><span className="muted small">{pct.toFixed(0)}%</span></div>
      <span className="level" style={{ height: 8 }}><i style={{ width: `${pct}%`, background: pct > 90 ? '#e5484d' : '#2f9e44' }} /></span>
      {s.reviews.length > 0 && (
        <ul className="summary-list small">{s.reviews.filter((r: any) => r.bytes > 0).map((r: any) => <li key={r.id}>{r.title}: {size(r.bytes)}</li>)}</ul>
      )}
    </div>
  );
}

export function AccountSection({ me }: { me: any }) {
  const nav = useNavigate();
  const [name, setName] = useState(me.name);
  const [del, setDel] = useState(false);
  const [typed, setTyped] = useState('');
  return (
    <div className="card section col">
      <h3>{t('Account')}</h3>
      <div className="field"><label>{t('Your name (starts every message reviewers get)')}</label>
        <div className="row"><input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn sm" disabled={!name.trim() || name === me.name} onClick={() => api.patch('/api/me', { name }).then(() => toast(t('Saved')))}>{t('Save')}</button></div></div>
      <div className="row"><span className="grow small muted">{t('Signed in as {email}', { email: me.email })}</span>
        <button className="btn sm ghost" onClick={() => setDel(true)}>{t('Delete my account…')}</button></div>
      {del && (
        <Modal title={t('Delete your account?')} onClose={() => setDel(false)}
          confirm={{ label: t('Delete account'), danger: true, disabled: typed.trim().toLowerCase() !== me.email.toLowerCase(), run: async () => {
            const r = await api.post('/api/me/delete', { confirm: typed });
            toast(t('Account deleted. Sign in before {when} to cancel.', { when: when(r.purgeAt) }), { ms: 8000 });
            nav('/login');
          } }}>
          <p style={{ margin: 0 }}>{t("All your reviews are deleted: reviewers' links stop working now, and files, recordings and links are removed for good after 30 days. Signing in again before then cancels the deletion.")}</p>
          <div className="field"><label>{t('Type your email to confirm:')} <b>{me.email}</b></label><input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} /></div>
        </Modal>
      )}
    </div>
  );
}

/** Interface language, also used for messages to reviewers who have no message language of their own. */
export function LanguageSection({ me }: { me: any }) {
  const [lang, setValue] = useState<string>(isLang(me.lang) ? me.lang : '');
  const [err, setErr] = useState('');
  const save = async (v: string) => {
    setErr('');
    const prev = lang;
    setValue(v);
    try {
      await api.patch('/api/me/channels', { lang: v || null });
      me.lang = v || null;
      setLang(isLang(v) ? v : browserLang());
      toast(t('Saved'));
    } catch (e: any) { setValue(prev); setErr(e.message); }
  };
  return (
    <div className="card section col">
      <h3>{t('Language')}</h3>
      <div className="field"><label htmlFor="creator-lang">{t('Interface language')}</label>
        <select id="creator-lang" className="input" style={{ width: 'auto' }} value={lang} onChange={(e) => save(e.target.value)}>
          <option value="">{t('Browser default ({lang})', { lang: LANG_NAMES[browserLang()] })}</option>
          {LANGS.map((l) => <option key={l} value={l} lang={l}>{LANG_NAMES[l]}</option>)}
        </select></div>
      <p className="small muted" style={{ margin: 0 }}>{t('Messages to reviewers use this language, unless you set a message language for a reviewer.')}</p>
      {err && <p className="error">{err}</p>}
    </div>
  );
}
