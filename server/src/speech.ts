// Speech-to-text with an open-source Whisper model, run locally through
// transformers.js (ONNX Runtime, CPU). No paid services: the weights are
// downloaded once from the Hugging Face hub and cached under <data>/models.
//
// Env:
//   WHISPER_MODEL  model id (default onnx-community/whisper-small)
//   WHISPER_DTYPE  ONNX weight precision: fp32 | fp16 | q8 | q4 ... (default q8)
//                  or "encoder,decoder" to set them separately, e.g. "fp32,q8"
//   DATA_DIR       data folder (default <repo>/data)

import path from 'node:path';
import {
  env,
  pipeline,
  Tensor,
  type AutomaticSpeechRecognitionPipeline,
} from '@huggingface/transformers';

const DATA_DIR = path.resolve(process.env.DATA_DIR ?? path.join(import.meta.dirname, '..', '..', 'data'));
export const MODELS_DIR = path.join(DATA_DIR, 'models');

export const WHISPER_MODEL = process.env.WHISPER_MODEL || 'onnx-community/whisper-small';
const WHISPER_DTYPE = process.env.WHISPER_DTYPE || 'q8';

/** Languages the product supports for voice (launch set). */
export const SPEECH_LANGUAGES = ['es', 'en', 'pt', 'fr', 'de', 'it'] as const;

const SAMPLE_RATE = 16000;
const MAX_SECONDS = 10 * 60; // clips are capped at 5 min by the client; refuse anything absurd
const CHUNK_S = 30; // Whisper's input window
const MAX_SEG_S = 28; // segments we feed it (cut at pauses)
const MIN_SEG_S = 15;

env.cacheDir = MODELS_DIR;
env.allowLocalModels = false; // only the cache + hub, never a stray local folder
env.allowRemoteModels = true;

// ---------------------------------------------------------------------------
// Model loading (lazy, once)

let asrPromise: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
let ready = false;

function dtypeOption(): string | Record<string, string> {
  const parts = WHISPER_DTYPE.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 2) return { encoder_model: parts[0], decoder_model_merged: parts[1] };
  return parts[0] ?? 'q8';
}

function loadAsr(): Promise<AutomaticSpeechRecognitionPipeline> {
  if (!asrPromise) {
    asrPromise = (async () => {
      const p = (await pipeline('automatic-speech-recognition', WHISPER_MODEL, {
        device: 'cpu',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        dtype: dtypeOption() as any,
      })) as AutomaticSpeechRecognitionPipeline;
      ready = true;
      return p;
    })();
    // A failed load (e.g. no network on first run) must be retryable.
    asrPromise.catch(() => {
      asrPromise = null;
    });
  }
  return asrPromise;
}

/** True once the model is loaded in memory and transcription will start immediately. */
export function speechReady(): boolean {
  return ready;
}

/** Load (and on first run, download) the model ahead of the first request. */
export async function warmupSpeech(): Promise<void> {
  await loadAsr();
}

// ---------------------------------------------------------------------------
// Job queue: one transcription at a time so the CPU isn't oversubscribed.

let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => undefined);
  return run;
}

// ---------------------------------------------------------------------------
// WAV decoding

interface DecodedAudio {
  samples: Float32Array; // mono
  sampleRate: number;
}

/** Decode a RIFF/WAVE file (PCM 8/16/24/32-bit int or 32/64-bit float, any channel count) to mono float. */
export function decodeWav(buf: Buffer): DecodedAudio {
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Not a WAV file');
  }
  let fmt: { format: number; channels: number; sampleRate: number; bits: number; blockAlign: number } | null = null;
  let dataStart = -1;
  let dataLen = 0;
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    let size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') {
      let format = buf.readUInt16LE(body);
      const channels = buf.readUInt16LE(body + 2);
      const sampleRate = buf.readUInt32LE(body + 4);
      const blockAlign = buf.readUInt16LE(body + 12);
      const bits = buf.readUInt16LE(body + 14);
      if (format === 0xfffe && size >= 40) format = buf.readUInt16LE(body + 24); // WAVE_FORMAT_EXTENSIBLE sub-format
      fmt = { format, channels, sampleRate, bits, blockAlign };
    } else if (id === 'data') {
      dataStart = body;
      // Streaming writers may leave the size as 0 / 0xFFFFFFFF: take what is there.
      if (size === 0 || body + size > buf.length) size = buf.length - body;
      dataLen = size;
      break;
    }
    off = body + size + (size & 1);
  }
  if (!fmt) throw new Error('WAV has no fmt chunk');
  if (dataStart < 0) throw new Error('WAV has no data chunk');
  const { format, channels, sampleRate, bits } = fmt;
  if (channels < 1 || sampleRate < 1000) throw new Error('Invalid WAV header');
  const bytes = bits / 8;
  const blockAlign = fmt.blockAlign || channels * bytes;
  if (!(format === 1 && [8, 16, 24, 32].includes(bits)) && !(format === 3 && (bits === 32 || bits === 64))) {
    throw new Error(`Unsupported WAV encoding (format ${format}, ${bits} bit)`);
  }

  const frames = Math.floor(dataLen / blockAlign);
  const out = new Float32Array(frames);
  const read = (p: number): number => {
    if (format === 3) return bits === 32 ? buf.readFloatLE(p) : buf.readDoubleLE(p);
    switch (bits) {
      case 8: return (buf[p]! - 128) / 128;
      case 16: return buf.readInt16LE(p) / 32768;
      case 24: return buf.readIntLE(p, 3) / 8388608;
      default: return buf.readInt32LE(p) / 2147483648;
    }
  };
  for (let i = 0; i < frames; i++) {
    const base = dataStart + i * blockAlign;
    let s = 0;
    for (let c = 0; c < channels; c++) s += read(base + c * bytes);
    out[i] = s / channels;
  }
  return { samples: out, sampleRate };
}

/** Band-limited (windowed-sinc) resampling to `to` Hz. */
export function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input;
  const ratio = to / from;
  const outLen = Math.floor(input.length * ratio);
  const out = new Float32Array(outLen);
  const cutoff = Math.min(1, ratio) * 0.95; // low-pass below the new Nyquist when downsampling
  const halfTaps = 16;
  const support = halfTaps / cutoff; // in input samples
  for (let i = 0; i < outLen; i++) {
    const center = i / ratio;
    const lo = Math.max(0, Math.ceil(center - support));
    const hi = Math.min(input.length - 1, Math.floor(center + support));
    let acc = 0;
    let wsum = 0;
    for (let j = lo; j <= hi; j++) {
      const x = (j - center) * cutoff;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const win = 0.5 + 0.5 * Math.cos((Math.PI * (j - center)) / support); // Hann
      const w = sinc * win;
      acc += input[j]! * w;
      wsum += w;
    }
    out[i] = wsum ? acc / wsum : 0;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Language detection (transformers.js doesn't implement it: it falls back to English)

const toCode = (lang: string): string => lang.toLowerCase().split(/[-_]/)[0]!;

async function detectLanguage(
  asr: AutomaticSpeechRecognitionPipeline,
  audio: Float32Array,
  hint: string | null,
): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const model = asr.model as any;
  const gen = model.generation_config ?? {};
  const langToId: Record<string, number> | undefined = gen.lang_to_id;
  if (!gen.is_multilingual && !langToId) return 'en'; // English-only checkpoint
  if (!langToId) return hint ?? 'en';

  // Use the loudest 30 s window among the first few, so a silent lead-in doesn't fool it.
  const win = CHUNK_S * SAMPLE_RATE;
  let best = 0;
  let bestEnergy = -1;
  for (let start = 0; start < Math.min(audio.length, 3 * win); start += win / 2) {
    let e = 0;
    const end = Math.min(audio.length, start + win);
    for (let i = start; i < end; i++) e += audio[i]! * audio[i]!;
    if (e > bestEnergy) { bestEnergy = e; best = start; }
    if (end >= audio.length) break;
  }
  const clip = audio.subarray(best, best + win);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { input_features } = await (asr.processor as any)(clip);
  const sot = BigInt(gen.decoder_start_token_id);
  const out = await model({
    input_features,
    decoder_input_ids: new Tensor('int64', BigInt64Array.from([sot]), [1, 1]),
  });
  const logits: Tensor = out.logits; // [1, 1, vocab]
  const vocab = logits.dims.at(-1)!;
  const data = logits.data as Float32Array;
  const row = data.subarray(data.length - vocab);

  // Softmax restricted to the launch languages; the hint gets a small prior.
  const scores = SPEECH_LANGUAGES.map((code) => {
    const id = langToId[`<|${code}|>`];
    return { code, logit: id === undefined ? -Infinity : row[id]! + (code === hint ? 1.0 : 0) };
  });
  scores.sort((a, b) => b.logit - a.logit);
  return scores[0]!.code;
}

// ---------------------------------------------------------------------------
// Segmentation

function hasSignal(a: Float32Array): boolean {
  if (a.length < SAMPLE_RATE * 0.3) return false;
  let peak = 0;
  for (let i = 0; i < a.length; i++) peak = Math.max(peak, Math.abs(a[i]!));
  return peak >= 0.01;
}

/**
 * Split audio into segments of at most ~MAX_SEG_S seconds (Whisper's window is 30 s),
 * cutting at the quietest 100 ms frame in the last part of each window so words aren't cut.
 */
function splitAtPauses(audio: Float32Array): Float32Array[] {
  const maxLen = MAX_SEG_S * SAMPLE_RATE;
  const minLen = MIN_SEG_S * SAMPLE_RATE;
  const frame = SAMPLE_RATE / 10;
  const out: Float32Array[] = [];
  let start = 0;
  while (audio.length - start > maxLen) {
    let bestCut = start + maxLen;
    let bestE = Infinity;
    for (let f = start + minLen; f + frame <= start + maxLen; f += frame / 2) {
      let e = 0;
      for (let i = f; i < f + frame; i++) e += audio[i]! * audio[i]!;
      if (e < bestE) { bestE = e; bestCut = f + frame / 2; }
    }
    out.push(audio.subarray(start, bestCut));
    start = bestCut;
  }
  out.push(audio.subarray(start));
  return out;
}

// ---------------------------------------------------------------------------
// Public API

export interface TranscribeResult {
  text: string;
  language: string | null;
}

/**
 * Transcribe a WAV recording. The spoken language is detected among the launch
 * languages; `opts.language` (e.g. the interface language) only biases that choice.
 * Jobs run one at a time.
 */
export function transcribe(wav: Buffer, opts: { language?: string } = {}): Promise<TranscribeResult> {
  // Decode eagerly so bad input fails fast without waiting in the queue.
  const { samples, sampleRate } = decodeWav(wav);
  if (samples.length / sampleRate > MAX_SECONDS) {
    return Promise.reject(new Error(`Recording too long (max ${MAX_SECONDS / 60} minutes)`));
  }
  const hintRaw = opts.language ? toCode(opts.language) : null;
  const hint = hintRaw && (SPEECH_LANGUAGES as readonly string[]).includes(hintRaw) ? hintRaw : null;

  return enqueue(async () => {
    const audio = resample(samples, sampleRate, SAMPLE_RATE);

    // Whisper invents text ("Thank you.") on silence: skip clips with no signal.
    if (!hasSignal(audio)) return { text: '', language: null };

    const asr = await loadAsr();
    const language = await detectLanguage(asr, audio, hint);
    const isMultilingual = Boolean((asr.model as unknown as { generation_config?: { lang_to_id?: unknown } })
      .generation_config?.lang_to_id);

    // transformers.js's own chunk_length_s/stride merging drops text on long clips
    // (measured: 4 of 9 sentences lost on an 84 s clip), so we cut at pauses ourselves.
    const parts: string[] = [];
    for (const seg of splitAtPauses(audio)) {
      if (!hasSignal(seg)) continue;
      const result = await asr(seg, isMultilingual ? { language, task: 'transcribe' } : {});
      parts.push(Array.isArray(result) ? result.map((r) => r.text).join(' ') : result.text);
    }
    const text = parts.join(' ').replace(/\s+/g, ' ').trim();
    return { text, language };
  });
}
