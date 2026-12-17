import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api';
import { AgentTokens } from '../components/AgentTokens';
import { AccountSection, ChannelsSection, LanguageSection, StorageSection } from '../components/SettingsSections';
import { t } from '../i18n';
import { applyCreatorLang } from '../components/creatorLang';

/** Creator settings: a column of sections. */
export function Settings() {
  const nav = useNavigate();
  const [me, setMe] = useState<any>(null);

  useEffect(() => {
    api.get('/api/me').then((m) => { applyCreatorLang(m.lang); setMe(m); }).catch((e) => e instanceof ApiError && e.status === 401 && nav('/login'));
  }, [nav]);

  if (!me) return null;
  return (
    <>
      <div className="topbar">
        <Link to="/" className="brand"><span className="brand-dot" />Review</Link>
        <span className="spacer" />
        <span className="muted hide-phone">{me.name}</span>
        <Link to="/" className="btn ghost sm">{t('Back to reviews')}</Link>
      </div>
      <div className="page col" style={{ gap: 18 }}>
        <h1>{t('Settings')}</h1>
        <LanguageSection me={me} />
        <ChannelsSection />
        <StorageSection />
        <AgentTokens />
        <AccountSection me={me} />
      </div>
    </>
  );
}
