import { useState } from 'react';
import { api } from '../api';
import { fromLocalInput, toLocalInput, when } from '../format';
import { Modal, toast } from './ui';
import { t } from '../i18n';

/**
 * The round's dates area: asking to move "Feedback due" or "v2 expected", and answering the other side.
 * One pending request per date; it shows "Expires …" until the date arrives.
 */
export function DatesArea({ requests, post, side, dates, reload }: {
  requests: any[];
  /** POST helper: (path relative to the requests endpoint, body). */
  post: (sub: string, body: any) => Promise<any>;
  side: 'creator' | 'reviewer';
  /** `label` may be in any form ("Feedback due", "\"v3 expected\"", or already translated): the shown label comes from `kind`. */
  dates: { kind: 'due' | 'v_expected'; label: string; at: number | null; canAsk: boolean }[];
  reload: () => void;
}) {
  const [asking, setAsking] = useState<null | { kind: 'due' | 'v_expected'; at: number }>(null);
  const [answering, setAnswering] = useState<null | { r: any; accept: boolean }>(null);
  const pending = requests.filter((r) => r.state === 'pending');
  const recent = requests.filter((r) => r.state !== 'pending' && r.answeredAt && Date.now() - r.answeredAt < 3 * 86400e3);
  const mine = (r: any) => r.requesterKind === side;
  if (!pending.length && !recent.length && !dates.some((d) => d.canAsk && d.at)) return null;
  const vNumber = /v(\d+)/.exec(dates.find((d) => d.kind === 'v_expected')?.label ?? '')?.[1] ?? '2';
  const labelOf = (kind: string) => (kind === 'due' ? t('Feedback due') : t('v{n} expected', { n: vNumber }));
  return (
    <div className={`dates-area ${!pending.length && !recent.length ? 'slim' : ''}`}>
      {pending.map((r) => (
        <div key={r.id} className="date-req">
          <div className="grow">
            <b>{mine(r) ? t('You asked to move "{label}"', { label: labelOf(r.kind) }) : t('{name} asks to move "{label}"', { name: r.requesterName, label: labelOf(r.kind) })}</b>
            <div className="small">{when(r.currentAt, { standalone: true })} → <b>{when(r.proposedAt)}</b></div>
            <div className="small muted">"{r.reason}" · {t('Expires {when}', { when: when(r.expiresAt) })}</div>
          </div>
          {mine(r)
            ? <button className="btn sm ghost" onClick={() => post(`/${r.id}`, { withdraw: true }).then(reload).catch((e) => toast(e.message))}>{t('Withdraw')}</button>
            : (
              <div className="row">
                <button className="btn sm primary" onClick={() => setAnswering({ r, accept: true })}>{t('Accept')}</button>
                <button className="btn sm" onClick={() => setAnswering({ r, accept: false })}>{t('Decline')}</button>
              </div>
            )}
        </div>
      ))}
      {recent.map((r) => {
        const vars = { when: when(r.proposedAt), current: when(r.currentAt), reason: r.answerReason, label: labelOf(r.kind) };
        return (
          <div key={r.id} className="small muted">
            {r.state === 'accepted' && t('Moved "{label}" to {when}.', vars)}
            {r.state === 'declined' && (mine(r)
              ? (r.answerReason ? t('Your request to move the date to {when} was declined: "{reason}".', vars) : t('Your request to move the date to {when} was declined.', vars))
              : (r.answerReason ? t('The request to move the date to {when} was declined: "{reason}".', vars) : t('The request to move the date to {when} was declined.', vars)))}
            {r.state === 'expired' && (mine(r)
              ? t('Your request to move the date to {when} expired. The date stayed {current}.', vars)
              : t('The request to move the date to {when} expired. The date stayed {current}.', vars))}
            {r.state === 'withdrawn' && t('The request to move the date to {when} was withdrawn.', vars)}
          </div>
        );
      })}
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {dates.filter((d) => d.canAsk && d.at && !pending.some((r) => r.kind === d.kind)).map((d) => (
          <button key={d.kind} className="btn sm ghost" onClick={() => setAsking({ kind: d.kind, at: d.at! })}>{t('Ask to move "{label}"', { label: labelOf(d.kind) })}</button>
        ))}
      </div>
      {asking && <AskModal asking={{ ...asking, label: labelOf(asking.kind) }} close={() => setAsking(null)} submit={(body) => post('', body).then(() => { setAsking(null); reload(); toast(t('Request sent')); })} side={side} />}
      {answering && (
        <AnswerModal {...answering} label={labelOf(answering.r.kind)} close={() => setAnswering(null)}
          submit={(reason) => post(`/${answering.r.id}`, { accept: answering.accept, reason }).then(() => { setAnswering(null); reload(); })} />
      )}
    </div>
  );
}

function AskModal({ asking, close, submit, side }: { asking: { kind: string; label: string; at: number }; close: () => void; submit: (b: any) => Promise<any>; side: 'creator' | 'reviewer' }) {
  const [at, setAt] = useState(toLocalInput(asking.at + 86400e3));
  const [reason, setReason] = useState('');
  return (
    <Modal title={t('Ask to move "{label}"', { label: asking.label })} onClose={close}
      confirm={{ label: t('Send request'), disabled: !reason.trim() || !at, run: () => submit({ kind: asking.kind, at: fromLocalInput(at), reason }) }}>
      <p style={{ margin: 0 }}>{t('Now:')} <b>{when(asking.at)}</b>. {side === 'creator'
        ? t('The Approver gets a message and can accept or decline. If nobody answers before the date arrives, the date stays.')
        : t('The creator gets a message and can accept or decline. If nobody answers before the date arrives, the date stays.')}</p>
      <div className="field"><label>{t('New date')}</label><input type="datetime-local" className="input" value={at} onChange={(e) => setAt(e.target.value)} /></div>
      <div className="field"><label>{t('Reason')}</label><textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('Why the date should move')} /></div>
    </Modal>
  );
}

function AnswerModal({ r, accept, label, close, submit }: { r: any; accept: boolean; label: string; close: () => void; submit: (reason: string) => Promise<any> }) {
  const [reason, setReason] = useState('');
  return (
    <Modal title={accept ? t('Accept the new date?') : t('Decline the request?')} onClose={close}
      confirm={{ label: accept ? t('Accept') : t('Decline'), run: () => submit(reason) }}>
      <p style={{ margin: 0 }}>{label}: {when(r.currentAt)} → <b>{when(r.proposedAt)}</b>. {t('{name} is told.', { name: r.requesterName })}</p>
      {!accept && <div className="field"><label>{t('Reason (optional)')}</label><textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} /></div>}
    </Modal>
  );
}
