import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { fromLocalInput, shortTime, toLocalInput } from '../format';
import { Modal, Pill, toast } from './ui';
import { getLang, t } from '../i18n';

type Token = { id: number; name: string; createdAt: number; lastUsedAt: number | null; expiresAt: number | null; revokedAt: number | null; active: boolean };
type Action = { id: number; at: number; tool: string; summary: string; tokenName: string; reviewId: number | null; reviewTitle: string | null };

const fullTime = (at: number) => new Date(at).toLocaleString(getLang(), { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

const TOOL_LABEL = (): Record<string, string> => ({
  reply_to_comment: t('Replied'), mark_addressed: t('Marked done'), start_follow_up_round: t('New version'), create_review: t('New review'),
});

/** Settings → Agent access: named tokens for an external agent (MCP), shown once, revocable; and the private history of agent actions. */
export function AgentTokens() {
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [actions, setActions] = useState<Action[] | null>(null);
  const [name, setName] = useState('');
  const [expires, setExpires] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);
  const [revoking, setRevoking] = useState<Token | null>(null);

  const load = useCallback(() => {
    api.get<Token[]>('/api/agent/tokens').then(setTokens).catch(() => setTokens([]));
    api.get<Action[]>('/api/agent/actions').then(setActions).catch(() => setActions([]));
  }, []);
  useEffect(load, [load]);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post('/api/agent/tokens', { name, expiresAt: expires ? fromLocalInput(expires) : null });
      setCreated({ name: res.name, token: res.token });
      setName('');
      setExpires('');
      load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  // In development the API runs beside Vite on port 3001; in production it shares the origin.
  const mcpUrl = window.location.port === '5173' ? `${window.location.protocol}//${window.location.hostname}:3001/mcp` : `${window.location.origin}/mcp`;
  const status = (tk: Token) =>
    tk.revokedAt ? <Pill tone="closed">{t('Revoked')}</Pill>
      : tk.expiresAt && tk.expiresAt <= Date.now() ? <Pill tone="closed">{t('Expired')}</Pill>
        : <Pill tone="done">{t('Active')}</Pill>;

  return (
    <>
      <div className="card">
        <div className="section">
          <div className="col" style={{ gap: 4 }}>
            <h2 style={{ margin: 0 }}>{t('Agent access')}</h2>
            <span className="muted small">
              {t('Let an external agent (such as Claude Code) work for you through MCP. It sees what you see, and what it writes appears as yours.')}{' '}
              {t("It can't edit or delete comments, approve, give more time, or answer date requests.")}
            </span>
          </div>

          <div className="row" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div className="field grow" style={{ minWidth: 200 }}>
              <label htmlFor="tok-name">{t('Token name')}</label>
              <input id="tok-name" className="input" value={name} placeholder={t('Claude Code on my laptop')} maxLength={80}
                onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && create()} />
            </div>
            <div className="field">
              <label htmlFor="tok-exp">{t('Expires (optional)')}</label>
              <input id="tok-exp" className="input" type="datetime-local" value={expires} min={toLocalInput(Date.now())} onChange={(e) => setExpires(e.target.value)} />
            </div>
            <button className="btn primary" disabled={busy || !name.trim()} onClick={create}>{busy ? t('Creating…') : t('Create token')}</button>
          </div>
          {error && <p className="error">{error}</p>}

          {created && (
            <div className="card section" style={{ background: '#fff' }}>
              <b>{t('Copy the token for "{name}" now. It won\'t be shown again.', { name: created.name })}</b>
              <div className="row">
                <input className="input mono grow" readOnly value={created.token} onFocus={(e) => e.target.select()} />
                <button className="btn" onClick={async () => { await navigator.clipboard.writeText(created.token); toast(t('Token copied')); }}>{t('Copy')}</button>
              </div>
              <div className="small muted">
                {t('Server URL:')} <span className="mono">{mcpUrl}</span> · {t('send it as')} <span className="mono">Authorization: Bearer &lt;token&gt;</span>
              </div>
              <div><button className="btn sm ghost" onClick={() => setCreated(null)}>{t('Done')}</button></div>
            </div>
          )}

          {tokens && tokens.length === 0 && <div className="muted small">{t('No tokens yet.')}</div>}
          {tokens && tokens.length > 0 && (
            <div className="col" style={{ gap: 0 }}>
              {tokens.map((tk) => (
                <div key={tk.id} className="row" style={{ padding: '10px 0', borderTop: '1px solid var(--line)', flexWrap: 'wrap' }}>
                  <div className="grow col" style={{ gap: 2 }}>
                    <div className="row"><b>{tk.name}</b>{status(tk)}</div>
                    <span className="small muted">
                      {t('Created {when}', { when: fullTime(tk.createdAt) })} · {tk.lastUsedAt ? t('last used {when}', { when: fullTime(tk.lastUsedAt) }) : t('never used')}
                      {tk.expiresAt ? ` · ${tk.expiresAt > Date.now() ? t('expires {when}', { when: fullTime(tk.expiresAt) }) : t('expired {when}', { when: fullTime(tk.expiresAt) })}` : ''}
                      {tk.revokedAt ? ` · ${t('revoked {when}', { when: fullTime(tk.revokedAt) })}` : ''}
                    </span>
                  </div>
                  {tk.active && <button className="btn sm" onClick={() => setRevoking(tk)}>{t('Revoke')}</button>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="section">
          <div className="col" style={{ gap: 4 }}>
            <h2 style={{ margin: 0 }}>{t('Agent history')}</h2>
            <span className="muted small">{t('Everything an agent did for you. Only you can see this; reviewers see agent actions as yours.')}</span>
          </div>
          {actions && actions.length === 0 && <div className="muted small">{t('No agent actions yet.')}</div>}
          {actions && actions.length > 0 && (
            <div className="col" style={{ gap: 0 }}>
              {actions.map((a) => (
                <div key={a.id} className="col" style={{ gap: 2, padding: '8px 0', borderTop: '1px solid var(--line)' }}>
                  <div className="row small" style={{ flexWrap: 'wrap' }}>
                    <Pill tone="muted">{TOOL_LABEL()[a.tool] ?? a.tool}</Pill>
                    {a.reviewId && a.reviewTitle ? <Link to={`/reviews/${a.reviewId}`}>{a.reviewTitle}</Link> : null}
                    <span className="spacer" />
                    <span className="muted">{t('via {name}', { name: a.tokenName })} · {shortTime(a.at)}</span>
                  </div>
                  <div className="small">{a.summary}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {revoking && (
        <Modal title={t('Revoke "{name}"?', { name: revoking.name })} onClose={() => setRevoking(null)} cancelLabel={t('Cancel')}
          confirm={{
            label: t('Revoke token'), danger: true,
            run: async () => { await api.post(`/api/agent/tokens/${revoking.id}/revoke`); setRevoking(null); toast(t('Token revoked')); load(); },
          }}>
          <p style={{ margin: 0 }}>{t('Any agent using this token stops working immediately. Its past actions stay in your history.')}</p>
          <p className="muted small" style={{ margin: 0 }}>{revoking.lastUsedAt ? t('Last used {when}.', { when: fullTime(revoking.lastUsedAt) }) : t('It has never been used.')}</p>
        </Modal>
      )}
    </>
  );
}
