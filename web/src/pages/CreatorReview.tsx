import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, ApiError } from '../api';
import { DraftSetup } from './DraftSetup';
import { CreatorWorkspace } from './CreatorWorkspace';
import { useInterval } from '../components/ui';
import { t } from '../i18n';
import { useCreatorLang } from '../components/creatorLang';

export function CreatorReview() {
  const { id } = useParams();
  const nav = useNavigate();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  useCreatorLang();

  const load = useCallback(async () => {
    try {
      setData(await api.get(`/api/reviews/${id}`));
      setOffline(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) nav('/login');
      else if (e instanceof ApiError && e.status === 404) setError(e.message);
      else setOffline(true); // keep showing what we have; the next poll retries
    }
  }, [id, nav]);

  useEffect(() => { load(); }, [load]);
  useInterval(() => { if (document.visibilityState === 'visible' && data?.review.state !== 'draft') load(); }, 10_000);

  if (error) return <div className="status-page"><h1>{error}</h1></div>;
  if (!data) return offline ? <div className="status-page"><h1>{t("Can't reach the server")}</h1><p className="muted">{t('Retrying automatically…')}</p></div> : null;
  return <>{offline && <div className="conn-note">{t('Connection lost · retrying')}</div>}{renderPage()}</>;
  function renderPage() { return data.review.state === 'draft' ? <DraftSetup data={data} reload={load} /> : <CreatorWorkspace data={data} reload={load} />; }
}
