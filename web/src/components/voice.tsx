import { useEffect, useRef, useState } from 'react';
import { IconX } from './Icons';
import { ApiError } from '../api';
import { toast } from './ui';
import { t } from '../i18n';

/* ---------------------------------------------------------------------------------------------
 * Recording: tap to start, tap to stop. Audio is captured as 16 kHz mono PCM and saved as WAV,
 * which our own speech model reads directly. Each clip is at most 5 minutes: at 4:50 recording
 * continues into a new clip by itself.
 * ------------------------------------------------------------------------------------------- */

const RATE = 16000;
const CLIP_MS = 5 * 60e3;
const ROLL_AT = 4 * 60e3 + 50e3;

function encodeWav(samples: Float32Array) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

function downsample(input: Float32Array, from: number) {
  if (from === RATE) return new Float32Array(input);
  const ratio = from / RATE;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio), end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = sum / Math.max(1, end - start);
  }
  return out;
}

export const inAppBrowser = () => /FBAN|FBAV|Instagram|WhatsApp|GSA\/|Line\/|wv\)|; wv|Gmail/i.test(navigator.userAgent);

export type FinishedClip = { blob: Blob; durationMs: number; recordedAt: number };

/** Hook around the microphone. `onClip` gets each finished clip (on stop, at the 5-minute roll, or when the page is hidden). */
export function useRecorder(onClip: (c: FinishedClip) => void) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [rolling, setRolling] = useState(false);
  const st = useRef<{ ctx?: AudioContext; stream?: MediaStream; node?: ScriptProcessorNode; chunks: Float32Array[]; started: number; timer?: any }>({ chunks: [], started: 0 });
  const onClipRef = useRef(onClip);
  onClipRef.current = onClip;

  const flush = () => {
    const s = st.current;
    const total = s.chunks.reduce((n, c) => n + c.length, 0);
    if (total < RATE * 0.3) { s.chunks = []; return; } // under 0.3 s: a mis-tap, nothing said
    const all = new Float32Array(total);
    let o = 0;
    for (const c of s.chunks) { all.set(c, o); o += c.length; }
    s.chunks = [];
    onClipRef.current({ blob: encodeWav(all), durationMs: Math.round((total / RATE) * 1000), recordedAt: Date.now() });
  };

  const stop = () => {
    const s = st.current;
    if (!s.ctx) return;
    clearInterval(s.timer);
    s.node?.disconnect();
    s.stream?.getTracks().forEach((t) => t.stop());
    s.ctx.close().catch(() => {});
    s.ctx = undefined;
    flush();
    setRecording(false);
    setElapsed(0);
    setLevel(0);
  };

  const start = async () => {
    if (st.current.ctx) return;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    } catch (e: any) {
      throw new Error(inAppBrowser()
        ? t('Voice needs your browser: open this link in Chrome or Safari')
        : e?.name === 'NotAllowedError' ? t('The microphone is blocked. Allow it in your browser settings, then try again') : t("Couldn't start the microphone"));
    }
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(stream);
    const node = ctx.createScriptProcessor(4096, 1, 1);
    const s = st.current;
    s.chunks = [];
    node.onaudioprocess = (ev) => {
      const data = ev.inputBuffer.getChannelData(0);
      s.chunks.push(downsample(data, ctx.sampleRate));
      let sum = 0;
      for (let i = 0; i < data.length; i += 8) sum += data[i] * data[i];
      setLevel(Math.min(1, Math.sqrt(sum / (data.length / 8)) * 4));
    };
    src.connect(node);
    node.connect(ctx.destination);
    Object.assign(s, { ctx, stream, node, started: Date.now() });
    setRecording(true);
    s.timer = setInterval(() => {
      const ms = Date.now() - s.started;
      setElapsed(ms);
      if (ms >= ROLL_AT) {
        // Continue into a new clip with no tap.
        flush();
        s.started = Date.now();
        setRolling(true);
        setTimeout(() => setRolling(false), 4000);
      }
    }, 250);
  };

  // If the app goes to the background, the recording stops and is kept.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden' && st.current.ctx) {
        stop();
        sessionStorage.setItem('rec-stopped', '1');
      } else if (document.visibilityState === 'visible' && sessionStorage.getItem('rec-stopped')) {
        sessionStorage.removeItem('rec-stopped');
        toast(t('Your recording stopped when you left the page. It was kept.'), { ms: 6000 });
      }
    };
    document.addEventListener('visibilitychange', onHide);
    return () => { document.removeEventListener('visibilitychange', onHide); stop(); };
  }, []); // eslint-disable-line

  return { recording, elapsed, level, rolling, start, stop };
}

/* ---------------------------------------------------------------------------------------------
 * Upload queue: a clip stays on this device (IndexedDB) until the server confirms it.
 * ------------------------------------------------------------------------------------------- */

type Pending = { clientId: string; url: string; commentId: number; blob: Blob; durationMs: number; recordedAt: number };

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('review-clips', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('clips', { keyPath: 'clientId' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function store<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('clips', mode);
    const req = fn(tx.objectStore('clips'));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export const queueClip = (p: Pending) => store('readwrite', (s) => s.put(p));
const removeQueued = (id: string) => store('readwrite', (s) => s.delete(id));
export const queuedClips = (url: string) => store<Pending[]>('readonly', (s) => s.getAll() as IDBRequest<Pending[]>).then((all) => all.filter((p) => p.url === url)).catch(() => [] as Pending[]);

export type UploadState = 'uploading' | 'saved' | 'waiting';

/** Uploads queued clips for this link; returns their states keyed by clientId. */
export function useClipUploads(base: string, onUploaded: () => void) {
  const [states, setStates] = useState<Record<string, { state: UploadState; commentId: number; durationMs: number; blobUrl: string }>>({});
  const running = useRef(false);
  const pump = async () => {
    if (running.current) return;
    running.current = true;
    try {
      for (const p of await queuedClips(base)) {
        setStates((s) => ({ ...s, [p.clientId]: { state: 'uploading', commentId: p.commentId, durationMs: p.durationMs, blobUrl: s[p.clientId]?.blobUrl ?? URL.createObjectURL(p.blob) } }));
        const fd = new FormData();
        fd.append('clientId', p.clientId);
        fd.append('durationMs', String(p.durationMs));
        fd.append('recordedAt', String(p.recordedAt));
        fd.append('file', p.blob, 'clip.wav');
        try {
          const res = await fetch(`${base}/comments/${p.commentId}/clips`, { method: 'POST', body: fd });
          if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429)) {
            // Saved, or refused for good (the server said why): either way the device can let go.
            if (!res.ok) { const d = await res.json().catch(() => null); toast(d?.error ?? t('A recording could not be saved')); }
            await removeQueued(p.clientId);
            setStates((s) => { const n = { ...s }; delete n[p.clientId]; return n; });
            onUploaded();
          } else throw new ApiError(res.status, 'retry', null);
        } catch {
          setStates((s) => ({ ...s, [p.clientId]: { ...s[p.clientId], state: 'waiting' } }));
        }
      }
    } finally { running.current = false; }
  };
  useEffect(() => {
    pump();
    const t = setInterval(pump, 8000);
    const on = () => pump();
    window.addEventListener('online', on);
    return () => { clearInterval(t); window.removeEventListener('online', on); };
  }, [base]); // eslint-disable-line
  return { states, pump };
}

export const fmtClock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

/* ---------------------------------------------------------------------------------------------
 * Clip rows: ▶ play, the transcript (editable before sending), ✕ delete.
 * ------------------------------------------------------------------------------------------- */

export function ClipRow({ clip, editable, onEdit, onDelete, uploadState }: {
  clip: { url: string | null; durationMs: number; transcript?: string | null; transcriptState?: string };
  editable?: boolean; onEdit?: (t: string) => void; onDelete?: () => void; uploadState?: UploadState;
}) {
  const [text, setText] = useState(clip.transcript ?? '');
  useEffect(() => { setText(clip.transcript ?? ''); }, [clip.transcript]);
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const status = uploadState === 'uploading' ? t('Uploading…') : uploadState === 'waiting' ? t('Waiting for connection, will send automatically') : null;
  const transcript = clip.transcriptState === 'pending' || uploadState ? <span className="muted">{t('transcribing…')}</span>
    : clip.transcriptState === 'failed' && !clip.transcript ? <span className="muted">{t('transcription unavailable')}</span> : null;
  return (
    <div className="clip">
      <button className="iconbtn sm" aria-label={playing ? t('Pause') : t('Play')} disabled={!clip.url}
        onClick={() => { const a = audio.current!; if (a.paused) a.play(); else a.pause(); }}>{playing ? '❚❚' : '▶'}</button>
      {clip.url && <audio ref={audio} src={clip.url} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />}
      <div className="grow col" style={{ gap: 2 }}>
        <span className="small muted">{fmtClock(clip.durationMs)}{status ? ` · ${status}` : uploadState === undefined && !clip.url && clip.transcript ? ` · ${t('audio deleted')}` : ''}</span>
        {transcript ?? (editable && onEdit
          ? <textarea className="textarea" style={{ minHeight: 40 }} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => text !== (clip.transcript ?? '') && onEdit(text)} />
          : <span style={{ whiteSpace: 'pre-wrap' }}>{clip.transcript}</span>)}
      </div>
      {onDelete && <button className="iconbtn sm" aria-label={t('Delete recording')} onClick={onDelete}>{<IconX />}</button>}
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------
 * In-app browsers (WhatsApp, Gmail, Instagram…) often block the microphone: offer the way out,
 * with the link carried over.
 * ------------------------------------------------------------------------------------------- */

export function InAppVoiceHelp({ onClose }: { onClose?: () => void }) {
  const url = window.location.href;
  const android = /Android/i.test(navigator.userAgent);
  const intent = `intent://${window.location.host}${window.location.pathname}${window.location.search}#Intent;scheme=${window.location.protocol.replace(':', '')};package=com.android.chrome;end`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); toast(t('Link copied. Paste it in Chrome or Safari')); }
    catch { window.prompt(t('Copy this link'), url); }
  };
  return (
    <div className="inapp-help" role="alert">
      <span className="grow">{t('Voice needs your browser: open this link in Chrome or Safari')}</span>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button className="btn sm" onClick={copy}>{t('Copy link to open in Chrome/Safari')}</button>
        {android && <a className="btn sm" href={intent}>{t('Open in Chrome')}</a>}
        {onClose && <button className="btn sm ghost" onClick={onClose} aria-label={t('Close')}>{<IconX />}</button>}
      </div>
    </div>
  );
}
